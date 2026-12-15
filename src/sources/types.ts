import type {
  Chapter,
  MangaDetails,
  MangaListResult,
  PageImage,
  SourceFilterConfig,
  SourceFilterOption,
  SourceFilterOptions,
} from '../types/manga';

export type { SourceFilterConfig, SourceFilterOption };

/**
 * Plugin contract implemented by every manga source scraper/API adapter.
 */
export interface MangaSource {
  /** Unique lowercase slug identifier (e.g. 'mangadex', 'asurascans') */
  readonly id: string;
  /** Human-readable display name */
  readonly name: string;
  /** Base origin URL without trailing slash */
  readonly baseUrl: string;
  /** Source favicon or icon URL */
  readonly iconUrl: string;
  /** ISO 639-1 language code (e.g. 'en') */
  readonly lang: string;
  /** Whether the source may trigger Cloudflare challenges requiring WebView cookie capture */
  readonly supportsCloudflareWebView: boolean;
  /** Optional NSFW indicator */
  readonly isNsfw?: boolean;

  getPopular(page?: number): Promise<MangaListResult>;
  getLatest(page?: number): Promise<MangaListResult>;
  search(
    query: string,
    page?: number,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult>;
  getFilterConfig?: () => Promise<SourceFilterConfig>;
  getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails>;
  getChapters(mangaIdOrUrl: string): Promise<Chapter[]>;
  getPageList(chapterIdOrUrl: string): Promise<PageImage[]>;
  getImageHeaders(imageUrl?: string): Record<string, string>;
}

/**
 * Base error thrown by source implementations.
 */
export class SourceError extends Error {
  readonly sourceId: string;
  readonly statusCode?: number;

  constructor(sourceId: string, message: string, statusCode?: number) {
    super(message);
    this.name = 'SourceError';
    this.sourceId = sourceId;
    this.statusCode = statusCode;
  }
}

/**
 * Thrown when a source returns a Cloudflare challenge (HTTP 403/503 or Turnstile/JS challenge)
 * so the UI can present the built-in Cloudflare WebView cookie solver.
 */
export class CloudflareRequiredError extends SourceError {
  readonly challengeUrl: string;

  constructor(sourceId: string, challengeUrl: string, message?: string) {
    super(
      sourceId,
      message ?? `Cloudflare verification required for ${sourceId}`,
      403
    );
    this.name = 'CloudflareRequiredError';
    this.challengeUrl = challengeUrl;
  }
}
