import { parse, type HTMLElement } from 'node-html-parser';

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
  sourceFetchText,
  stripHtml,
} from './http';
import { SourceError, type MangaSource } from './types';

const SOURCE_ID = 'mgeko';
const BASE_URL = 'https://www.mgeko.cc';

interface MgekoBrowseResponse {
  results_html?: string;
  pagination_html?: string;
  total_results?: number;
  page?: number;
  num_pages?: number;
}

const MGEKO_SORTS: SourceFilterOption[] = [
  { value: 'popular_all_time', label: 'Popular (All Time)' },
  { value: 'latest', label: 'Latest' },
  { value: 'popular_daily', label: 'Popular (Daily)' },
  { value: 'popular_weekly', label: 'Popular (Weekly)' },
  { value: 'popular_monthly', label: 'Popular (Monthly)' },
  { value: 'recently_added', label: 'Recently Added' },
  { value: 'rating', label: 'Rating' },
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
];

const MGEKO_STATUSES: SourceFilterOption[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
];

const MGEKO_TYPES: SourceFilterOption[] = [
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'webtoon', label: 'Webtoon' },
];

const MGEKO_FALLBACK_GENRES: SourceFilterOption[] = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Gender Bender',
  'Harem',
  'Historical',
  'Horror',
  'Isekai',
  'Josei',
  'Magic',
  'Martial Arts',
  'Mature',
  'Mecha',
  'Mystery',
  'Psychological',
  'Reincarnation',
  'Romance',
  'School Life',
  'Sci-Fi',
  'Seinen',
  'Shoujo',
  'Shounen',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
  'Tragedy',
].map((name) => ({ value: name, label: name }));

const MGEKO_SORT_MAP: Record<string, string> = {
  popular: 'popular_all_time',
  popular_all_time: 'popular_all_time',
  latest: 'latest',
  updated: 'latest',
  popular_daily: 'popular_daily',
  popular_weekly: 'popular_weekly',
  popular_monthly: 'popular_monthly',
  new: 'recently_added',
  recently_added: 'recently_added',
  rating: 'rating',
  title: 'az',
  az: 'az',
  za: 'za',
};

const MGEKO_STATUS_SET = new Set(['ongoing', 'completed', 'hiatus']);
const MGEKO_TYPE_SET = new Set(['manga', 'manhwa', 'manhua', 'webtoon']);

let cachedGenres: SourceFilterOption[] | null = null;

