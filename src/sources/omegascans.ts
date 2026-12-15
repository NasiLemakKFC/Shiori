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

interface OmegaTagItem {
  id: number;
  name: string;
}

type OmegaTagsResponse = OmegaTagItem[] | { data?: OmegaTagItem[] };

const OMEGA_SORTS: SourceFilterOption[] = [
  { value: 'total_views', label: 'Popular' },
  { value: 'latest', label: 'Latest' },
  { value: 'updated_at', label: 'Updated' },
  { value: 'created_at', label: 'Newest' },
  { value: 'rating', label: 'Rating' },
  { value: 'title', label: 'Title' },
];

const OMEGA_STATUSES: SourceFilterOption[] = [
  { value: 'Ongoing', label: 'Ongoing' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Hiatus', label: 'Hiatus' },
  { value: 'Dropped', label: 'Dropped' },
];

const OMEGA_TYPES: SourceFilterOption[] = [
  { value: 'Comic', label: 'Comic' },
  { value: 'Novel', label: 'Novel' },
];

const OMEGA_FALLBACK_GENRES: SourceFilterOption[] = [
  { value: '1', label: 'Romance' },
  { value: '2', label: 'Drama' },
  { value: '3', label: 'Fantasy' },
  { value: '8', label: 'Harem' },
  { value: '16', label: 'MILF' },
];

const OMEGA_SORT_MAP: Record<string, string> = {
  popular: 'total_views',
  total_views: 'total_views',
  latest: 'latest',
  updated: 'updated_at',
  updated_at: 'updated_at',
  new: 'created_at',
  created_at: 'created_at',
  rating: 'rating',
  title: 'title',
};

const OMEGA_STATUS_MAP: Record<string, string> = {
  ongoing: 'Ongoing',
  completed: 'Completed',
  hiatus: 'Hiatus',
  dropped: 'Dropped',
  cancelled: 'Dropped',
  canceled: 'Dropped',
};

const OMEGA_TYPE_MAP: Record<string, string> = {
  comic: 'Comic',
  manhwa: 'Comic',
  manga: 'Comic',
  manhua: 'Comic',
  webtoon: 'Comic',
  novel: 'Novel',
};

let cachedTags: SourceFilterOption[] | null = null;
const seriesIdCache = new Map<string, number>();

async function fetchOmegaTags(): Promise<SourceFilterOption[]> {
  if (cachedTags) {
    return cachedTags;
  }
  try {
    const raw = await sourceFetchJson<OmegaTagsResponse>(
      SOURCE_ID,
      `${API_BASE_URL}/tags`,
      apiOptions()
    );
    const list = Array.isArray(raw) ? raw : raw?.data ?? [];
    const seen = new Set<string>();
    const options: SourceFilterOption[] = [];
    for (const tag of list) {
      if (typeof tag?.id !== 'number' || !Number.isFinite(tag.id)) {
        continue;
      }
      const value = String(tag.id);
      const label = decodeHtmlEntities(tag.name ?? '').trim();
      if (!label || seen.has(value)) {
        continue;
      }
      seen.add(value);
      options.push({ value, label });
    }
    if (options.length > 0) {
      cachedTags = options;
      return options;
    }
  } catch {
    // Fall back to known tags if offline or blocked.
  }
  return OMEGA_FALLBACK_GENRES;
}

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

interface OmegaQueryParams {
  orderBy: string;
  orderDirection?: 'asc' | 'desc';
  query?: string;
  status?: string;
  seriesType?: string;
  tagIds?: number[];
}

async function fetchSeriesList(
  page: number,
  options: OmegaQueryParams
): Promise<MangaListResult> {
  const safePage = Math.max(1, page);
  const params = [
    `page=${safePage}`,
    `perPage=${PER_PAGE}`,
    `orderBy=${encodeURIComponent(options.orderBy)}`,
    `orderDirection=${options.orderDirection === 'asc' ? 'asc' : 'desc'}`,
    `series_type=${encodeURIComponent(options.seriesType ?? 'Comic')}`,
  ];
  if (options.query && options.query.trim().length > 0) {
    params.push(`query_string=${encodeURIComponent(options.query.trim())}`);
  }
  if (options.status) {
    params.push(`status=${encodeURIComponent(options.status)}`);
  }
  if (options.tagIds && options.tagIds.length > 0) {
    params.push(`tags_ids=${encodeURIComponent(JSON.stringify(options.tagIds))}`);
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
    return fetchSeriesList(page, { orderBy: 'total_views', orderDirection: 'desc' });
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    return fetchSeriesList(page, { orderBy: 'latest', orderDirection: 'desc' });
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const orderBy =
      (filters?.sort
        ? OMEGA_SORT_MAP[filters.sort.toLowerCase().trim()]
        : undefined) ?? 'total_views';
    const orderDirection = filters?.order === 'asc' ? 'asc' : 'desc';
    const status = filters?.status
      ? OMEGA_STATUS_MAP[filters.status.toLowerCase().trim()]
      : undefined;
    const seriesType =
      (filters?.type
        ? OMEGA_TYPE_MAP[filters.type.toLowerCase().trim()]
        : undefined) ?? 'Comic';

    const tagIds: number[] = [];
    if (filters?.genres && filters.genres.length > 0) {
      const seen = new Set<number>();
      for (const raw of filters.genres) {
        const parsed = Number.parseInt(raw.trim(), 10);
        if (Number.isFinite(parsed) && parsed > 0 && !seen.has(parsed)) {
          seen.add(parsed);
          tagIds.push(parsed);
        }
      }
    }

    return fetchSeriesList(page, {
      orderBy,
      orderDirection,
      query,
      status,
      seriesType,
      tagIds: tagIds.length > 0 ? tagIds : undefined,
    });
  },

  async getFilterConfig(): Promise<SourceFilterConfig> {
    const genres = await fetchOmegaTags();
    return {
      supportsQuery: true,
      supportsOrder: true,
      supportsExcludeGenres: false,
      sorts: OMEGA_SORTS,
      statuses: OMEGA_STATUSES,
      types: OMEGA_TYPES,
      genres,
      defaultSort: 'total_views',
    };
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
