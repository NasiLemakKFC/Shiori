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

const SOURCE_ID = 'mangadistrict';
const BASE_URL = 'https://mangadistrict.com';

const MD_SORTS: SourceFilterOption[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'views', label: 'Most Viewed' },
  { value: 'trending', label: 'Trending' },
  { value: 'rating', label: 'Rating' },
  { value: 'alphabet', label: 'A–Z' },
  { value: 'new-manga', label: 'New' },
  { value: '', label: 'Relevance' },
];

const MD_STATUSES: SourceFilterOption[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
  { value: 'cancelled', label: 'Cancelled' },
];

const MD_FALLBACK_GENRES: SourceFilterOption[] = [
  { value: 'action', label: 'Action' },
  { value: 'adult', label: 'Adult' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'drama', label: 'Drama' },
  { value: 'ecchi', label: 'Ecchi' },
  { value: 'fantasy', label: 'Fantasy' },
  { value: 'harem', label: 'Harem' },
  { value: 'historical', label: 'Historical' },
  { value: 'horror', label: 'Horror' },
  { value: 'isekai', label: 'Isekai' },
  { value: 'josei', label: 'Josei' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'martial-arts', label: 'Martial Arts' },
  { value: 'mature', label: 'Mature' },
  { value: 'mystery', label: 'Mystery' },
  { value: 'psychological', label: 'Psychological' },
  { value: 'romance', label: 'Romance' },
  { value: 'school-life', label: 'School Life' },
  { value: 'sci-fi', label: 'Sci-Fi' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'shoujo', label: 'Shoujo' },
  { value: 'shounen', label: 'Shounen' },
  { value: 'slice-of-life', label: 'Slice of Life' },
  { value: 'smut', label: 'Smut' },
  { value: 'supernatural', label: 'Supernatural' },
  { value: 'tragedy', label: 'Tragedy' },
  { value: 'webtoons', label: 'Webtoons' },
];

