/**
 * Offline chapter download types for Shiori.
 *
 * Privacy invariant:
 * - Every download record carries `isPrivate: boolean` synced with `manga.is_private`.
 * - Normal Downloads UI queries strictly `isPrivate === false`.
 * - Private Vault Downloads UI queries strictly `isPrivate === true` and is only
 *   accessible while the Vault is unlocked.
 */

export type DownloadStatus = 'queued' | 'downloading' | 'completed' | 'failed';

export interface DownloadedChapterRecord {
  /** Deterministic primary key: `${mangaKey}::${rawChapterId}` (same shape as `makeChapterKey`). */
  id: string;
  /** Canonical SQLite manga key: `${sourceId}::${sourceMangaId}`. */
  mangaKey: string;
  sourceId: string;
  sourceMangaId: string;
  /** Source-local chapter ID (without `${mangaKey}::` prefix). */
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  mangaTitle: string;
  mangaCoverUrl: string;
  isPrivate: boolean;
  status: DownloadStatus;
  pageCount: number;
  downloadedPages: number;
  totalBytes: number;
  /** Local filesystem directory URI containing this chapter's downloaded pages. */
  localDir: string;
  /** Ordered list of local `file://` URIs (or filenames resolved against `localDir`) for each page. */
  pageFiles: string[];
  errorMessage?: string | null;
  /** Unix ms timestamp when queued/completed. */
  downloadedAt: number;
  /** Unix ms timestamp of last status/progress update. */
  updatedAt: number;
}

export interface DownloadedMangaGroup {
  mangaKey: string;
  sourceId: string;
  sourceMangaId: string;
  mangaTitle: string;
  mangaCoverUrl: string;
  isPrivate: boolean;
  chapterCount: number;
  totalBytes: number;
  latestDownloadedAt: number;
  chapters: DownloadedChapterRecord[];
}

export interface DownloadStorageSummary {
  /** Total storage in bytes used by completed downloaded chapters in this scope. */
  completedBytes: number;
  /** Partial storage in bytes used by queued, active, or failed downloads in this scope. */
  pendingBytes: number;
  /** Combined total storage in bytes (`completedBytes + pendingBytes`). */
  totalBytes: number;
  /** Number of completed downloaded chapters in this scope. */
  completedChapterCount: number;
  /** Number of distinct manga series with at least one completed download. */
  seriesCount: number;
  /** Average size in bytes per completed chapter (`0` when no completed chapters). */
  averageBytesPerChapter: number;
}

export interface EnqueueDownloadInput {
  sourceId: string;
  /** Source-local manga ID or canonical SQLite key (`${sourceId}::${sourceMangaId}`). */
  mangaId: string;
  /** Optional explicit source-local manga ID if `mangaId` is already canonical. */
  sourceMangaId?: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  mangaTitle: string;
  mangaCoverUrl?: string;
  /**
   * Optional explicit privacy flag. If `manga.is_private = 1` in SQLite,
   * the download record is forced to `isPrivate = true` regardless.
   */
  isPrivate?: boolean;
}
