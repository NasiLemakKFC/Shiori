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
  resolveUrl,
  sourceFetchJson,
  stripHtml,
} from './http';
import { SourceError, type MangaSource } from './types';

const SOURCE_ID = 'omegascans';
const BASE_URL = 'https://omegascans.org';
const API_BASE_URL = 'https://api.omegascans.org';
const MEDIA_BASE_URL = 'https://media.omegascans.org';
const PER_PAGE = 20;

interface OmegaPaginationMeta {
  current_page: number;
  last_page: number;
  total: number;
  next_page_url?: string | null;
}

interface OmegaSeriesItem {
  id: number;
  title: string;
  series_slug: string;
  thumbnail?: string | null;
  description?: string | null;
  alternative_names?: string | null;
  status?: string | null;
  author?: string | null;
  studio?: string | null;
  rating?: number | string | null;
  tags?: { id?: number; name: string }[];
}

interface OmegaQueryResponse {
  meta?: OmegaPaginationMeta;
  data?: OmegaSeriesItem[];
}

interface OmegaChapterItem {
  id: number;
  chapter_name: string;
  chapter_title?: string | null;
  chapter_slug: string;
  price?: number | null;
  created_at?: string | null;
  free_at?: string | null;
}

interface OmegaChapterQueryResponse {
  meta?: OmegaPaginationMeta;
  data?: OmegaChapterItem[];
}

interface OmegaChapterPagesResponse {
  paywall?: boolean;
  chapter?: {
    id?: number;
    chapter_slug?: string;
    chapter_data?: {
      images?: string[];
    } | null;
  } | null;
}

const seriesIdCache = new Map<string, number>();

