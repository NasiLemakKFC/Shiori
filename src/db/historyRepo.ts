import type * as SQLite from 'expo-sqlite';
import type { HistoryEntry } from '../types/manga';
import {
  checkpointDbAsync,
  checkpointDbSync,
  getDb,
  getDbSync,
  runInTransaction,
} from './client';
import {
  extractChapterId,
  extractSourceMangaId,
  makeChapterKey,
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
  const clampedPageIndex = Math.max(0, entry.pageIndex);
  const clampedTotalPages = Math.max(0, entry.totalPages);

  const saved = await runInTransaction(db, async (txn) => {
    const mangaRow = await txn.getFirstAsync<{
      id: string;
      is_private: number;
      title: string;
      cover_url: string;
    }>(
      'SELECT id, is_private, title, cover_url FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );

    const effectiveIsPrivate =
      entry.isPrivate === true || mangaRow?.is_private === 1;
    const privateFlag = effectiveIsPrivate ? 1 : 0;

    // Prefer persisted manga metadata if caller hasn't hydrated title/cover yet
    const incomingTitle = entry.mangaTitle?.trim() ?? '';
    const isFallbackTitle =
      !incomingTitle ||
      incomingTitle === sourceMangaId ||
      incomingTitle === mangaKey;
    const effectiveTitle =
      isFallbackTitle && mangaRow?.title?.trim()
        ? mangaRow.title
        : incomingTitle || mangaRow?.title || sourceMangaId;
    const effectiveCoverUrl =
      entry.mangaCoverUrl || mangaRow?.cover_url || '';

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
          effectiveTitle,
          effectiveCoverUrl,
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
        effectiveTitle,
        effectiveCoverUrl,
        rawChapterId,
        entry.chapterTitle,
        entry.chapterNumber,
        clampedPageIndex,
        clampedTotalPages,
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
      mangaTitle: effectiveTitle,
      mangaCoverUrl: effectiveCoverUrl,
      chapterId: rawChapterId,
      chapterTitle: entry.chapterTitle,
      chapterNumber: entry.chapterNumber,
      pageIndex: clampedPageIndex,
      totalPages: clampedTotalPages,
      readAt,
      isPrivate: effectiveIsPrivate,
    };
  });

  // Flush WAL frames to main DB file in the background so sudden SIGKILL never loses this row
  void checkpointDbAsync();

  return saved;
}

/**
 * Synchronously records or updates reading history, manga last-read metadata,
 * and chapter page progress inside a single synchronous SQLite transaction,
 * followed by a synchronous WAL checkpoint.
 *
 * Designed for iOS `AppState` `'inactive'` / `'background'` transitions and
 * screen exits where async promises may be cut off if the user force-quits the app.
 *
 * Returns the saved `HistoryEntry`, or `null` if the database is not yet open
 * or a synchronous write cannot safely execute right now (callers should fall
 * back to `recordHistory`).
 */
export function recordHistorySync(
  entry: RecordHistoryInput,
  options?: { markRead?: boolean },
): HistoryEntry | null {
  const db = getDbSync();
  if (!db) {
    return null;
  }
  if (
    typeof db.withTransactionSync !== 'function' ||
    typeof db.runSync !== 'function' ||
    typeof db.getFirstSync !== 'function'
  ) {
    return null;
  }
  if (typeof db.isInTransactionSync === 'function' && db.isInTransactionSync()) {
    return null;
  }

  const mangaKey = makeMangaKey(entry.sourceId, entry.mangaId);
  const sourceMangaId = extractSourceMangaId(entry.sourceId, entry.mangaId);
  const rawChapterId = extractChapterId(mangaKey, entry.chapterId);
  const scopedChapterId = makeChapterKey(entry.sourceId, mangaKey, rawChapterId);
  const historyId = entry.id ?? mangaKey;
  const readAt = entry.readAt ?? Date.now();
  const clampedPageIndex = Math.max(0, entry.pageIndex);
  const clampedTotalPages = Math.max(0, entry.totalPages);
  const isRead =
    options?.markRead === true ||
    (clampedTotalPages > 0 && clampedPageIndex >= clampedTotalPages - 1);

  try {
    let savedEntry: HistoryEntry | null = null;

    db.withTransactionSync(() => {
      const mangaRow = db.getFirstSync<{
        id: string;
        is_private: number;
        title: string;
        cover_url: string;
      }>(
        'SELECT id, is_private, title, cover_url FROM manga WHERE id = ? LIMIT 1',
        [mangaKey],
      );

      const effectiveIsPrivate =
        entry.isPrivate === true || mangaRow?.is_private === 1;
      const privateFlag = effectiveIsPrivate ? 1 : 0;

      const incomingTitle = entry.mangaTitle?.trim() ?? '';
      const isFallbackTitle =
        !incomingTitle ||
        incomingTitle === sourceMangaId ||
        incomingTitle === mangaKey;
      const effectiveTitle =
        isFallbackTitle && mangaRow?.title?.trim()
          ? mangaRow.title
          : incomingTitle || mangaRow?.title || sourceMangaId;
      const effectiveCoverUrl =
        entry.mangaCoverUrl || mangaRow?.cover_url || '';

      if (!mangaRow) {
        db.runSync(
          `INSERT OR IGNORE INTO manga (
            id, source_id, source_manga_id, url, title, cover_url,
            in_library, is_private, date_added, last_updated_at
          ) VALUES (?, ?, ?, '', ?, ?, 0, ?, ?, ?)`,
          [
            mangaKey,
            entry.sourceId,
            sourceMangaId,
            effectiveTitle,
            effectiveCoverUrl,
            privateFlag,
            readAt,
            readAt,
          ],
        );
      }

      db.runSync(
        'DELETE FROM reading_history WHERE manga_id = ? AND id != ?',
        [mangaKey, historyId],
      );

      db.runSync(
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
          effectiveTitle,
          effectiveCoverUrl,
          rawChapterId,
          entry.chapterTitle,
          entry.chapterNumber,
          clampedPageIndex,
          clampedTotalPages,
          readAt,
          privateFlag,
        ],
      );

      db.runSync(
        `UPDATE manga
         SET last_read_chapter_id = ?,
             last_read_chapter_number = ?,
             last_read_at = ?
         WHERE id = ?`,
        [rawChapterId, entry.chapterNumber, readAt, mangaKey],
      );

      // Also persist chapter page progress synchronously so resume page survives force-quit
      if (isRead) {
        db.runSync(
          `UPDATE chapters
           SET last_page_read = ?, total_pages = ?, is_read = 1
           WHERE id = ?`,
          [clampedPageIndex, clampedTotalPages, scopedChapterId],
        );
      } else {
        db.runSync(
          `UPDATE chapters
           SET last_page_read = ?, total_pages = ?
           WHERE id = ?`,
          [clampedPageIndex, clampedTotalPages, scopedChapterId],
        );
      }

      savedEntry = {
        id: historyId,
        mangaId: mangaKey,
        sourceId: entry.sourceId,
        mangaTitle: effectiveTitle,
        mangaCoverUrl: effectiveCoverUrl,
        chapterId: rawChapterId,
        chapterTitle: entry.chapterTitle,
        chapterNumber: entry.chapterNumber,
        pageIndex: clampedPageIndex,
        totalPages: clampedTotalPages,
        readAt,
        isPrivate: effectiveIsPrivate,
      };
    });

    checkpointDbSync();
    return savedEntry;
  } catch {
    return null;
  }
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
