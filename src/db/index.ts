export { closeDb, getDb, runInTransaction } from './client';
export type { SQLiteTransactionExecutor } from './client';

export {
  CREATE_INDEX_STATEMENTS,
  CREATE_TABLE_STATEMENTS,
  DATABASE_NAME,
  FULL_SCHEMA_SQL,
  initializeSchema,
  PRAGMA_STATEMENTS,
  SCHEMA_VERSION,
  TABLES,
} from './schema';
export type { SQLiteExecutor } from './schema';

export {
  extractChapterId,
  extractSourceMangaId,
  KEY_SEPARATOR,
  makeChapterKey,
  makeHistoryKey,
  makeMangaKey,
} from './keys';

export {
  getLibraryManga,
  getManga,
  getMangaByKey,
  recalculateMangaChapterCounts,
  resetMangaReadingProgress,
  setInLibrary,
  setMangaNotes,
  setMangaPrivate,
  setMangaReadingMode,
  upsertManga,
} from './mangaRepo';
export type { UpsertMangaInput } from './mangaRepo';

export { migrateMangaInDb } from './migrationRepo';
export type {
  MigrateMangaOptions,
  MigrateMangaResult,
} from './migrationRepo';

export {
  createCategory,
  deleteCategory,
  getCategories,
  getMangaCategoryIds,
  renameCategory,
  reorderCategories,
  setMangaCategories,
} from './categoryRepo';

export {
  getChapters,
  getRecentUpdates,
  getResumeChapter,
  markChapterProgress,
  markChapterRead,
  markChaptersRead,
  markPreviousChaptersRead,
  setChapterBookmarked,
  upsertChapters,
} from './chapterRepo';
export type { ChapterUpdateItem } from './chapterRepo';

export {
  clearHistory,
  deduplicateHistory,
  deleteHistoryEntry,
  getHistory,
  recordHistory,
} from './historyRepo';
export type { RecordHistoryInput } from './historyRepo';

export {
  clearCookies,
  getAllCookies,
  getCookieHeader,
  getCookies,
  saveCookies,
} from './cookieRepo';

export { deleteSetting, getSetting, setSetting } from './settingsRepo';

export {
  deleteTrack,
  getPendingSyncTracks,
  getTrack,
  getTracksForManga,
  updateTrackFields,
  upsertTrack,
} from './trackerRepo';

export {
  clearDownloadsByPrivacy,
  deleteDownloadRecord,
  deleteDownloadsForManga,
  getAllDownloads,
  getCompletedDownloadCountsByManga,
  getDownloadById,
  getDownloadedChapter,
  getDownloadedChaptersForManga,
  resetInterruptedDownloads,
  syncDownloadPrivacyForManga,
  updateDownloadProgress,
  upsertDownloadRecord,
} from './downloadRepo';
export type {
  UpdateDownloadProgressInput,
  UpsertDownloadRecordInput,
} from './downloadRepo';
