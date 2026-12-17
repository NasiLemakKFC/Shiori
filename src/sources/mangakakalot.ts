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

const SOURCE_ID = 'mangakakalot';
// mangakakalots.co.uk -> mangakakalot.gg -> mangagoku.com (main reader & chapter host)
const BASE_URL = 'https://www.mangagoku.com';

interface MangaKakalotChapterDto {
  chapter_name?: string;
  chapter_slug?: string;
  chapter_num?: number | string;
  updated_at?: string;
  view?: number;
}

interface MangaKakalotChaptersResponse {
  success?: boolean;
  data?: {
    chapters?: MangaKakalotChapterDto[];
  };
}

interface JsonLdBook {
  '@type'?: string;
  name?: string;
  url?: string;
  image?: string | string[];
  author?: Array<{ name?: string }> | { name?: string } | string;
  genre?: string[] | string;
  description?: string;
  aggregateRating?: {
    ratingValue?: string | number;
  };
  ratingValue?: string | number;
}

const KK_SORTS: SourceFilterOption[] = [
  { value: 'hot-manga', label: 'Popular' },
  { value: 'latest-manga', label: 'Latest' },
  { value: 'new-manga', label: 'New' },
  { value: 'completed-manga', label: 'Completed' },
];

const KK_STATUSES: SourceFilterOption[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
];

const KK_GENRES: SourceFilterOption[] = [
  { value: 'action', label: 'Action' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'demons', label: 'Demons' },
  { value: 'drama', label: 'Drama' },
  { value: 'ecchi', label: 'Ecchi' },
  { value: 'fantasy', label: 'Fantasy' },
  { value: 'full-color', label: 'Full Color' },
  { value: 'gender-bender', label: 'Gender Bender' },
  { value: 'harem', label: 'Harem' },
  { value: 'historical', label: 'Historical' },
  { value: 'horror', label: 'Horror' },
  { value: 'isekai', label: 'Isekai' },
  { value: 'josei', label: 'Josei' },
  { value: 'magic', label: 'Magic' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'martial-arts', label: 'Martial Arts' },
  { value: 'mature', label: 'Mature' },
  { value: 'mecha', label: 'Mecha' },
  { value: 'mystery', label: 'Mystery' },
  { value: 'psychological', label: 'Psychological' },
  { value: 'romance', label: 'Romance' },
  { value: 'school-life', label: 'School Life' },
  { value: 'sci-fi', label: 'Sci-Fi' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'shoujo', label: 'Shoujo' },
  { value: 'shounen', label: 'Shounen' },
  { value: 'slice-of-life', label: 'Slice of Life' },
  { value: 'sports', label: 'Sports' },
  { value: 'supernatural', label: 'Supernatural' },
  { value: 'tragedy', label: 'Tragedy' },
  { value: 'webtoons', label: 'Webtoons' },
];

const KK_SORT_MAP: Record<string, string> = {
  popular: 'hot-manga',
  'hot-manga': 'hot-manga',
  latest: 'latest-manga',
  updated: 'latest-manga',
  'latest-manga': 'latest-manga',
  new: 'new-manga',
  'new-manga': 'new-manga',
  completed: 'completed-manga',
  'completed-manga': 'completed-manga',
};

function extractMangaSlug(mangaIdOrUrl: string): string {
  const trimmed = mangaIdOrUrl.trim().replace(/\/+$/, '');
  const match = trimmed.match(/(?:^|\/)manga\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]);
  }
  return trimmed.replace(/^\/+/, '');
}

function buildMangaUrl(mangaIdOrUrl: string): string {
  const slug = extractMangaSlug(mangaIdOrUrl);
  return `${BASE_URL}/manga/${encodeURIComponent(slug)}`;
}

function buildChapterUrl(chapterIdOrUrl: string): string {
  const trimmed = chapterIdOrUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const clean = trimmed.replace(/^\/+/, '');
  if (clean.startsWith('manga/')) {
    return `${BASE_URL}/${clean}`;
  }
  return `${BASE_URL}/manga/${clean}`;
}

