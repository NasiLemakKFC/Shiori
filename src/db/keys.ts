/**
 * Key normalization helpers for SQLite primary keys.
 *
 * Ensures callers can pass either a raw source-local ID (e.g. "solo-leveling")
 * or an already-composed SQLite key (e.g. "asurascans::solo-leveling") without
 * ever causing double-prefixing or foreign key mismatches.
 */

export const KEY_SEPARATOR = '::';

/**
 * Builds the canonical SQLite `manga.id` primary key: `${sourceId}::${sourceMangaId}`.
 */
export function makeMangaKey(sourceId: string, sourceMangaId: string): string {
  const prefix = `${sourceId}${KEY_SEPARATOR}`;
  if (sourceMangaId.startsWith(prefix)) {
    return sourceMangaId;
  }
  return `${prefix}${sourceMangaId}`;
}

/**
 * Extracts the source-local manga identifier from a canonical SQLite `manga.id`.
 */
export function extractSourceMangaId(sourceId: string, mangaId: string): string {
  const prefix = `${sourceId}${KEY_SEPARATOR}`;
  if (mangaId.startsWith(prefix)) {
    return mangaId.slice(prefix.length);
  }
  return mangaId;
}

/**
 * Builds a collision-free SQLite `chapters.id` key scoped to a manga.
 */
export function makeChapterKey(
  sourceId: string,
  mangaId: string,
  chapterId: string,
): string {
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const prefix = `${mangaKey}${KEY_SEPARATOR}`;
  if (chapterId.startsWith(prefix)) {
    return chapterId;
  }
  return `${prefix}${chapterId}`;
}

/**
 * Restores the source-local chapter identifier from a scoped SQLite `chapters.id`.
 */
export function extractChapterId(mangaKey: string, storedChapterId: string): string {
  const prefix = `${mangaKey}${KEY_SEPARATOR}`;
  if (storedChapterId.startsWith(prefix)) {
    return storedChapterId.slice(prefix.length);
  }
  return storedChapterId;
}

/**
 * Builds a deterministic `reading_history.id` for a manga + chapter pair so
 * page turns update the same entry instead of creating duplicate rows.
 */
export function makeHistoryKey(
  sourceId: string,
  mangaId: string,
  chapterId: string,
): string {
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rawChapterId = extractChapterId(mangaKey, chapterId);
  return `${mangaKey}${KEY_SEPARATOR}${rawChapterId}`;
}
