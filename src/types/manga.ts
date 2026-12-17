import type { MangaSource } from '../sources/types';

export type { MangaSource };

export type MangaStatus =
  | 'ongoing'
  | 'completed'
  | 'hiatus'
  | 'cancelled'
  | 'unknown';

export type ReadingMode = 'webtoon' | 'manga_rtl';

export interface SourceManga {
  /** Source-local identifier or canonical path/slug */
  id: string;
  /** Registered source plugin ID (e.g. 'mangadex', 'asurascans') */
  sourceId: string;
  /** Full canonical web URL for the manga */
  url: string;
  title: string;
  coverUrl: string;
  author?: string;
  status?: MangaStatus;
}

export interface MangaDetails extends SourceManga {
  altTitles?: string[];
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  isNsfw?: boolean;
  rating?: number;
  year?: number;
}

export interface MangaListResult {
  items: SourceManga[];
  hasNextPage: boolean;
  page: number;
}

export interface SourceFilterOption {
  value: string;
  label: string;
}

export interface SourceFilterConfig {
  supportsQuery: boolean;
  supportsOrder?: boolean;
  supportsExcludeGenres?: boolean;
  sorts: SourceFilterOption[];
  statuses: SourceFilterOption[];
  types: SourceFilterOption[];
  genres: SourceFilterOption[];
  defaultSort?: string;
}

export interface SourceFilterOptions {
  query?: string;
  page?: number;
  /** Sort key matching SourceFilterConfig.sorts[].value (or generic 'popular' | 'latest' | 'rating' | 'updated' | 'title' | 'new') */
  sort?: string;
  order?: 'asc' | 'desc';
  /** Status value matching SourceFilterConfig.statuses[].value (e.g. 'ongoing' | 'completed' | 'hiatus' | 'dropped' | 'cancelled') */
  status?: string;
  /** Series type matching SourceFilterConfig.types[].value (e.g. 'manhwa' | 'manga' | 'manhua' | 'webtoon' | 'novel') */
  type?: string;
  /** Selected genre values matching SourceFilterConfig.genres[].value */
  genres?: string[];
  /** Excluded genre values matching SourceFilterConfig.genres[].value (for sources that support excluding genres, e.g. Mgeko) */
  excludeGenres?: string[];
}

export interface Chapter {
  /** Stable unique chapter identifier (scoped to source or globally unique) */
  id: string;
  /** Parent manga identifier matching LibraryManga.id or SourceManga.id */
  mangaId: string;
  sourceId: string;
  url: string;
  title: string;
  chapterNumber: number;
  volumeNumber?: number;
  scanlator?: string;
  /** Unix timestamp in milliseconds */
  uploadedAt?: number;
  /** Human-readable relative or formatted upload date from source */
  dateText?: string;
  isRead?: boolean;
  isBookmarked?: boolean;
  isLocked?: boolean;
  lastPageRead?: number;
  totalPages?: number;
}

export interface PageImage {
  index: number;
  imageUrl: string;
  headers?: Record<string, string>;
  width?: number;
  height?: number;
}

export interface LibraryManga {
  /** Primary key in SQLite (e.g. `${sourceId}::${sourceMangaId}`) */
  id: string;
  sourceId: string;
  sourceMangaId: string;
  url: string;
  title: string;
  coverUrl: string;
  author?: string;
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  inLibrary: boolean;
  /** Strict isolation flag: true hides manga from all normal Library/Search/Updates views */
  isPrivate: boolean;
  /** Per-series reading mode override; falls back to ReaderSettings.defaultReadingMode */
  readingMode?: ReadingMode;
  /** Optional user-authored notes attached to this manga */
  notes?: string;
  categoryIds: string[];
  unreadCount: number;
  totalChapters: number;
  lastReadChapterId?: string;
  lastReadChapterNumber?: number;
  /** Unix timestamp in milliseconds */
  lastReadAt?: number;
  /** Unix timestamp in milliseconds */
  dateAdded: number;
  /** Unix timestamp in milliseconds */
  lastUpdatedAt?: number;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  /** Private categories are only visible inside the unlocked Private Vault */
  isPrivate: boolean;
  /** Unix timestamp in milliseconds */
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  mangaId: string;
  sourceId: string;
  mangaTitle: string;
  mangaCoverUrl: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  pageIndex: number;
  totalPages: number;
  /** Unix timestamp in milliseconds */
  readAt: number;
  /** Strict isolation flag: true hides history entry from normal History tab */
  isPrivate: boolean;
}

export type ReaderBackgroundColor = 'black' | 'dark_gray' | 'sepia';

export interface ReaderSettings {
  defaultReadingMode: ReadingMode;
  backgroundColor: ReaderBackgroundColor;
  showPageNumber: boolean;
  keepScreenOn: boolean;
  tapZonesEnabled: boolean;
  webtoonSidePadding: number;
  webtoonGap: number;
  cropBorders: boolean;
  preloadAhead: number;
  incognitoMode: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  defaultReadingMode: 'webtoon',
  backgroundColor: 'black',
  showPageNumber: true,
  keepScreenOn: true,
  tapZonesEnabled: true,
  webtoonSidePadding: 0,
  webtoonGap: 0,
  cropBorders: false,
  preloadAhead: 3,
  incognitoMode: false,
};

export interface VaultState {
  /** Whether a vault PIN has been created in SecureStore */
  isConfigured: boolean;
  /** In-memory unlocked session state; resets on lock or app background */
  isUnlocked: boolean;
  /** User preference to allow Face ID / Touch ID unlock */
  biometricsEnabled: boolean;
  /** Hardware availability detected via expo-local-authentication */
  biometricsAvailable: boolean;
  /** Seconds before auto-locking after backgrounding (0 = immediate) */
  autoLockTimeoutSeconds: number;
  /** Hide private titles from app switcher / recents overlay */
  hidePrivateInRecents: boolean;
  /** Unix timestamp in milliseconds of last unlock */
  lastUnlockedAt: number | null;
}

export interface SourceCookieEntry {
  sourceId: string;
  cookie: string;
  userAgent?: string;
  /** Unix timestamp in milliseconds */
  updatedAt: number;
  /** Optional expiration timestamp in milliseconds */
  expiresAt?: number;
}

export type SourceCookieMap = Record<string, SourceCookieEntry>;