function extractSeriesSlug(mangaIdOrUrl: string): string {
  const trimmed = mangaIdOrUrl.trim().replace(/\/+$/, '');
  const match = trimmed.match(/(?:^|\/)series\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]);
  }
  const stripped = trimmed.replace(/^https?:\/\/[^/]+\/?/i, '');
  return decodeURIComponent(stripped.split(/[/?#]/)[0] ?? trimmed);
}

function extractChapterRef(chapterIdOrUrl: string): {
  seriesSlug: string;
  chapterSlug: string;
} {
  const trimmed = chapterIdOrUrl.trim().replace(/\/+$/, '');

  // Full URL or path: /series/{series_slug}/{chapter_slug} or /chapter/{series_slug}/{chapter_slug}
  const urlMatch = trimmed.match(
    /(?:^|\/)(?:series|chapter)\/([^/?#]+)\/([^/?#]+)/i
  );
  if (urlMatch?.[1] && urlMatch[2]) {
    return {
      seriesSlug: decodeURIComponent(urlMatch[1]),
      chapterSlug: decodeURIComponent(urlMatch[2]),
    };
  }

  // Shorthand ID: `${seriesSlug}/${chapterSlug}`
  const parts = trimmed.replace(/^\/+/, '').split('/');
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return {
      seriesSlug: decodeURIComponent(parts[0]),
      chapterSlug: decodeURIComponent(parts[1]),
    };
  }

  throw new SourceError(
    SOURCE_ID,
    `Invalid Omega Scans chapter identifier: ${chapterIdOrUrl}`
  );
}

function resolveMediaUrl(url?: string | null): string {
  const raw = (url ?? '').trim();
  if (!raw) {
    return '';
  }
  return resolveUrl(MEDIA_BASE_URL, raw);
}

function parseAltTitles(raw?: string | null): string[] | undefined {
  if (!raw) {
    return undefined;
  }
  const list = decodeHtmlEntities(raw)
    .split(/[,;\n/|]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.toLowerCase() !== 'none');
  return list.length > 0 ? list : undefined;
}

function mapSeriesToSourceManga(item: OmegaSeriesItem): SourceManga {
  if (item.series_slug && typeof item.id === 'number') {
    seriesIdCache.set(item.series_slug, item.id);
  }
  return {
    id: item.series_slug,
    sourceId: SOURCE_ID,
    url: `${BASE_URL}/series/${item.series_slug}`,
    title: decodeHtmlEntities(item.title ?? '').trim(),
    coverUrl: resolveMediaUrl(item.thumbnail),
    author: item.author?.trim() || undefined,
    status: normalizeStatus(item.status),
  };
}

function apiOptions(challengePath = '/') {
  return {
    origin: BASE_URL,
    referer: `${BASE_URL}/`,
    challengeUrl: `${BASE_URL}${challengePath}`,
  };
}

async function fetchSeriesList(
  orderBy: 'total_views' | 'latest',
  page: number,
  query?: string
): Promise<MangaListResult> {
  const safePage = Math.max(1, page);
  const params = [
    `page=${safePage}`,
    `perPage=${PER_PAGE}`,
    `orderBy=${orderBy}`,
    'orderDirection=desc',
    'series_type=Comic',
  ];
  if (query && query.trim().length > 0) {
    params.push(`query_string=${encodeURIComponent(query.trim())}`);
  }

  const url = `${API_BASE_URL}/query?${params.join('&')}`;
  const json = await sourceFetchJson<OmegaQueryResponse>(
    SOURCE_ID,
    url,
    apiOptions()
  );

  const items = (json.data ?? [])
    .filter((entry) => Boolean(entry.series_slug))
    .map(mapSeriesToSourceManga);

  const meta = json.meta;
  const hasNextPage = meta
    ? meta.current_page < meta.last_page || Boolean(meta.next_page_url)
    : items.length >= PER_PAGE;

  return {
    items,
    hasNextPage,
    page: meta?.current_page ?? safePage,
  };
}

export const omegaScansSource: MangaSource = {
  id: SOURCE_ID,
  name: 'Omega Scans',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,

  async getPopular(page = 1): Promise<MangaListResult> {
    return fetchSeriesList('total_views', page);
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    return fetchSeriesList('latest', page);
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const orderBy =
      filters?.sort === 'latest' || filters?.sort === 'updated'
        ? 'latest'
        : 'total_views';
    return fetchSeriesList(orderBy, page, query);
  },

  async getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails> {
    const slug = extractSeriesSlug(mangaIdOrUrl);
    const url = `${API_BASE_URL}/series/${encodeURIComponent(slug)}`;
    const data = await sourceFetchJson<OmegaSeriesItem>(
      SOURCE_ID,
      url,
      apiOptions(`/series/${encodeURIComponent(slug)}`)
    );

    if (typeof data.id === 'number') {
      seriesIdCache.set(slug, data.id);
    }

    const numericRating =
      typeof data.rating === 'number'
        ? data.rating
        : typeof data.rating === 'string' && data.rating.trim().length > 0
          ? Number.parseFloat(data.rating)
          : undefined;

    return {
      id: data.series_slug || slug,
      sourceId: SOURCE_ID,
      url: `${BASE_URL}/series/${data.series_slug || slug}`,
      title: decodeHtmlEntities(data.title ?? '').trim(),
      altTitles: parseAltTitles(data.alternative_names),
      coverUrl: resolveMediaUrl(data.thumbnail),
      author: data.author?.trim() || undefined,
      artist: data.studio?.trim() || undefined,
      description: data.description ? stripHtml(data.description) : undefined,
      genres: (data.tags ?? [])
        .map((tag) => decodeHtmlEntities(tag.name ?? '').trim())
        .filter(Boolean),
      status: normalizeStatus(data.status),
      rating:
        numericRating !== undefined && Number.isFinite(numericRating)
          ? numericRating
          : undefined,
    };
  },

  async getChapters(mangaIdOrUrl: string): Promise<Chapter[]> {
    const slug = extractSeriesSlug(mangaIdOrUrl);
    let seriesId = seriesIdCache.get(slug);

    if (seriesId === undefined) {
      const series = await sourceFetchJson<OmegaSeriesItem>(
        SOURCE_ID,
        `${API_BASE_URL}/series/${encodeURIComponent(slug)}`,
        apiOptions(`/series/${encodeURIComponent(slug)}`)
      );
      seriesId = series.id;
      if (typeof seriesId === 'number') {
        seriesIdCache.set(slug, seriesId);
      }
    }

    if (typeof seriesId !== 'number') {
      throw new SourceError(
        SOURCE_ID,
        `Could not resolve numeric series ID for Omega Scans slug "${slug}"`
      );
    }

    const allRaw: OmegaChapterItem[] = [];
    let currentPage = 1;
    let lastPage = 1;

    do {
      const url = `${API_BASE_URL}/chapter/query?page=${currentPage}&perPage=999&series_id=${seriesId}`;
      const json = await sourceFetchJson<OmegaChapterQueryResponse>(
        SOURCE_ID,
        url,
        apiOptions(`/series/${encodeURIComponent(slug)}`)
      );
      if (Array.isArray(json.data)) {
        allRaw.push(...json.data);
      }
      lastPage = json.meta?.last_page ?? 1;
      currentPage += 1;
    } while (currentPage <= lastPage && currentPage <= 20);

    return allRaw
      .filter((ch) => Boolean(ch.chapter_slug))
      .map((ch): Chapter => {
        const cleanName = decodeHtmlEntities(ch.chapter_name ?? '').trim();
        const cleanTitle = decodeHtmlEntities(ch.chapter_title ?? '').trim();
        const displayTitle =
          cleanTitle &&
          cleanTitle.toLowerCase() !== cleanName.toLowerCase()
            ? `${cleanName} - ${cleanTitle}`
            : cleanName || ch.chapter_slug;

        return {
          id: `${slug}/${ch.chapter_slug}`,
          mangaId: slug,
          sourceId: SOURCE_ID,
          url: `${BASE_URL}/series/${slug}/${ch.chapter_slug}`,
          title: displayTitle,
          chapterNumber: parseChapterNumber(cleanName || ch.chapter_slug),
          uploadedAt: parseDateToMs(ch.created_at),
          dateText: ch.created_at ?? undefined,
          isLocked: Number(ch.price ?? 0) > 0,
        };
      });
  },

  async getPageList(chapterIdOrUrl: string): Promise<PageImage[]> {
    const { seriesSlug, chapterSlug } = extractChapterRef(chapterIdOrUrl);
    const url = `${API_BASE_URL}/chapter/${encodeURIComponent(seriesSlug)}/${encodeURIComponent(chapterSlug)}`;
    const json = await sourceFetchJson<OmegaChapterPagesResponse>(
      SOURCE_ID,
      url,
      apiOptions(
        `/series/${encodeURIComponent(seriesSlug)}/${encodeURIComponent(chapterSlug)}`
      )
    );

    if (json.paywall) {
      throw new SourceError(
        SOURCE_ID,
        'This chapter is locked behind a paywall on Omega Scans.',
        402
      );
    }

    const images = json.chapter?.chapter_data?.images ?? [];
    if (images.length === 0) {
      throw new SourceError(
        SOURCE_ID,
        'No chapter images returned by Omega Scans (chapter may be locked).',
        404
      );
    }

    const headers = this.getImageHeaders();
    return images
      .map((img) => resolveMediaUrl(img))
      .filter(Boolean)
      .map((imageUrl, index) => ({
        index,
        imageUrl,
        headers,
      }));
  },

  getImageHeaders(): Record<string, string> {
    return {
      Referer: `${BASE_URL}/`,
      'User-Agent': MOBILE_USER_AGENT,
    };
  },
};