const MD_SORT_MAP: Record<string, string> = {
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

const MD_STATUS_MAP: Record<string, string> = {
  ongoing: 'on-going',
  'on-going': 'on-going',
  completed: 'end',
  end: 'end',
  hiatus: 'on-hold',
  'on-hold': 'on-hold',
  cancelled: 'canceled',
  canceled: 'canceled',
  dropped: 'canceled',
  upcoming: 'upcoming',
};

let cachedGenres: SourceFilterOption[] | null = null;

function titleCaseSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

async function fetchMangaDistrictGenres(): Promise<SourceFilterOption[]> {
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
  return MD_FALLBACK_GENRES;
}

function extractSlug(mangaIdOrUrl: string): string {
  const trimmed = mangaIdOrUrl.trim().replace(/\/+$/, '');
  const match = trimmed.match(/(?:^|\/)series\/([^/?#]+)/i);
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
    img.getAttribute('data-default-src'),
    img.getAttribute('data-mature-static'),
    img.getAttribute('data-src'),
    img.getAttribute('data-lazy-src'),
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
  const cards = root.querySelectorAll('div.page-item-detail');
  const items: SourceManga[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const link =
      card.querySelector('.post-title h3 a') ??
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

    const title = decodeHtmlEntities(link?.textContent ?? slug).trim();
    const coverImg =
      card.querySelector('.item-thumb img') ?? card.querySelector('img');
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
      '.wp-pagenavi a.nextpostslink, .wp-pagenavi a.page.larger, .wp-pagenavi a.last, a.next.page-numbers'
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
  if (trimmed.startsWith('series/')) {
    return `${BASE_URL}/${trimmed}`;
  }
  // Shorthand `${seriesSlug}/${chapterSlug}`
  return `${BASE_URL}/series/${trimmed.replace(/^\/+/, '')}/`;
}

function extractChapterId(href: string, seriesSlug: string): string {
  const path = href.replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '');
  const match = path.match(/^\/series\/([^/]+)\/(.+)$/i);
  if (match?.[1] && match[2]) {
    return `${match[1]}/${match[2]}`;
  }
  return path.startsWith('/') ? path : `${seriesSlug}/${path}`;
}

export const mangaDistrictSource: MangaSource = {
  id: SOURCE_ID,
  name: 'Manga District',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,
  isNsfw: true,

  async getPopular(page = 1): Promise<MangaListResult> {
    const safePage = Math.max(1, page);
    const url =
      safePage <= 1
        ? `${BASE_URL}/series/?m_orderby=views`
        : `${BASE_URL}/series/page/${safePage}/?m_orderby=views`;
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
        ? `${BASE_URL}/series/?m_orderby=latest`
        : `${BASE_URL}/series/page/${safePage}/?m_orderby=latest`;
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
      const mappedSort = MD_SORT_MAP[filters.sort.toLowerCase().trim()];
      if (mappedSort) {
        queryParts.push(`m_orderby=${encodeURIComponent(mappedSort)}`);
      }
    }

    if (filters?.status) {
      const mappedStatus = MD_STATUS_MAP[filters.status.toLowerCase().trim()];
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
    const genres = await fetchMangaDistrictGenres();
    return {
      supportsQuery: true,
      supportsOrder: false,
      supportsExcludeGenres: false,
      sorts: MD_SORTS,
      statuses: MD_STATUSES,
      types: [],
      genres,
      defaultSort: 'latest',
    };
  },

  async getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails> {
    const slug = extractSlug(mangaIdOrUrl);
    const url = `${BASE_URL}/series/${encodeURIComponent(slug)}/`;
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);

    const title = decodeHtmlEntities(
      root.querySelector('h1.mtp-title')?.textContent ??
        root.querySelector('.post-title h1')?.textContent ??
        slug
    ).trim();

    const altRaw = decodeHtmlEntities(
      root.querySelector('.mtp-alt .mtp-clamp-body')?.textContent ?? ''
    ).trim();
    const altTitles = altRaw
      ? altRaw
          .split(/[,;\n/|]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    // Manga District custom `.mtp-*` template: primary <img> has SVG placeholder in `src`,
    // real URL is in `data-default-src` / `data-mature-static` (or inside <noscript>).
    let coverUrl = extractImageAttr(
      root.querySelector('img[data-default-src]') ??
        root.querySelector('img[data-mature-static]') ??
        root.querySelector('.mtp-cover img') ??
        root.querySelector('.summary_image img')
    );

    if (!coverUrl) {
      const noscriptImg = root.querySelector('.mtp-cover noscript img');
      coverUrl = extractImageAttr(noscriptImg);
    }

    const statusText =
      root.querySelector('.mtp-pills .mtp-status')?.textContent?.trim() ?? '';

    const genres = root
      .querySelectorAll('.mtp-genres a.mtp-chip')
      .map((el) => decodeHtmlEntities(el.textContent).trim())
      .filter(Boolean);

    const summaryEl =
      root.querySelector('#mtp-summary .mtp-clamp-body') ??
      root.querySelector('#mtp-summary');
    const description = summaryEl
      ? stripHtml(summaryEl.innerHTML || summaryEl.textContent)
      : undefined;

    let author: string | undefined;
    let artist: string | undefined;

    for (const credit of root.querySelectorAll('dl.mtp-credits .mtp-credit')) {
      const label = credit.querySelector('dt')?.textContent?.trim().toLowerCase() ?? '';
      const links = credit
        .querySelectorAll('dd a')
        .map((a) => decodeHtmlEntities(a.textContent).trim())
        .filter(Boolean);
      const value =
        links.length > 0
          ? links.join(', ')
          : decodeHtmlEntities(credit.querySelector('dd')?.textContent ?? '').trim();

      if (!value) {
        continue;
      }
      if (label.includes('author')) {
        author = value;
      } else if (label.includes('artist')) {
        artist = value;
      }
    }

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
    const seriesUrl = `${BASE_URL}/series/${encodeURIComponent(slug)}/`;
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
          row.querySelector('.chapter-release-date .timediff i')?.textContent ??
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
      imgs = root.querySelectorAll('div.reading-content img.wp-manga-chapter-img');
    }
    if (imgs.length === 0) {
      imgs = root.querySelectorAll('div.reading-content img');
    }

    const seen = new Set<string>();
    const imageUrls: string[] = [];

    for (const img of imgs) {
      const imgId = (img.getAttribute('id') ?? '').trim();
      if (imgId === 'image-99999') {
        continue;
      }

      const candidate = (
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        img.getAttribute('src') ||
        ''
      ).trim();

      if (
        !candidate ||
        candidate.toLowerCase().startsWith('data:') ||
        candidate.includes('/assets/publication/media/image/')
      ) {
        continue;
      }

      const resolved = resolveUrl(BASE_URL, candidate);
      // Deduplicate URLs to handle Manga District's <img data-src> + <noscript><img src> pair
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
