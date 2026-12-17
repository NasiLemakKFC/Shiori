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
  sourceFetchText,
  stripHtml,
} from './http';
import { SourceError, type MangaSource } from './types';

const SOURCE_ID = 'mangaforfree';
const BASE_URL = 'https://mangaforfree.net';

const MFF_SORTS: SourceFilterOption[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'views', label: 'Most Viewed' },
  { value: 'trending', label: 'Trending' },
  { value: 'rating', label: 'Rating' },
  { value: 'alphabet', label: 'A–Z' },
  { value: 'new-manga', label: 'New' },
  { value: '', label: 'Relevance' },
];

const MFF_STATUSES: SourceFilterOption[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
  { value: 'cancelled', label: 'Cancelled' },
];

const MFF_FALLBACK_GENRES: SourceFilterOption[] = [
  { value: 'action', label: 'Action' },
  { value: 'adult', label: 'Adult' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'completed', label: 'Completed' },
  { value: 'drama', label: 'Drama' },
  { value: 'ecchi', label: 'Ecchi' },
  { value: 'fantasy', label: 'Fantasy' },
  { value: 'harem', label: 'Harem' },
  { value: 'historical', label: 'Historical' },
  { value: 'horror', label: 'Horror' },
  { value: 'josei', label: 'Josei' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'mature', label: 'Mature' },
  { value: 'mystery', label: 'Mystery' },
  { value: 'psychological', label: 'Psychological' },
  { value: 'romance', label: 'Romance' },
  { value: 'school-life', label: 'School Life' },
  { value: 'sci-fi', label: 'Sci-fi' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'shounen', label: 'Shounen' },
  { value: 'slice-of-life', label: 'Slice of Life' },
  { value: 'smut', label: 'Smut' },
  { value: 'sports', label: 'Sports' },
  { value: 'supernatural', label: 'Supernatural' },
  { value: 'tragedy', label: 'Tragedy' },
  { value: 'webtoon', label: 'Webtoon' },
  { value: 'yaoi', label: 'Yaoi' },
  { value: 'yuri', label: 'Yuri' },
];

const MFF_SORT_MAP: Record<string, string> = {
  latest: 'latest',
  updated: 'latest',
  popular: 'views',
  views: 'views',
  trending: 'trending',
  rating: 'rating',
  title: 'alphabet',
  alphabet: 'alphabet',
  new: 'new-manga',
  'new-manga': 'new-manga',
};

const MFF_STATUS_MAP: Record<string, string> = {
  ongoing: 'on-going',
  'on-going': 'on-going',
  completed: 'end',
  end: 'end',
  hiatus: 'on-hold',
  'on-hold': 'on-hold',
  cancelled: 'canceled',
  canceled: 'canceled',
  dropped: 'canceled',
};

let cachedGenres: SourceFilterOption[] | null = null;

function titleCaseSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function isPlaceholderMeta(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === 'updating' ||
    normalized === 'n/a' ||
    normalized === 'unknown' ||
    normalized === '-'
  );
}

