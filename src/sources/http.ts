import type { MangaStatus } from '../types/manga';
import { CloudflareRequiredError, SourceError } from './types';

/**
 * Realistic iOS Safari mobile User-Agent shared across all HTTP requests,
 * image headers, and the Cloudflare verification WebView.
 */
export const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

export type CookieProvider = (sourceId: string) => Promise<string | null>;

let cookieProvider: CookieProvider | null = null;

/**
 * Registers a pluggable cookie provider (e.g. wired to `cookieRepo.getCookies` at app boot)
 * so `src/sources` stays decoupled from `expo-sqlite` during Node CLI tests.
 */
export function setCookieProvider(provider: CookieProvider | null): void {
  cookieProvider = provider;
}

export async function getCookieForSource(
  sourceId: string
): Promise<string | null> {
  if (!cookieProvider) {
    return null;
  }
  try {
    const cookie = await cookieProvider(sourceId);
    return cookie && cookie.trim().length > 0 ? cookie.trim() : null;
  } catch {
    return null;
  }
}

export interface SourceFetchOptions extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
  referer?: string;
  origin?: string;
  accept?: string;
  timeoutMs?: number;
  /**
   * User-facing URL passed to `CloudflareRequiredError` if a challenge is detected
   * (useful when an API endpoint fails and the WebView should open the main web page).
   */
  challengeUrl?: string;
}

const DEFAULT_TIMEOUT_MS = 20_000;

const CF_BODY_MARKERS = [
  '<title>just a moment...</title>',
  'challenges.cloudflare.com',
  'cf-browser-verification',
  'cf_chl_opt',
  '_cf_chl_tk',
  'attention required! | cloudflare',
  'checking your browser before accessing',
  'enable javascript and cookies to continue',
] as const;

export function isCloudflareChallengeBody(bodyText: string): boolean {
  if (!bodyText) {
    return false;
  }
  const lower = bodyText.slice(0, 12_000).toLowerCase();
  return CF_BODY_MARKERS.some((marker) => lower.includes(marker));
}

function hasCloudflareMitigatedHeader(response: Response): boolean {
  const mitigated = response.headers.get('cf-mitigated');
  return Boolean(mitigated && mitigated.toLowerCase().includes('challenge'));
}

/**
 * Performs an HTTP request with realistic iOS Safari headers, optional Referer/Origin,
 * stored WebView cookies, timeout handling, and Cloudflare challenge detection.
 */
