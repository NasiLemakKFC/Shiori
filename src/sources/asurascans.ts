import type {
  Chapter,
  MangaDetails,
  MangaListResult,
  PageImage,
  SourceFilterOptions,
  SourceManga,
} from '../types/manga';
import {
  MOBILE_USER_AGENT,
  decodeHtmlEntities,
  normalizeStatus,
  parseChapterNumber,
  parseDateToMs,
  sourceFetchJson,
  stripHtml,
} from './http';
import { SourceError, type MangaSource } from './types';

const SOURCE_ID = 'asurascans';
const BASE_URL = 'https://asurascans.com';
const API_BASE_URL = 'https://asurascans.com/api';
const CHALLENGE_URL = 'https://asurascans.com/browse/comics';
const PAGE_LIMIT = 20;

interface AsuraGenre {
  id?: number;
  name: string;
  slug?: string;
}

interface AsuraSeriesItem {
  id: number;
  slug: string;
  title: string;
  alt_titles?: string[] | string | null;
  description?: string | null;
  cover?: string | null;
  cover_url?: string | null;
  status?: string | null;
  type?: string | null;
  author?: string | null;
  artist?: string | null;
  rating?: number | string | null;
  chapter_count?: number;
  genres?: (AsuraGenre | string)[];
  public_url?: string | null;
}

interface AsuraSeriesListResponse {
  data?: AsuraSeriesItem[];
  meta?: {
    total?: number;
    per_page?: number;
    has_more?: boolean;
  };
}

interface AsuraSeriesDetailResponse {
  series?: AsuraSeriesItem;
  data?: AsuraSeriesItem;
}

interface AsuraChapterItem {
  id: number;
  series_id?: number;
  number: number | string;
  title?: string | null;
  slug?: string | null;
  page_count?: number | null;
  is_premium?: boolean;
  early_access_until?: string | null;
  published_at?: string | null;
  created_at?: string | null;
  series_slug?: string | null;
}

interface AsuraChaptersResponse {
  data?: AsuraChapterItem[];
}

interface AsuraPageItem {
  url: string;
  width?: number | null;
  height?: number | null;
}

interface AsuraChapterPagesResponse {
  data?: {
    is_locked?: boolean;
    access_gate?: string | null;
    unlock_time?: string | null;
    chapter?: {
      id?: number;
      number?: number | string;
      slug?: string;
      pages?: AsuraPageItem[];
    } | null;
  };
}

/**
 * Mandatory headers on EVERY Asura Scans API call to avoid 403 rejections.
 */
function asuraApiOptions() {
  return {
    referer: `${BASE_URL}/`,
    origin: BASE_URL,
    challengeUrl: CHALLENGE_URL,
  };
}

