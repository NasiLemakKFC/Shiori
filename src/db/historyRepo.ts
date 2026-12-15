import type * as SQLite from 'expo-sqlite';
import type { HistoryEntry } from '../types/manga';
import { getDb, runInTransaction } from './client';
import {
  extractChapterId,
  extractSourceMangaId,
  makeMangaKey,
} from './keys';

let deduplicateHistoryPromise: Promise<void> | null = null;

interface HistoryRow {
  id: string;
  manga_id: string;
  source_id: string;
  manga_title: string;
  manga_cover_url: string;
  chapter_id: string;
  chapter_title: string;
  chapter_number: number;
  page_index: number;
  total_pages: number;
  read_at: number;
  is_private: number;
}

export interface RecordHistoryInput {
  id?: string;
  /** Source-local manga ID or canonical SQLite key (`${sourceId}::${sourceMangaId}`). */
  mangaId: string;
  sourceId: string;
  mangaTitle: string;
  mangaCoverUrl: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  pageIndex: number;
  totalPages: number;
  /** Unix timestamp in milliseconds; defaults to `Date.now()`. */
  readAt?: number;
  /**
   * Optional explicit privacy flag. If not explicitly `true`, the repository
   * derives `isPrivate` from the parent `manga.is_private` column so reading a
   * private manga NEVER leaks into normal history.
   */
  isPrivate?: boolean;
}

function mapHistoryRow(row: HistoryRow): HistoryEntry {
  return {
    id: row.id,
    mangaId: row.manga_id,
    sourceId: row.source_id,
    mangaTitle: row.manga_title,
    mangaCoverUrl: row.manga_cover_url,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    chapterNumber: row.chapter_number,
    pageIndex: row.page_index,
    totalPages: row.total_pages,
    readAt: row.read_at,
    isPrivate: row.is_private === 1,
  };
}

/**
 * Records or updates a reading history entry inside an atomic transaction.
 *
 * DEDUPLICATION INVARIANT:
 * Strictly maintains at most ONE `reading_history` row per `manga_id` (`mangaKey`).
 * Any previous rows for the same manga (including legacy chapter-keyed rows) are
 * deleted inside the same transaction before upserting the latest chapter row.
 *
 * PRIVACY INVARIANT:
 * Always inspects `manga.is_private` unless `entry.isPrivate === true`. If the
 * manga is marked private in SQLite, the recorded history row is guaranteed to
 * be stored with `is_private = 1` and will never leak into normal history.
 */