export async function sourceFetch(
  sourceId: string,
  url: string,
  options: SourceFetchOptions = {}
): Promise<Response> {
  const {
    headers: customHeaders,
    referer,
    origin,
    accept,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    challengeUrl,
    signal: externalSignal,
    ...restInit
  } = options;

  const mergedHeaders: Record<string, string> = {
    'User-Agent': MOBILE_USER_AGENT,
    Accept: accept ?? '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  if (referer) {
    mergedHeaders.Referer = referer;
  }
  if (origin) {
    mergedHeaders.Origin = origin;
  }

  const storedCookie = await getCookieForSource(sourceId);
  if (storedCookie) {
    mergedHeaders.Cookie = storedCookie;
  }

  if (customHeaders) {
    for (const [key, value] of Object.entries(customHeaders)) {
      if (key.toLowerCase() === 'cookie' && mergedHeaders.Cookie) {
        mergedHeaders.Cookie = `${mergedHeaders.Cookie}; ${value}`;
      } else {
        mergedHeaders[key] = value;
      }
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...restInit,
      headers: mergedHeaders,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new SourceError(
        sourceId,
        `Request timed out after ${timeoutMs}ms (${url})`,
        408
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new SourceError(sourceId, `Network error: ${message}`);
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (hasCloudflareMitigatedHeader(response)) {
    throw new CloudflareRequiredError(sourceId, challengeUrl ?? url);
  }

  if (response.status === 403 || response.status === 503) {
    let preview = '';
    try {
      preview = await response.clone().text();
    } catch {
      preview = '';
    }
    if (isCloudflareChallengeBody(preview)) {
      throw new CloudflareRequiredError(sourceId, challengeUrl ?? url);
    }
  }

  return response;
}

export async function sourceFetchText(
  sourceId: string,
  url: string,
  options: SourceFetchOptions = {}
): Promise<string> {
  const response = await sourceFetch(sourceId, url, {
    accept:
      options.accept ??
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    ...options,
  });

  const text = await response.text();

  if (isCloudflareChallengeBody(text)) {
    throw new CloudflareRequiredError(sourceId, options.challengeUrl ?? url);
  }

  if (!response.ok) {
    throw new SourceError(
      sourceId,
      `HTTP ${response.status} fetching ${url}`,
      response.status
    );
  }

  return text;
}

export async function sourceFetchJson<T>(
  sourceId: string,
  url: string,
  options: SourceFetchOptions = {}
): Promise<T> {
  const response = await sourceFetch(sourceId, url, {
    accept: options.accept ?? 'application/json, text/plain, */*',
    ...options,
  });

  const text = await response.text();

  if (isCloudflareChallengeBody(text)) {
    throw new CloudflareRequiredError(sourceId, options.challengeUrl ?? url);
  }

  if (!response.ok) {
    throw new SourceError(
      sourceId,
      `HTTP ${response.status} fetching ${url}`,
      response.status
    );
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SourceError(
      sourceId,
      `Invalid JSON response from ${url}`,
      response.status
    );
  }
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  middot: '·',
  times: '×',
  divide: '÷',
  deg: '°',
  plusmn: '±',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  hearts: '♥',
  star: '★',
};

/**
 * Pure-JS HTML entity decoder (Hermes & Node safe).
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) {
    return input;
  }

  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (match, entity: string) => {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const codePoint = Number.parseInt(entity.slice(2), 16);
        if (
          Number.isFinite(codePoint) &&
          codePoint >= 0 &&
          codePoint <= 0x10ffff
        ) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return match;
          }
        }
        return match;
      }

      if (entity.startsWith('#')) {
        const codePoint = Number.parseInt(entity.slice(1), 10);
        if (
          Number.isFinite(codePoint) &&
          codePoint >= 0 &&
          codePoint <= 0x10ffff
        ) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return match;
          }
        }
        return match;
      }

      const named = NAMED_HTML_ENTITIES[entity.toLowerCase()];
      return named !== undefined ? named : match;
    }
  );
}

/**
 * Strips HTML tags and decodes HTML entities into clean readable plain text
 * while preserving paragraph breaks (Hermes & Node safe).
 */
export function stripHtml(html: string): string {
  if (!html) {
    return '';
  }

  const withoutBlocks = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeHtmlEntities(withoutBlocks);

  return decoded
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Resolves a possibly-relative URL against a base origin without Node-specific APIs.
 */
export function resolveUrl(
  baseUrl: string,
  maybeRelative?: string | null
): string {
  const raw = (maybeRelative ?? '').trim();
  if (!raw) {
    return '';
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  if (raw.startsWith('//')) {
    return `https:${raw}`;
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (raw.startsWith('/')) {
    return `${cleanBase}${raw}`;
  }
  return `${cleanBase}/${raw}`;
}

/**
 * Extracts a numeric chapter number from strings such as:
 * "Chapter 12.5", "Ch. 375-eng-li", "Episode 42", "Prologue" -> 0.
 */
export function parseChapterNumber(text: string): number {
  const cleaned = (text ?? '').trim();
  if (!cleaned) {
    return 0;
  }
  if (/^prologue\b/i.test(cleaned)) {
    return 0;
  }

  // Prefer explicit chapter/episode/ch number
  const explicit = cleaned.match(
    /(?:chapter|ch\.?|ep\.?|episode|#)\s*0*(\d+(?:[._-]\d+)?)/i
  );
  if (explicit?.[1]) {
    const normalized = explicit[1].replace(/[_-]/g, '.');
    const parsed = Number.parseFloat(normalized);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  // Fallback: first numeric token (e.g. "375-eng-li" -> 375, "12.5" -> 12.5)
  const firstNum = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (firstNum?.[1]) {
    const parsed = Number.parseFloat(firstNum[1]);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return 0;
}

/**
 * Normalizes site-specific status labels into canonical `MangaStatus`.
 */
export function normalizeStatus(raw?: string | null): MangaStatus {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) {
    return 'unknown';
  }
  if (
    value.includes('ongoing') ||
    value.includes('on-going') ||
    value.includes('publishing') ||
    value.includes('releasing') ||
    value.includes('new')
  ) {
    return 'ongoing';
  }
  if (
    value.includes('complete') ||
    value.includes('finished') ||
    value.includes('end')
  ) {
    return 'completed';
  }
  if (value.includes('hiatus') || value.includes('on hold')) {
    return 'hiatus';
  }
  if (
    value.includes('cancel') ||
    value.includes('drop') ||
    value.includes('discontinued') ||
    value.includes('axed')
  ) {
    return 'cancelled';
  }
  return 'unknown';
}

/**
 * Safely parses ISO or human-readable dates into Unix ms timestamps.
 */
export function parseDateToMs(raw?: string | null): number | undefined {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return undefined;
  }

  // Normalize Django-style dates like "Dec. 10, 2026, 3:51 p.m."
  const normalized = trimmed
    .replace(/\b([A-Za-z]{3,4})\./g, '$1')
    .replace(/\ba\.m\./gi, 'AM')
    .replace(/\bp\.m\./gi, 'PM');

  const direct = Date.parse(normalized);
  if (Number.isFinite(direct)) {
    return direct;
  }

  // Relative date support: "2 hours ago", "3 days ago", "1 month ago"
  const rel = trimmed.match(
    /(\d+)\s*(second|sec|minute|min|hour|hr|day|week|wk|month|mo|year|yr)s?\s*ago/i
  );
  if (rel?.[1] && rel[2]) {
    const amount = Number.parseInt(rel[1], 10);
    const unit = rel[2].toLowerCase();
    const now = Date.now();
    const msPerUnit: Record<string, number> = {
      second: 1000,
      sec: 1000,
      minute: 60_000,
      min: 60_000,
      hour: 3_600_000,
      hr: 3_600_000,
      day: 86_400_000,
      week: 604_800_000,
      wk: 604_800_000,
      month: 2_592_000_000,
      mo: 2_592_000_000,
      year: 31_536_000_000,
      yr: 31_536_000_000,
    };
    const factor = msPerUnit[unit];
    if (factor) {
      return now - amount * factor;
    }
  }

  return undefined;
}
