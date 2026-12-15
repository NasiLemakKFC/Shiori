import type {
  Chapter,
  MangaDetails,
  MangaListResult,
  PageImage,
  SourceFilterConfig,
  SourceFilterOption,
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

interface AsuraGenresResponse {
  data?: AsuraGenre[];
}

const ASURA_SORTS: SourceFilterOption[] = [
  { value: 'popular', label: 'Popular' },
  { value: 'latest', label: 'Latest' },
  { value: 'rating', label: 'Rating' },
  { value: 'title', label: 'Title' },
];

const ASURA_STATUSES: SourceFilterOption[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
  { value: 'dropped', label: 'Dropped' },
];

const ASURA_TYPES: SourceFilterOption[] = [
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
];

const ASURA_FALLBACK_GENRES: SourceFilterOption[] = [
  { value: 'action', label: 'Action' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'drama', label: 'Drama' },
  { value: 'fantasy', label: 'Fantasy' },
  { value: 'historical', label: 'Historical' },
  { value: 'horror', label: 'Horror' },
  { value: 'isekai', label: 'Isekai' },
  { value: 'magic', label: 'Magic' },
  { value: 'martial-arts', label: 'Martial Arts' },
  { value: 'monsters', label: 'Monsters' },
  { value: 'murim', label: 'Murim' },
  { value: 'mystery', label: 'Mystery' },
  { value: 'necromancer', label: 'Necromancer' },
  { value: 'overpowered', label: 'Overpowered' },
  { value: 'psychological', label: 'Psychological' },
  { value: 'regression', label: 'Regression' },
  { value: 'reincarnation', label: 'Reincarnation' },
  { value: 'romance', label: 'Romance' },
  { value: 'school-life', label: 'School Life' },
  { value: 'sci-fi', label: 'Sci-Fi' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'shounen', label: 'Shounen' },
  { value: 'slice-of-life', label: 'Slice of Life' },
  { value: 'sports', label: 'Sports' },
  { value: 'supernatural', label: 'Supernatural' },
  { value: 'system', label: 'System' },
  { value: 'thriller', label: 'Thriller' },
  { value: 'tragedy', label: 'Tragedy' },
];

let cachedGenres: SourceFilterOption[] | null = null;

function slugifyGenre(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function fetchAsuraGenres(): Promise<SourceFilterOption[]> {
  if (cachedGenres) {
    return cachedGenres;
  }
  try {
    const json = await sourceFetchJson<AsuraGenresResponse>(
      SOURCE_ID,
      `${API_BASE_URL}/genres`,
      asuraApiOptions()
    );
    const seen = new Set<string>();
    const options: SourceFilterOption[] = [];
    for (const item of json.data ?? []) {
      const label = decodeHtmlEntities(item.name ?? '').trim();
      const value = (item.slug?.trim() || slugifyGenre(label)).toLowerCase();
      if (!value || !label || seen.has(value)) {
        continue;
      }
      seen.add(value);
      options.push({ value, label });
    }
    if (options.length > 0) {
      cachedGenres = options;
      return options;
    }
  } catch {
    // Fall back to curated genres when offline or challenged.
  }
  return ASURA_FALLBACK_GENRES;
}

const ASURA_SORT_MAP: Record<string, string> = {
  popular: 'popular',
  latest: 'latest',
  updated: 'latest',
  rating: 'rating',
  title: 'title',
};

const ASURA_STATUS_MAP: Record<string, string> = {
  ongoing: 'ongoing',
  completed: 'completed',
  hiatus: 'hiatus',
  dropped: 'dropped',
  cancelled: 'dropped',
  canceled: 'dropped',
};

const ASURA_TYPE_SET = new Set(['manhwa', 'manga', 'manhua']);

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
    const trimmedQuery = query.trim();
    if (trimmedQuery.length > 0) {
      params.search = trimmedQuery;
    }
    if (filters?.sort) {
      const mappedSort = ASURA_SORT_MAP[filters.sort.toLowerCase().trim()];
      if (mappedSort) {
        params.sort = mappedSort;
        params.order = filters.order === 'asc' ? 'asc' : 'desc';
      }
    } else if (filters?.order === 'asc' || filters?.order === 'desc') {
      params.sort = 'popular';
      params.order = filters.order;
    }
    if (filters?.status) {
      const mappedStatus = ASURA_STATUS_MAP[filters.status.toLowerCase().trim()];
      if (mappedStatus) {
        params.status = mappedStatus;
      }
    }
    if (filters?.type) {
      const normalizedType = filters.type.toLowerCase().trim();
      if (ASURA_TYPE_SET.has(normalizedType)) {
        params.type = normalizedType;
      }
    }
    if (filters?.genres && filters.genres.length > 0) {
      const slugs = Array.from(
        new Set(
          filters.genres
            .map((g) => g.trim().toLowerCase())
            .filter((g) => g.length > 0)
        )
      );
      if (slugs.length > 0) {
        params.genres = slugs.join(',');
      }
    }
    return fetchSeriesList(page, params);
  },

  async getFilterConfig(): Promise<SourceFilterConfig> {
    const genres = await fetchAsuraGenres();
    return {
      supportsQuery: true,
      supportsOrder: true,
      supportsExcludeGenres: false,
      sorts: ASURA_SORTS,
      statuses: ASURA_STATUSES,
      types: ASURA_TYPES,
      genres,
      defaultSort: 'popular',
    };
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