export async function recordHistory(
  entry: RecordHistoryInput,
): Promise<HistoryEntry> {
  const db = await getDb();
  const mangaKey = makeMangaKey(entry.sourceId, entry.mangaId);
  const sourceMangaId = extractSourceMangaId(entry.sourceId, entry.mangaId);
  const rawChapterId = extractChapterId(mangaKey, entry.chapterId);
  // Key strictly by mangaKey (1 entry per manga) unless caller explicitly provides an ID
  const historyId = entry.id ?? mangaKey;
  const readAt = entry.readAt ?? Date.now();

  return runInTransaction(db, async (txn) => {
    const mangaRow = await txn.getFirstAsync<{ id: string; is_private: number }>(
      'SELECT id, is_private FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );

    const effectiveIsPrivate =
      entry.isPrivate === true || mangaRow?.is_private === 1;
    const privateFlag = effectiveIsPrivate ? 1 : 0;

    if (!mangaRow) {
      // Ensure parent manga row exists so FOREIGN KEY (manga_id) always succeeds
      await txn.runAsync(
        `INSERT OR IGNORE INTO manga (
          id, source_id, source_manga_id, url, title, cover_url,
          in_library, is_private, date_added, last_updated_at
        ) VALUES (?, ?, ?, '', ?, ?, 0, ?, ?, ?)`,
        [
          mangaKey,
          entry.sourceId,
          sourceMangaId,
          entry.mangaTitle,
          entry.mangaCoverUrl ?? '',
          privateFlag,
          readAt,
          readAt,
        ],
      );
    }

    // Remove any previous reading_history rows for this manga (strictly 1 entry per manga)
    await txn.runAsync(
      'DELETE FROM reading_history WHERE manga_id = ? AND id != ?',
      [mangaKey, historyId],
    );

    await txn.runAsync(
      `INSERT INTO reading_history (
        id, manga_id, source_id, manga_title, manga_cover_url,
        chapter_id, chapter_title, chapter_number,
        page_index, total_pages, read_at, is_private
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        manga_title = excluded.manga_title,
        manga_cover_url = excluded.manga_cover_url,
        chapter_id = excluded.chapter_id,
        chapter_title = excluded.chapter_title,
        chapter_number = excluded.chapter_number,
        page_index = excluded.page_index,
        total_pages = excluded.total_pages,
        read_at = excluded.read_at,
        is_private = excluded.is_private`,
      [
        historyId,
        mangaKey,
        entry.sourceId,
        entry.mangaTitle,
        entry.mangaCoverUrl ?? '',
        rawChapterId,
        entry.chapterTitle,
        entry.chapterNumber,
        Math.max(0, entry.pageIndex),
        Math.max(0, entry.totalPages),
        readAt,
        privateFlag,
      ],
    );

    await txn.runAsync(
      `UPDATE manga
       SET last_read_chapter_id = ?,
           last_read_chapter_number = ?,
           last_read_at = ?
       WHERE id = ?`,
      [rawChapterId, entry.chapterNumber, readAt, mangaKey],
    );

    return {
      id: historyId,
      mangaId: mangaKey,
      sourceId: entry.sourceId,
      mangaTitle: entry.mangaTitle,
      mangaCoverUrl: entry.mangaCoverUrl ?? '',
      chapterId: rawChapterId,
      chapterTitle: entry.chapterTitle,
      chapterNumber: entry.chapterNumber,
      pageIndex: Math.max(0, entry.pageIndex),
      totalPages: Math.max(0, entry.totalPages),
      readAt,
      isPrivate: effectiveIsPrivate,
    };
  });
}

/**
 * Idempotently removes duplicate `reading_history` rows so each `manga_id`
 * keeps only its single most recent row (highest `read_at`, tie-broken by `rowid`).
 * Returns the number of duplicate rows deleted.
 */
export async function deduplicateHistory(
  db?: SQLite.SQLiteDatabase,
): Promise<number> {
  const targetDb = db ?? (await getDb());
  const result = await targetDb.runAsync(
    `DELETE FROM reading_history
     WHERE EXISTS (
       SELECT 1
       FROM reading_history AS newer
       WHERE newer.manga_id = reading_history.manga_id
         AND (
           newer.read_at > reading_history.read_at
           OR (
             newer.read_at = reading_history.read_at
             AND newer.rowid > reading_history.rowid
           )
         )
     )`,
  );
  return result.changes;
}

/**
 * Fetches reading history strictly isolated by `isPrivate` (`0` = normal, `1` = Private Vault).
 * Automatically runs `deduplicateHistory` once on first call to clean up any legacy duplicates.
 */
export async function getHistory(
  isPrivate: boolean,
  limit = 100,
): Promise<HistoryEntry[]> {
  const db = await getDb();
  if (!deduplicateHistoryPromise) {
    deduplicateHistoryPromise = deduplicateHistory(db)
      .then(() => undefined)
      .catch((err) => {
        deduplicateHistoryPromise = null;
        throw err;
      });
  }
  await deduplicateHistoryPromise;

  const rows = await db.getAllAsync<HistoryRow>(
    `SELECT * FROM reading_history
     WHERE is_private = ?
     ORDER BY read_at DESC
     LIMIT ?`,
    [isPrivate ? 1 : 0, limit],
  );
  return rows.map(mapHistoryRow);
}

/**
 * Deletes a single reading history entry by ID.
 */
export async function deleteHistoryEntry(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM reading_history WHERE id = ?', [id]);
}

/**
 * Clears all reading history rows strictly within the specified privacy scope.
 * Clearing normal history NEVER deletes private vault history (and vice versa).
 */
export async function clearHistory(isPrivate: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM reading_history WHERE is_private = ?', [
    isPrivate ? 1 : 0,
  ]);
}