async function fetchMgekoGenres(): Promise<SourceFilterOption[]> {
  if (cachedGenres) {
    return cachedGenres;
  }
  try {
    const browseUrl = `${BASE_URL}/browse-comics/`;
    const html = await sourceFetchText(SOURCE_ID, browseUrl, {
      referer: `${BASE_URL}/`,
      challengeUrl: browseUrl,
    });
    const root = parse(html);
    const chips = root.querySelectorAll(
      'button.chip--include[data-group="include_genres"]'
    );
    const seen = new Set<string>();
    const options: SourceFilterOption[] = [];
    for (const chip of chips) {
      const value = decodeHtmlEntities(
        chip.getAttribute('data-value') ?? ''
      ).trim();
      const label =
        decodeHtmlEntities(chip.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim() || value;
      if (!value || seen.has(value)) {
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
  return MGEKO_FALLBACK_GENRES;
}

function extractSlug(mangaIdOrUrl: string): string {
  const trimmed = mangaIdOrUrl.trim().replace(/\/+$/, '');
  const match = trimmed.match(/(?:^|\/)manga\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]);
  }
  const stripped = trimmed.replace(/^https?:\/\/[^/]+\/?/i, '');
  return decodeURIComponent(stripped.split(/[/?#]/)[0] ?? trimmed);
}

function isPlaceholderImage(src?: string | null): boolean {
  if (!src) {
    return true;
  }
  const lower = src.trim().toLowerCase();
  return (
    lower.length === 0 ||
    lower.startsWith('data:') ||
    lower.includes('default-placeholder') ||
    lower.includes('placeholder')
  );
}

function pickCardCover(img: HTMLElement | null): string {
  if (!img) {
    return '';
  }
  const src = img.getAttribute('src');
  const dataSrc = img.getAttribute('data-src');
  if (!isPlaceholderImage(src)) {
    return resolveUrl(BASE_URL, src);
  }
  if (!isPlaceholderImage(dataSrc)) {
    return resolveUrl(BASE_URL, dataSrc);
  }
  return resolveUrl(BASE_URL, src || dataSrc);
}

function pickDetailCover(img: HTMLElement | null): string {
  if (!img) {
    return '';
  }
  // On Mgeko detail pages, `src` is often `default-placeholder.png` and `data-src` has the real cover.
  const dataSrc = img.getAttribute('data-src');
  const src = img.getAttribute('src');
  if (!isPlaceholderImage(dataSrc)) {
    return resolveUrl(BASE_URL, dataSrc);
  }
  if (!isPlaceholderImage(src)) {
    return resolveUrl(BASE_URL, src);
  }
  return resolveUrl(BASE_URL, dataSrc || src);
}

function parseBrowseCards(html: string): SourceManga[] {
  if (!html) {
    return [];
  }
  const root = parse(html);
  const cards = root.querySelectorAll('article.comic-card');
  const items: SourceManga[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const link =
      card.querySelector('.comic-card__title a') ?? card.querySelector('a');
    const href = link?.getAttribute('href')?.trim();
    if (!href) {
      continue;
    }

    const slug = extractSlug(href);
    if (!slug || seen.has(slug)) {
      continue;
    }
    seen.add(slug);

    const title = decodeHtmlEntities(
      link?.textContent ?? card.querySelector('h3')?.textContent ?? slug
    ).trim();
    const coverImg =
      card.querySelector('.comic-card__cover img') ?? card.querySelector('img');

    items.push({
      id: slug,
      sourceId: SOURCE_ID,
      url: `${BASE_URL}/manga/${slug}/`,
      title,
      coverUrl: pickCardCover(coverImg),
    });
  }

  return items;
}

function cleanMgekoChapterTitle(rawTitle: string): string {
  const trimmed = decodeHtmlEntities(rawTitle).trim();
  if (!trimmed) {
    return 'Chapter';
  }
  // Mgeko often formats chapter titles like "375-eng-li" or "12.5-eng-li"
  const strippedSuffix = trimmed.replace(/-(?:eng-li|eng|li)$/i, '').trim();
  if (/^\d+(?:\.\d+)?$/.test(strippedSuffix)) {
    return `Chapter ${strippedSuffix}`;
  }
  if (/^\d+(?:\.\d+)?[\s:-]+/.test(strippedSuffix)) {
    return `Chapter ${strippedSuffix}`;
  }
  return strippedSuffix;
}

function cleanMgekoSynopsis(rawText: string): string {
  const cleaned = stripHtml(rawText);
  if (!cleaned) {
    return '';
  }
  // Strip Mgeko SEO boilerplate: "<Title> is a Manga/Manhwa/Manhua ... The Summary is"
  return cleaned
    .replace(/^[\s\S]*?\bThe Summary is\b\s*:?\s*/i, '')
    .trim();
}

async function fetchBrowse(
  page: number,
  params: Record<string, string>
): Promise<MangaListResult> {
  const safePage = Math.max(1, page);
  const queryParts = [`page=${safePage}`];
  for (const [k, v] of Object.entries(params)) {
    queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  }

  const url = `${BASE_URL}/browse-comics/data/?${queryParts.join('&')}`;
  const json = await sourceFetchJson<MgekoBrowseResponse>(SOURCE_ID, url, {
    referer: `${BASE_URL}/browse-comics/`,
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
    },
    challengeUrl: `${BASE_URL}/browse-comics/`,
  });

  const items = parseBrowseCards(json.results_html ?? '');
  const currentPage = json.page ?? safePage;
  const numPages = json.num_pages ?? currentPage;

  return {
    items,
    hasNextPage: currentPage < numPages,
    page: currentPage,
  };
}

export const mgekoSource: MangaSource = {
  id: SOURCE_ID,
  name: 'Mgeko',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,

  async getPopular(page = 1): Promise<MangaListResult> {
    return fetchBrowse(page, { sort: 'popular_all_time' });
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    return fetchBrowse(page, { sort: 'latest' });
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const params: Record<string, string> = {};
    const trimmedQuery = query.trim();
    if (trimmedQuery.length > 0) {
      params.q = trimmedQuery;
    }
    if (filters?.sort) {
      const key = filters.sort.toLowerCase().trim();
      const mappedSort =
        key === 'title' && filters.order === 'desc'
          ? 'za'
          : MGEKO_SORT_MAP[key];
      if (mappedSort) {
        params.sort = mappedSort;
      }
    }
    if (filters?.status) {
      const normalizedStatus = filters.status.toLowerCase().trim();
      if (MGEKO_STATUS_SET.has(normalizedStatus)) {
        params.status = normalizedStatus;
      }
    }
    if (filters?.type) {
      const normalizedType = filters.type.toLowerCase().trim();
      if (MGEKO_TYPE_SET.has(normalizedType)) {
        params.type = normalizedType;
      }
    }
    if (filters?.genres && filters.genres.length > 0) {
      const included = Array.from(
        new Set(filters.genres.map((g) => g.trim()).filter((g) => g.length > 0))
      );
      if (included.length > 0) {
        params.include_genres = included.join(',');
      }
    }
    if (filters?.excludeGenres && filters.excludeGenres.length > 0) {
      const excluded = Array.from(
        new Set(
          filters.excludeGenres.map((g) => g.trim()).filter((g) => g.length > 0)
        )
      );
      if (excluded.length > 0) {
        params.exclude_genres = excluded.join(',');
      }
    }
    return fetchBrowse(page, params);
  },

  async getFilterConfig(): Promise<SourceFilterConfig> {
    const genres = await fetchMgekoGenres();
    return {
      supportsQuery: true,
      supportsOrder: false,
      supportsExcludeGenres: true,
      sorts: MGEKO_SORTS,
      statuses: MGEKO_STATUSES,
      types: MGEKO_TYPES,
      genres,
      defaultSort: 'popular_all_time',
    };
  },

  async getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails> {
    const slug = extractSlug(mangaIdOrUrl);
    const url = `${BASE_URL}/manga/${encodeURIComponent(slug)}/`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);

    const title = decodeHtmlEntities(
      root.querySelector('h1.novel-title')?.textContent ??
        root.querySelector('h1')?.textContent ??
        slug
    ).trim();

    const rawAlt = decodeHtmlEntities(
      root.querySelector('h2.alternative-title')?.textContent ?? ''
    ).trim();
    const altTitles = rawAlt
      ? rawAlt
          .split(/[,;\n/|]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const coverImg = root.querySelector('figure.cover img');
    const coverUrl = pickDetailCover(coverImg);

    const rawAuthor = decodeHtmlEntities(
      root.querySelector('.author span[itemprop="author"]')?.textContent ??
        root.querySelector('.author a')?.textContent ??
        ''
    ).trim();
    const author =
      rawAuthor &&
      rawAuthor.toLowerCase() !== 'updating' &&
      rawAuthor.toLowerCase() !== 'unknown'
        ? rawAuthor
        : undefined;

    let statusText =
      root.querySelector(
        '.header-stats strong.ongoing, .header-stats strong.completed'
      )?.textContent ?? '';

    if (!statusText) {
      for (const span of root.querySelectorAll('.header-stats span')) {
        const label = span.querySelector('small')?.textContent?.trim().toLowerCase();
        if (label === 'status') {
          statusText = span.querySelector('strong')?.textContent ?? '';
          break;
        }
      }
    }

    const genres = root
      .querySelectorAll('.categories ul li a.property-item')
      .map((el) => decodeHtmlEntities(el.textContent).replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const descEl =
      root.querySelector('p.description') ?? root.querySelector('.description');
    const description = descEl
      ? cleanMgekoSynopsis(descEl.innerHTML || descEl.textContent)
      : undefined;

    return {
      id: slug,
      sourceId: SOURCE_ID,
      url,
      title,
      altTitles,
      coverUrl,
      author,
      description: description || undefined,
      genres,
      status: normalizeStatus(statusText),
    };
  },

  async getChapters(mangaIdOrUrl: string): Promise<Chapter[]> {
    const slug = extractSlug(mangaIdOrUrl);
    const url = `${BASE_URL}/manga/${encodeURIComponent(slug)}/all-chapters/`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/manga/${encodeURIComponent(slug)}/`,
      challengeUrl: url,
    });

    const root = parse(html);
    let rows = root.querySelectorAll('ol.chapter-list li');
    if (rows.length === 0) {
      rows = root.querySelectorAll('.chapter-list li');
    }

    const chapters: Chapter[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      const link = row.querySelector('a');
      const href = link?.getAttribute('href')?.trim();
      if (!href) {
        continue;
      }

      const fullUrl = resolveUrl(BASE_URL, href);
      const chapterId = href.startsWith('http')
        ? href.replace(/^https?:\/\/[^/]+/i, '')
        : href.startsWith('/')
          ? href
          : `/${href}`;

      if (seen.has(chapterId)) {
        continue;
      }
      seen.add(chapterId);

      const rawTitle =
        row.querySelector('strong.chapter-title')?.textContent?.trim() ??
        link?.getAttribute('title')?.trim() ??
        link?.textContent?.trim() ??
        '';
      const title = cleanMgekoChapterTitle(rawTitle);

      const timeEl = row.querySelector('time.chapter-update');
      const datetimeAttr = timeEl?.getAttribute('datetime')?.trim();
      const dateText = datetimeAttr || timeEl?.textContent?.trim() || undefined;

      chapters.push({
        id: chapterId,
        mangaId: slug,
        sourceId: SOURCE_ID,
        url: fullUrl,
        title,
        chapterNumber: parseChapterNumber(rawTitle || chapterId),
        uploadedAt: parseDateToMs(dateText),
        dateText,
      });
    }

    return chapters;
  },

  async getPageList(chapterIdOrUrl: string): Promise<PageImage[]> {
    const url = resolveUrl(BASE_URL, chapterIdOrUrl);
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);
    let imgNodes = root.querySelectorAll('#chapter-reader img.mgr-page');
    if (imgNodes.length === 0) {
      imgNodes = root.querySelectorAll('#chapter-reader img');
    }

    const seen = new Set<string>();
    const imageUrls: string[] = [];

    for (const img of imgNodes) {
      const alt = (img.getAttribute('alt') ?? '').toLowerCase();
      if (alt.includes('credits')) {
        continue;
      }

      const rawSrc =
        img.getAttribute('src')?.trim() ||
        img.getAttribute('data-src')?.trim() ||
        '';

      if (
        !rawSrc ||
        rawSrc.startsWith('data:') ||
        rawSrc.toLowerCase().includes('credits-mgeko')
      ) {
        continue;
      }

      const resolved = resolveUrl(BASE_URL, rawSrc);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        imageUrls.push(resolved);
      }
    }

    if (imageUrls.length === 0) {
      throw new SourceError(
        SOURCE_ID,
        `No chapter pages found at ${url}`,
        404
      );
    }

    const headers = this.getImageHeaders();
    return imageUrls.map((imageUrl, index) => ({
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