function extractSeriesSlug(mangaIdOrUrl: string): string {
  const trimmed = mangaIdOrUrl.trim().replace(/\/+$/, '');

  // Matches /series/{slug}
  const seriesMatch = trimmed.match(/(?:^|\/)series\/([^/?#]+)/i);
  if (seriesMatch?.[1]) {
    return decodeURIComponent(seriesMatch[1]);
  }

  // Matches legacy/rotating /comics/{slug}-{8hex}
  const comicsMatch = trimmed.match(/(?:^|\/)comics\/([^/?#]+)/i);
  if (comicsMatch?.[1]) {
    return decodeURIComponent(comicsMatch[1]).replace(/-[0-9a-f]{8}$/i, '');
  }

  const stripped = trimmed.replace(/^https?:\/\/[^/]+\/?/i, '');
  return decodeURIComponent(stripped.split(/[/?#]/)[0] ?? trimmed);
}

function extractChapterRef(chapterIdOrUrl: string): {
  seriesSlug: string;
  chapterRef: string;
} {
  const trimmed = chapterIdOrUrl.trim().replace(/\/+$/, '');

  // Matches /series/{slug}/chapter/{ref} or /series/{slug}/chapters/{ref}
  const urlMatch = trimmed.match(
    /(?:^|\/)series\/([^/?#]+)\/chapters?\/([^/?#]+)/i
  );
  if (urlMatch?.[1] && urlMatch[2]) {
    return {
      seriesSlug: decodeURIComponent(urlMatch[1]),
      chapterRef: decodeURIComponent(urlMatch[2]),
    };
  }

  // Matches shorthand `${seriesSlug}/${chapterRef}`
  const parts = trimmed.replace(/^\/+/, '').split('/');
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return {
      seriesSlug: decodeURIComponent(parts[0]),
      chapterRef: decodeURIComponent(parts[1]),
    };
  }

  throw new SourceError(
    SOURCE_ID,
    `Invalid Asura Scans chapter identifier: ${chapterIdOrUrl}`
  );
}

function parseAltTitles(raw?: string[] | string | null): string[] | undefined {
  if (!raw) {
    return undefined;
  }
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((item) => decodeHtmlEntities(String(item)).trim())
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  const split = decodeHtmlEntities(raw)
    .split(/[,;\n/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return split.length > 0 ? split : undefined;
}

function mapSeriesToSourceManga(item: AsuraSeriesItem): SourceManga {
  return {
    id: item.slug,
    sourceId: SOURCE_ID,
    url: `${BASE_URL}/series/${item.slug}`,
    title: decodeHtmlEntities(item.title ?? '').trim(),
    coverUrl: (item.cover || item.cover_url || '').trim(),
    author: item.author?.trim() || undefined,
    status: normalizeStatus(item.status),
  };
}

async function fetchSeriesList(
  page: number,
  params: Record<string, string>
): Promise<MangaListResult> {
  const safePage = Math.max(1, page);
  const offset = (safePage - 1) * PAGE_LIMIT;
  const queryParts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  }
  queryParts.push(`limit=${PAGE_LIMIT}`);
  queryParts.push(`offset=${offset}`);

  const url = `${API_BASE_URL}/series?${queryParts.join('&')}`;
  const json = await sourceFetchJson<AsuraSeriesListResponse>(
    SOURCE_ID,
    url,
    asuraApiOptions()
  );

  const rawItems = json.data ?? [];
  const items = rawItems
    .filter((entry) => Boolean(entry.slug))
    .map(mapSeriesToSourceManga);

  const meta = json.meta;
  const hasNextPage =
    typeof meta?.has_more === 'boolean'
      ? meta.has_more
      : typeof meta?.total === 'number'
        ? offset + items.length < meta.total
        : items.length >= PAGE_LIMIT;

  return {
    items,
    hasNextPage,
    page: safePage,
  };
}

export const asuraScansSource: MangaSource = {
  id: SOURCE_ID,
  name: 'Asura Scans',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,

  async getPopular(page = 1): Promise<MangaListResult> {
    return fetchSeriesList(page, { sort: 'popular', order: 'desc' });
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    return fetchSeriesList(page, { sort: 'latest', order: 'desc' });
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const params: Record<string, string> = {};
    if (query.trim().length > 0) {
      params.search = query.trim();
    }
    if (filters?.sort) {
      const sortMap: Record<NonNullable<SourceFilterOptions['sort']>, string> = {
        popular: 'popular',
        latest: 'latest',
        updated: 'latest',
        rating: 'rating',
      };
      params.sort = sortMap[filters.sort];
      params.order = 'desc';
    }
    return fetchSeriesList(page, params);
  },

  async getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails> {
    const slug = extractSeriesSlug(mangaIdOrUrl);
    const url = `${API_BASE_URL}/series/${encodeURIComponent(slug)}`;
    const json = await sourceFetchJson<AsuraSeriesDetailResponse>(
      SOURCE_ID,
      url,
      asuraApiOptions()
    );

    const series = json.series ?? json.data;
    if (!series) {
      throw new SourceError(
        SOURCE_ID,
        `Series "${slug}" not found on Asura Scans`,
        404
      );
    }

    const numericRating =
      typeof series.rating === 'number'
        ? series.rating
        : typeof series.rating === 'string' && series.rating.trim().length > 0
          ? Number.parseFloat(series.rating)
          : undefined;

    const genres = (series.genres ?? [])
      .map((g) =>
        decodeHtmlEntities(typeof g === 'string' ? g : g.name ?? '').trim()
      )
      .filter(Boolean);

    const stableSlug = series.slug || slug;

    return {
      id: stableSlug,
      sourceId: SOURCE_ID,
      url: `${BASE_URL}/series/${stableSlug}`,
      title: decodeHtmlEntities(series.title ?? stableSlug).trim(),
      altTitles: parseAltTitles(series.alt_titles),
      coverUrl: (series.cover || series.cover_url || '').trim(),
      author: series.author?.trim() || undefined,
      artist: series.artist?.trim() || undefined,
      description: series.description
        ? stripHtml(series.description)
        : undefined,
      genres,
      status: normalizeStatus(series.status),
      rating:
        numericRating !== undefined && Number.isFinite(numericRating)
          ? numericRating
          : undefined,
    };
  },

  async getChapters(mangaIdOrUrl: string): Promise<Chapter[]> {
    const slug = extractSeriesSlug(mangaIdOrUrl);
    const url = `${API_BASE_URL}/series/${encodeURIComponent(slug)}/chapters`;
    const json = await sourceFetchJson<AsuraChaptersResponse>(
      SOURCE_ID,
      url,
      asuraApiOptions()
    );

    const rawChapters = json.data ?? [];
    return rawChapters.map((ch): Chapter => {
      const numValue =
        typeof ch.number === 'number'
          ? ch.number
          : parseChapterNumber(String(ch.number ?? ch.slug ?? 0));
      const cleanSubtitle = decodeHtmlEntities(ch.title ?? '').trim();
      const displayTitle = `Chapter ${ch.number}${
        cleanSubtitle ? ` - ${cleanSubtitle}` : ''
      }`;
      const chapterRef = ch.slug?.trim() || String(ch.number);
      const seriesSlug = ch.series_slug?.trim() || slug;
      const dateStr = ch.published_at || ch.created_at || undefined;

      return {
        id: `${seriesSlug}/${chapterRef}`,
        mangaId: seriesSlug,
        sourceId: SOURCE_ID,
        url: `${BASE_URL}/series/${seriesSlug}/chapter/${chapterRef}`,
        title: displayTitle,
        chapterNumber: numValue,
        uploadedAt: parseDateToMs(dateStr),
        dateText: dateStr,
        isLocked: Boolean(ch.is_premium),
        totalPages:
          typeof ch.page_count === 'number' ? ch.page_count : undefined,
      };
    });
  },

  async getPageList(chapterIdOrUrl: string): Promise<PageImage[]> {
    const { seriesSlug, chapterRef } = extractChapterRef(chapterIdOrUrl);
    const url = `${API_BASE_URL}/series/${encodeURIComponent(seriesSlug)}/chapters/${encodeURIComponent(chapterRef)}`;
    const json = await sourceFetchJson<AsuraChapterPagesResponse>(
      SOURCE_ID,
      url,
      asuraApiOptions()
    );

    const payload = json.data;
    if (!payload) {
      throw new SourceError(
        SOURCE_ID,
        `Empty chapter payload from Asura Scans for ${seriesSlug}/${chapterRef}`,
        404
      );
    }

    if (payload.is_locked) {
      const unlockNote = payload.unlock_time
        ? ` Unlocks at ${payload.unlock_time}.`
        : '';
      throw new SourceError(
        SOURCE_ID,
        `This chapter is locked for early access / premium on Asura Scans.${unlockNote}`,
        402
      );
    }

    const pages = payload.chapter?.pages ?? [];
    if (pages.length === 0) {
      throw new SourceError(
        SOURCE_ID,
        `No pages returned for Asura Scans chapter ${seriesSlug}/${chapterRef}`,
        404
      );
    }

    const headers = this.getImageHeaders();
    return pages
      .filter((page) => Boolean(page?.url))
      .map((page, index): PageImage => ({
        index,
        imageUrl: page.url.trim(),
        headers,
        width:
          typeof page.width === 'number' && page.width > 0
            ? page.width
            : undefined,
        height:
          typeof page.height === 'number' && page.height > 0
            ? page.height
            : undefined,
      }));
  },

  getImageHeaders(): Record<string, string> {
    return {
      Referer: `${BASE_URL}/`,
      'User-Agent': MOBILE_USER_AGENT,
    };
  },
};