function getBestImageSrc(img: HTMLElement | null): string {
  if (!img) {
    return '';
  }
  const candidates = [
    img.getAttribute('data-src'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('src'),
  ];
  for (const candidate of candidates) {
    const cleaned = (candidate ?? '').trim();
    if (!cleaned || cleaned.startsWith('data:image/')) {
      continue;
    }
    return resolveUrl(BASE_URL, cleaned);
  }
  return '';
}

function parseMangaCards(root: HTMLElement): SourceManga[] {
  const seen = new Set<string>();
  const items: SourceManga[] = [];

  const links = root.querySelectorAll('h3 a[href^="/manga/"], a[href*="/manga/"]');
  for (const link of links) {
    const href = (link.getAttribute('href') ?? '').trim();
    // Skip chapter links like /manga/<slug>/chapter-1
    const slugMatch = href.match(/^(?:https?:\/\/[^/]+)?\/manga\/([^/?#]+)\/?$/i);
    if (!slugMatch?.[1]) {
      continue;
    }

    const slug = decodeURIComponent(slugMatch[1]);
    if (!slug || seen.has(slug)) {
      continue;
    }

    const card = link.closest('div.group') ?? link.parentNode?.parentNode;
    const imgEl =
      card && 'querySelector' in card
        ? (card as HTMLElement).querySelector('img')
        : null;
    const coverUrl = getBestImageSrc(imgEl);

    const rawTitle =
      link.getAttribute('title') ||
      link.textContent ||
      imgEl?.getAttribute('alt') ||
      '';
    const title = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim();
    if (!title || !coverUrl) {
      continue;
    }

    seen.add(slug);
    items.push({
      id: slug,
      sourceId: SOURCE_ID,
      url: `${BASE_URL}/manga/${encodeURIComponent(slug)}`,
      title,
      coverUrl,
    });
  }

  return items;
}

function detectHasNextPage(root: HTMLElement, page: number, itemCount: number): boolean {
  if (itemCount === 0) {
    return false;
  }
  const nextPage = page + 1;
  const pageLinks = root.querySelectorAll('a[href*="page="]');
  for (const a of pageLinks) {
    const href = a.getAttribute('href') ?? '';
    const m = href.match(/[?&]page=(\d+)/);
    if (m?.[1] && Number.parseInt(m[1], 10) >= nextPage) {
      return true;
    }
  }
  return false;
}

async function fetchListingPage(url: string, page: number): Promise<MangaListResult> {
  const html = await sourceFetchText(SOURCE_ID, url, {
    referer: `${BASE_URL}/`,
    challengeUrl: url,
  });
  const root = parse(html);
  const items = parseMangaCards(root);
  const hasNextPage = detectHasNextPage(root, page, items.length);

  return {
    items,
    hasNextPage,
    page,
  };
}

function parseJsonLd(root: HTMLElement): {
  book?: JsonLdBook;
  rating?: number;
} {
  let book: JsonLdBook | undefined;
  let rating: number | undefined;

  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(script.textContent.trim()) as JsonLdBook;
      if (parsed['@type'] === 'Book') {
        book = parsed;
        const r = Number.parseFloat(
          String(parsed.aggregateRating?.ratingValue ?? '')
        );
        if (Number.isFinite(r) && r > 0) {
          rating = r;
        }
      } else if (parsed['@type'] === 'AggregateRating') {
        const r = Number.parseFloat(String(parsed.ratingValue ?? ''));
        if (Number.isFinite(r) && r > 0) {
          rating = r;
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return { book, rating };
}

function extractAuthorFromJsonLd(author?: JsonLdBook['author']): string | undefined {
  if (!author) {
    return undefined;
  }
  if (typeof author === 'string') {
    return author.trim() || undefined;
  }
  if (Array.isArray(author)) {
    const names = author
      .map((a) => (a?.name ?? '').trim())
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : undefined;
  }
  return author.name?.trim() || undefined;
}

export const mangaKakalotSource: MangaSource = {
  id: SOURCE_ID,
  name: 'MangaKakalot',
  baseUrl: BASE_URL,
  iconUrl: `${BASE_URL}/favicon.ico`,
  lang: 'en',
  supportsCloudflareWebView: true,
  isNsfw: false,

  async getPopular(page = 1): Promise<MangaListResult> {
    const url = `${BASE_URL}/manga-list/hot-manga?page=${Math.max(1, page)}`;
    return fetchListingPage(url, Math.max(1, page));
  },

  async getLatest(page = 1): Promise<MangaListResult> {
    const url = `${BASE_URL}/manga-list/latest-manga?page=${Math.max(1, page)}`;
    return fetchListingPage(url, Math.max(1, page));
  },

  async search(
    query: string,
    page = 1,
    filters?: SourceFilterOptions
  ): Promise<MangaListResult> {
    const safePage = Math.max(1, page);
    const trimmed = (query || filters?.query || '').trim();

    if (trimmed) {
      const url = `${BASE_URL}/search?q=${encodeURIComponent(trimmed)}&page=${safePage}`;
      return fetchListingPage(url, safePage);
    }

    const firstGenre = filters?.genres?.[0]?.trim().toLowerCase();
    if (firstGenre) {
      const url = `${BASE_URL}/genre/${encodeURIComponent(firstGenre)}?page=${safePage}`;
      return fetchListingPage(url, safePage);
    }

    if (filters?.status?.trim().toLowerCase() === 'completed') {
      const url = `${BASE_URL}/manga-list/completed-manga?page=${safePage}`;
      return fetchListingPage(url, safePage);
    }

    const sortKey = (filters?.sort ?? 'hot-manga').trim().toLowerCase();
    const listSlug = KK_SORT_MAP[sortKey] ?? 'hot-manga';
    const url = `${BASE_URL}/manga-list/${listSlug}?page=${safePage}`;
    return fetchListingPage(url, safePage);
  },

  async getFilterConfig(): Promise<SourceFilterConfig> {
    return {
      supportsQuery: true,
      supportsOrder: false,
      supportsExcludeGenres: false,
      sorts: KK_SORTS,
      statuses: KK_STATUSES,
      types: [],
      genres: KK_GENRES,
      defaultSort: 'hot-manga',
    };
  },

  async getMangaDetails(mangaIdOrUrl: string): Promise<MangaDetails> {
    const slug = extractMangaSlug(mangaIdOrUrl);
    const url = buildMangaUrl(slug);
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);
    const { book, rating } = parseJsonLd(root);

    const h1Title = decodeHtmlEntities(
      root.querySelector('h1')?.textContent ?? ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    const title = decodeHtmlEntities(book?.name ?? '') || h1Title || slug;

    const jsonLdCover = Array.isArray(book?.image)
      ? book.image[0]
      : book?.image;
    const ogCover = root
      .querySelector('meta[property="og:image"]')
      ?.getAttribute('content');
    const coverUrl = resolveUrl(BASE_URL, jsonLdCover || ogCover || '');

    const author = extractAuthorFromJsonLd(book?.author);

    const genresRaw = book?.genre
      ? Array.isArray(book.genre)
        ? book.genre
        : [book.genre]
      : [];
    const genres = [
      ...new Set(
        genresRaw
          .map((g) => decodeHtmlEntities(g).trim())
          .filter(Boolean)
      ),
    ];

    const description = book?.description
      ? stripHtml(book.description)
      : undefined;

    const statusMatch = html.match(/\\"status\\":\\"([^"]+)\\"/i);
    const status = normalizeStatus(statusMatch?.[1]);

    return {
      id: slug,
      sourceId: SOURCE_ID,
      url,
      title,
      coverUrl,
      author,
      description,
      genres,
      status,
      rating,
    };
  },

  async getChapters(mangaIdOrUrl: string): Promise<Chapter[]> {
    const slug = extractMangaSlug(mangaIdOrUrl);
    const mangaUrl = buildMangaUrl(slug);
    const apiUrl = `${BASE_URL}/api/manga/${encodeURIComponent(slug)}/chapters?limit=-1`;

    try {
      const json = await sourceFetchJson<MangaKakalotChaptersResponse>(
        SOURCE_ID,
        apiUrl,
        {
          referer: mangaUrl,
          challengeUrl: mangaUrl,
        }
      );

      const rawChapters = json?.data?.chapters ?? [];
      if (rawChapters.length > 0) {
        const seen = new Set<string>();
        const chapters: Chapter[] = [];

        for (const ch of rawChapters) {
          const chSlug = (ch.chapter_slug ?? '').trim();
          if (!chSlug || seen.has(chSlug)) {
            continue;
          }
          seen.add(chSlug);

          const rawTitle = decodeHtmlEntities(ch.chapter_name ?? chSlug).trim();
          const numFromApi =
            typeof ch.chapter_num === 'number'
              ? ch.chapter_num
              : Number.parseFloat(String(ch.chapter_num ?? ''));
          const chapterNumber = Number.isFinite(numFromApi)
            ? numFromApi
            : parseChapterNumber(rawTitle || chSlug);
          const dateText = (ch.updated_at ?? '').trim() || undefined;

          chapters.push({
            id: `${slug}/${chSlug}`,
            mangaId: slug,
            sourceId: SOURCE_ID,
            url: `${BASE_URL}/manga/${encodeURIComponent(slug)}/${encodeURIComponent(chSlug)}`,
            title: rawTitle || `Chapter ${chapterNumber}`,
            chapterNumber,
            uploadedAt: parseDateToMs(dateText),
            dateText,
          });
        }

        if (chapters.length > 0) {
          return chapters;
        }
      }
    } catch {
      // Fall back to HTML chapter links if the JSON API fails
    }

    const html = await sourceFetchText(SOURCE_ID, mangaUrl, {
      referer: `${BASE_URL}/`,
      challengeUrl: mangaUrl,
    });
    const root = parse(html);
    const seen = new Set<string>();
    const chapters: Chapter[] = [];

    for (const a of root.querySelectorAll(`a[href*="/manga/${slug}/chapter-"]`)) {
      const href = (a.getAttribute('href') ?? '').trim();
      const m = href.match(/\/manga\/[^/]+\/([^/?#]+)/i);
      if (!m?.[1]) {
        continue;
      }
      const chSlug = decodeURIComponent(m[1]);
      if (seen.has(chSlug)) {
        continue;
      }
      seen.add(chSlug);

      const chapterNumber = parseChapterNumber(chSlug);
      chapters.push({
        id: `${slug}/${chSlug}`,
        mangaId: slug,
        sourceId: SOURCE_ID,
        url: `${BASE_URL}/manga/${encodeURIComponent(slug)}/${encodeURIComponent(chSlug)}`,
        title: `Chapter ${chapterNumber}`,
        chapterNumber,
      });
    }

    return chapters;
  },

  async getPageList(chapterIdOrUrl: string): Promise<PageImage[]> {
    const url = buildChapterUrl(chapterIdOrUrl);
    const html = await sourceFetchText(SOURCE_ID, url, {
      referer: `${BASE_URL}/`,
      challengeUrl: url,
    });

    const root = parse(html);
    const headers = this.getImageHeaders();
    const seen = new Set<string>();
    const pages: PageImage[] = [];

    const imgs = root.querySelectorAll('img');
    for (const img of imgs) {
      const alt = (img.getAttribute('alt') ?? '').toLowerCase();
      const cls = (img.getAttribute('class') ?? '').toLowerCase();
      const src = getBestImageSrc(img);

      if (!src || seen.has(src)) {
        continue;
      }

      const lowerSrc = src.toLowerCase();
      if (
        lowerSrc.includes('/thumb/') ||
        lowerSrc.includes('logo') ||
        lowerSrc.includes('avatar') ||
        lowerSrc.includes('icon')
      ) {
        continue;
      }

      const isReaderImg =
        alt.includes(' page ') ||
        (cls.includes('block') && cls.includes('w-full') && cls.includes('max-w-full'));

      if (!isReaderImg) {
        continue;
      }

      seen.add(src);
      pages.push({
        index: pages.length,
        imageUrl: src,
        headers,
      });
    }

    if (pages.length === 0) {
      throw new SourceError(
        SOURCE_ID,
        `No chapter pages found at ${url}`
      );
    }

    return pages;
  },

  getImageHeaders(): Record<string, string> {
    return {
      'User-Agent': MOBILE_USER_AGENT,
      Referer: `${BASE_URL}/`,
    };
  },
};