async function fetchMangaForFreeGenres(): Promise<SourceFilterOption[]> {
  if (cachedGenres) {
    return cachedGenres;
  }
  try {
    const searchUrl = `${BASE_URL}/?s=&post_type=wp-manga`;
    const html = await sourceFetchText(SOURCE_ID, searchUrl, {
      referer: `${BASE_URL}/`,
      challengeUrl: searchUrl,
    });
    const root = parse(html);
    const labelByFor = new Map<string, string>();
    for (const labelEl of root.querySelectorAll('label[for]')) {
      const forAttr = labelEl.getAttribute('for')?.trim();
      const text = decodeHtmlEntities(labelEl.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      if (forAttr && text) {
        labelByFor.set(forAttr, text);
      }
    }

    const inputs = root.querySelectorAll('input[name="genre[]"]');
    const seen = new Set<string>();
    const options: SourceFilterOption[] = [];
    for (const input of inputs) {
      const value = (input.getAttribute('value') ?? '').trim().toLowerCase();
      if (!value || seen.has(value)) {
        continue;
      }
      seen.add(value);
      const id = input.getAttribute('id')?.trim();
      const label =
        (id ? labelByFor.get(id) : undefined) ||
        decodeHtmlEntities(input.parentNode?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim() ||
        titleCaseSlug(value);
      options.push({ value, label });
    }
    if (options.length > 0) {
      cachedGenres = options;
      return options;
    }
  } catch {
    // Fall back to curated genres when offline or challenged.
  }
  return MFF_FALLBACK_GENRES;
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

function isUsableUrl(raw?: string | null): boolean {
  const val = (raw ?? '').trim();
  return val.length > 0 && !val.toLowerCase().startsWith('data:');
}

function extractImageAttr(img: HTMLElement | null): string {
  if (!img) {
    return '';
  }
  const candidates = [
    img.getAttribute('data-src'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-cfsrc'),
    img.getAttribute('src'),
  ];
  for (const candidate of candidates) {
    if (isUsableUrl(candidate)) {
      return resolveUrl(BASE_URL, candidate);
    }
  }
  return '';
}

function parseListPage(html: string, page: number): MangaListResult {
  const root = parse(html);
  const archiveCards = root.querySelectorAll('div.page-item-detail');
  const cards =
    archiveCards.length > 0
      ? archiveCards
      : root.querySelectorAll('div.c-tabs-item__content');

  const items: SourceManga[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const link =
      card.querySelector('.post-title h3 a') ??
      card.querySelector('.post-title h4 a') ??
      card.querySelector('.post-title a');
    const href = link?.getAttribute('href')?.trim();
    if (!href) {
      continue;
    }

    const slug = extractSlug(href);
    if (!slug || seen.has(slug)) {
      continue;
    }
    seen.add(slug);

    const title = decodeHtmlEntities(link?.textContent ?? slug)
      .replace(/\s+/g, ' ')
      .trim();
    const coverImg =
      card.querySelector('.item-thumb img') ??
      card.querySelector('.tab-thumb img') ??
      card.querySelector('img');
    const coverUrl = extractImageAttr(coverImg);

    items.push({
      id: slug,
      sourceId: SOURCE_ID,
      url: resolveUrl(BASE_URL, href),
      title,
      coverUrl,
    });
  }

  const hasNextPage = Boolean(
    root.querySelector(
      '.wp-pagenavi a.nextpostslink, .wp-pagenavi a.page.larger, .wp-pagenavi a.last, a.next.page-numbers, nav.navigation .nav-previous a'
    )
  );

  return {
    items,
    hasNextPage,
    page,
  };
}

function resolveChapterUrl(chapterIdOrUrl: string): string {
  const trimmed = chapterIdOrUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${BASE_URL}${trimmed}`;
  }
  if (trimmed.startsWith('manga/')) {
    return `${BASE_URL}/${trimmed}`;
  }
  // Shorthand `${mangaSlug}/${chapterSlug}`
  return `${BASE_URL}/manga/${trimmed.replace(/^\/+/, '')}/`;
}

function extractChapterId(href: string, mangaSlug: string): string {
  const path = href.replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '');
  const match = path.match(/^\/manga\/([^/]+)\/(.+)$/i);
  if (match?.[1] && match[2]) {
    return `${match[1]}/${match[2]}`;
  }
  return path.startsWith('/') ? path : `${mangaSlug}/${path}`;
}

function parseChaptersFromHtml(html: string, slug: string): Chapter[] {
  const root = parse(html);
  const rows = root.querySelectorAll('li.wp-manga-chapter');
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const link = row.querySelector('a');
    const href = link?.getAttribute('href')?.trim();
    if (!href) {
      continue;
    }

    const fullUrl = resolveUrl(BASE_URL, href);
    const chapterId = extractChapterId(fullUrl, slug);
    if (seen.has(chapterId)) {
      continue;
    }
    seen.add(chapterId);

    const title = decodeHtmlEntities(link?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();

    const dateText =
      decodeHtmlEntities(
        row.querySelector('.chapter-release-date i')?.textContent ??
          row.querySelector('.chapter-release-date')?.textContent ??
          ''
      )
        .replace(/\s+/g, ' ')
        .trim() || undefined;

    chapters.push({
      id: chapterId,
      mangaId: slug,
      sourceId: SOURCE_ID,
      url: fullUrl,
      title: title || chapterId,
      chapterNumber: parseChapterNumber(title || chapterId),
      uploadedAt: parseDateToMs(dateText),
      dateText,
    });
  }

  return chapters;
}

export const mangaForFreeSource: MangaSource = {
  id: SOURCE_ID,
  name: 'MangaForFree',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,
  isNsfw: true,

  async getPopular(page = 1): Promise<MangaListResult> {
    const safePage = Math.max(1, page);
    const url =
      safePage <= 1
        ? `${BASE_URL}/manga/?m_orderby=views`
        : `${BASE_URL}/manga/page/${safePage}/?m_orderby=views`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });
    return parseListPage(html, safePage);
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    const safePage = Math.max(1, page);
    const url =
      safePage <= 1
        ? `${BASE_URL}/manga/?m_orderby=latest`
        : `${BASE_URL}/manga/page/${safePage}/?m_orderby=latest`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });
    return parseListPage(html, safePage);
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const safePage = Math.max(1, page);
    const queryParts: string[] = [
      `s=${encodeURIComponent(query.trim())}`,
      'post_type=wp-manga',
    ];

    if (filters?.sort) {
      const mappedSort = MFF_SORT_MAP[filters.sort.toLowerCase().trim()];
      if (mappedSort) {
        queryParts.push(`m_orderby=${encodeURIComponent(mappedSort)}`);
      }
    }

    if (filters?.status) {
      const mappedStatus = MFF_STATUS_MAP[filters.status.toLowerCase().trim()];
      if (mappedStatus) {
        queryParts.push(`status[]=${encodeURIComponent(mappedStatus)}`);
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
      for (const slug of slugs) {
        queryParts.push(`genre[]=${encodeURIComponent(slug)}`);
      }
      if (slugs.length > 1) {
        queryParts.push('op=1');
      }
    }

    const pathPrefix = safePage <= 1 ? '' : `/page/${safePage}`;
    const url = `${BASE_URL}${pathPrefix}/?${queryParts.join('&')}`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });
    return parseListPage(html, safePage);
  },

  async getFilterConfig(): Promise<SourceFilterConfig> {
    const genres = await fetchMangaForFreeGenres();
    return {
      supportsQuery: true,
      supportsOrder: false,
      supportsExcludeGenres: false,
      sorts: MFF_SORTS,
      statuses: MFF_STATUSES,
      types: [],
      genres,
      defaultSort: 'latest',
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

    const titleEl = root.querySelector('.post-title h1');
    if (titleEl) {
      for (const badge of titleEl.querySelectorAll('.manga-title-badges')) {
        badge.remove();
      }
    }
    const title = decodeHtmlEntities(titleEl?.textContent ?? slug)
      .replace(/\s+/g, ' ')
      .trim();

    const coverUrl = extractImageAttr(
      root.querySelector('.summary_image img') ??
        root.querySelector('.tab-summary img')
    );

    let altTitles: string[] | undefined;
    let author: string | undefined;
    let artist: string | undefined;
    let statusText = '';

    for (const item of root.querySelectorAll('.post-content_item')) {
      const heading = (
        item.querySelector('.summary-heading')?.textContent ?? ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      const contentEl = item.querySelector('.summary-content');
      if (!heading || !contentEl) {
        continue;
      }

      if (heading.includes('alternative')) {
        const rawAlt = decodeHtmlEntities(contentEl.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!isPlaceholderMeta(rawAlt)) {
          const parsed = rawAlt
            .split(/[,;\n/|]+/)
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && !isPlaceholderMeta(s));
          if (parsed.length > 0) {
            altTitles = parsed;
          }
        }
      } else if (heading.includes('author')) {
        const links = contentEl
          .querySelectorAll('a')
          .map((a) => decodeHtmlEntities(a.textContent).trim())
          .filter((s) => !isPlaceholderMeta(s));
        const val =
          links.length > 0
            ? links.join(', ')
            : decodeHtmlEntities(contentEl.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        if (!isPlaceholderMeta(val)) {
          author = val;
        }
      } else if (heading.includes('artist')) {
        const links = contentEl
          .querySelectorAll('a')
          .map((a) => decodeHtmlEntities(a.textContent).trim())
          .filter((s) => !isPlaceholderMeta(s));
        const val =
          links.length > 0
            ? links.join(', ')
            : decodeHtmlEntities(contentEl.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        if (!isPlaceholderMeta(val)) {
          artist = val;
        }
      } else if (heading.includes('status')) {
        const val = decodeHtmlEntities(contentEl.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!isPlaceholderMeta(val)) {
          statusText = val;
        }
      }
    }

    const genres = root
      .querySelectorAll('.genres-content a')
      .map((el) => decodeHtmlEntities(el.textContent).trim())
      .filter(Boolean);

    const summaryEl =
      root.querySelector('.description-summary .summary__content') ??
      root.querySelector('.summary__content');
    const description = summaryEl
      ? stripHtml(summaryEl.innerHTML || summaryEl.textContent)
      : undefined;

    return {
      id: slug,
      sourceId: SOURCE_ID,
      url,
      title,
      altTitles,
      coverUrl,
      author,
      artist,
      description: description || undefined,
      genres,
      status: normalizeStatus(statusText),
      isNsfw: true,
    };
  },

  async getChapters(mangaIdOrUrl: string): Promise<Chapter[]> {
    const slug = extractSlug(mangaIdOrUrl);
    const seriesUrl = `${BASE_URL}/manga/${encodeURIComponent(slug)}/`;
    const ajaxUrl = `${seriesUrl}ajax/chapters/`;

    const html = await sourceFetchText(SOURCE_ID, ajaxUrl, {
      method: 'POST',
      referer: seriesUrl,
      origin: BASE_URL,
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
      challengeUrl: seriesUrl,
    });

    const chapters = parseChaptersFromHtml(html, slug);
    if (chapters.length > 0) {
      return chapters;
    }

    // Fallback to inline chapter list on the manga details page if AJAX is empty
    const pageHtml = await sourceFetchText(SOURCE_ID, seriesUrl, {
      referer: `${BASE_URL}/`,
      challengeUrl: seriesUrl,
    });
    return parseChaptersFromHtml(pageHtml, slug);
  },

  async getPageList(chapterIdOrUrl: string): Promise<PageImage[]> {
    const url = resolveChapterUrl(chapterIdOrUrl);
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);
    let imgs = root.querySelectorAll(
      'div.reading-content .page-break img.wp-manga-chapter-img'
    );
    if (imgs.length === 0) {
      imgs = root.querySelectorAll(
        'div.reading-content img.wp-manga-chapter-img'
      );
    }
    if (imgs.length === 0) {
      imgs = root.querySelectorAll('div.reading-content img');
    }

    const seen = new Set<string>();
    const imageUrls: string[] = [];

    for (const img of imgs) {
      const candidate = (
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        img.getAttribute('data-cfsrc') ||
        img.getAttribute('src') ||
        ''
      ).trim();

      if (!candidate || candidate.toLowerCase().startsWith('data:')) {
        continue;
      }

      const resolved = resolveUrl(BASE_URL, candidate);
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
