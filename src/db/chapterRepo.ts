import type { Chapter } from '../types/manga';
import { getDb, runInTransaction } from './client';
import {
  extractChapterId,
  extractSourceMangaId,
  makeChapterKey,
  makeMangaKey,
} from './keys';
import { recalculateMangaChapterCounts } from './mangaRepo';

interface ChapterRow {
  id: string;
  manga_id: string;
  source_id: string;
  url: string;
  title: string;
  chapter_number: number;
  volume_number: number | null;
  scanlator: string | null;
  uploaded_at: number | null;
  date_text: string | null;
  is_read: number;
  is_bookmarked: number;
  last_page_read: number;
  total_pages: number;
  fetched_at: number;
}

interface ChapterUpdateRow extends ChapterRow {
  manga_title: string;
  manga_cover_url: string;
  manga_url: string;
  manga_source_manga_id: string;
  manga_is_private: number;
}

export interface ChapterUpdateItem extends Chapter {
  mangaKey: string;
  sourceMangaId: string;
  mangaTitle: string;
  mangaCoverUrl: string;
  mangaUrl: string;
  isPrivate: boolean;
  fetchedAt: number;
}

function mapChapterRow(row: ChapterRow): Chapter {
  return {
    id: extractChapterId(row.manga_id, row.id),
    mangaId: row.manga_id,
    sourceId: row.source_id,
    url: row.url,
    title: row.title,
    chapterNumber: row.chapter_number,
    volumeNumber: row.volume_number ?? undefined,
    scanlator: row.scanlator ?? undefined,
    uploadedAt: row.uploaded_at ?? undefined,
    dateText: row.date_text ?? undefined,
    isRead: row.is_read === 1,
    isBookmarked: row.is_bookmarked === 1,
    lastPageRead: row.last_page_read,
    totalPages: row.total_pages,
  };
}

/**
 * Bulk-upserts chapters for a manga while preserving existing user read progress
 * (`is_read`, `is_bookmarked`, `last_page_read`, `total_pages`).
 */
export async function upsertChapters(
  sourceId: string,
  mangaId: string,
  chapters: Chapter[],
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const sourceMangaId = extractSourceMangaId(sourceId, mangaId);
  const now = Date.now();

  await runInTransaction(db, async (txn) => {
    // Ensure parent manga row exists to satisfy FK constraint if opened directly from Browse
    const parent = await txn.getFirstAsync<{ id: string }>(
      'SELECT id FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );
    if (!parent) {
      await txn.runAsync(
        `INSERT OR IGNORE INTO manga (
          id, source_id, source_manga_id, url, title, cover_url,
          in_library, is_private, date_added, last_updated_at
        ) VALUES (?, ?, ?, '', '', '', 0, 0, ?, ?)`,
        [mangaKey, sourceId, sourceMangaId, now, now],
      );
    }

    for (const chapter of chapters) {
      const scopedId = makeChapterKey(sourceId, mangaKey, chapter.id);
      await txn.runAsync(
        `INSERT INTO chapters (
          id, manga_id, source_id, url, title, chapter_number,
          volume_number, scanlator, uploaded_at, date_text,
          is_read, is_bookmarked, last_page_read, total_pages, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          url = excluded.url,
          title = excluded.title,
          chapter_number = excluded.chapter_number,
          volume_number = COALESCE(excluded.volume_number, chapters.volume_number),
          scanlator = COALESCE(excluded.scanlator, chapters.scanlator),
          uploaded_at = COALESCE(excluded.uploaded_at, chapters.uploaded_at),
          date_text = COALESCE(excluded.date_text, chapters.date_text),
          fetched_at = excluded.fetched_at`,
        [
          scopedId,
          mangaKey,
          sourceId,
          chapter.url,
          chapter.title,
          chapter.chapterNumber,
          chapter.volumeNumber ?? null,
          chapter.scanlator ?? null,
          chapter.uploadedAt ?? null,
          chapter.dateText ?? null,
          chapter.isRead ? 1 : 0,
          chapter.isBookmarked ? 1 : 0,
          chapter.lastPageRead ?? 0,
          chapter.totalPages ?? 0,
          now,
        ],
      );
    }

    await txn.runAsync('UPDATE manga SET last_updated_at = ? WHERE id = ?', [
      now,
      mangaKey,
    ]);

    await recalculateMangaChapterCounts(sourceId, mangaKey, txn);
  });
}

/**
 * Fetches all cached chapters for a manga, ordered newest chapter first.
 */
export async function getChapters(
  sourceId: string,
  mangaId: string,
): Promise<Chapter[]> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rows = await db.getAllAsync<ChapterRow>(
    `SELECT * FROM chapters
     WHERE manga_id = ?
     ORDER BY chapter_number DESC, COALESCE(uploaded_at, fetched_at) DESC`,
    [mangaKey],
  );
  return rows.map(mapChapterRow);
}

/**
 * Updates reading progress (`last_page_read`, `total_pages`, and optionally `is_read`)
 * for a chapter and recalculates the parent manga's unread count.
 */
export async function markChapterProgress(
  sourceId: string,
  mangaId: string,
  chapterId: string,
  pageIndex: number,
  totalPages: number,
  isRead?: boolean,
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const scopedId = makeChapterKey(sourceId, mangaKey, chapterId);

  await runInTransaction(db, async (txn) => {
    if (isRead !== undefined) {
      await txn.runAsync(
        `UPDATE chapters
         SET last_page_read = ?, total_pages = ?, is_read = ?
         WHERE id = ?`,
        [
          Math.max(0, pageIndex),
          Math.max(0, totalPages),
          isRead ? 1 : 0,
          scopedId,
        ],
      );
    } else {
      await txn.runAsync(
        `UPDATE chapters
         SET last_page_read = ?, total_pages = ?
         WHERE id = ?`,
        [Math.max(0, pageIndex), Math.max(0, totalPages), scopedId],
      );
    }

    await recalculateMangaChapterCounts(sourceId, mangaKey, txn);
  });
}

/**
 * Marks a single chapter as read or unread and recalculates the parent manga's unread count.
 */
export async function markChapterRead(
  sourceId: string,
  mangaId: string,
  chapterId: string,
  isRead: boolean,
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const scopedId = makeChapterKey(sourceId, mangaKey, chapterId);

  await runInTransaction(db, async (txn) => {
    await txn.runAsync('UPDATE chapters SET is_read = ? WHERE id = ?', [
      isRead ? 1 : 0,
      scopedId,
    ]);
    await recalculateMangaChapterCounts(sourceId, mangaKey, txn);
  });
}

/**
 * Bulk-marks a list of chapters as read or unread in a single transaction.
 */
export async function markChaptersRead(
  sourceId: string,
  mangaId: string,
  chapterIds: string[],
  isRead: boolean,
): Promise<void> {
  if (chapterIds.length === 0) return;
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const scopedIds = chapterIds.map((cid) =>
    makeChapterKey(sourceId, mangaKey, cid),
  );

  await runInTransaction(db, async (txn) => {
    const placeholders = scopedIds.map(() => '?').join(', ');
    await txn.runAsync(
      `UPDATE chapters SET is_read = ? WHERE id IN (${placeholders})`,
      [isRead ? 1 : 0, ...scopedIds],
    );
    await recalculateMangaChapterCounts(sourceId, mangaKey, txn);
  });
}

/**
 * Marks all chapters of a manga with `chapter_number < chapterNumber` as read or unread,
 * recalculates the parent manga's unread count, and returns the count of chapters updated.
 */
export async function markPreviousChaptersRead(
  sourceId: string,
  mangaId: string,
  chapterNumber: number,
  isRead = true,
): Promise<number> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);

  return runInTransaction(db, async (txn) => {
    const result = await txn.runAsync(
      `UPDATE chapters
       SET is_read = ?
       WHERE manga_id = ?
         AND chapter_number < ?`,
      [isRead ? 1 : 0, mangaKey, chapterNumber],
    );
    await recalculateMangaChapterCounts(sourceId, mangaKey, txn);
    return result.changes;
  });
}

/**
 * Finds the best chapter to resume for Library Quick-Resume play buttons:
 * 1. Most recently read unfinished chapter (from `manga.last_read_chapter_id` or in-progress `last_page_read > 0`)
 * 2. If the last-read chapter is finished, the next lowest-numbered unread chapter after it
 * 3. Lowest-numbered unread chapter overall
 * 4. Lowest-numbered chapter (e.g. Chapter 1) as fallback
 * Returns `null` if no chapters are cached for this manga.
 */
export async function getResumeChapter(
  sourceId: string,
  mangaId: string,
): Promise<Chapter | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);

  const [mangaRow, chapterRows] = await Promise.all([
    db.getFirstAsync<{
      last_read_chapter_id: string | null;
      last_read_chapter_number: number | null;
    }>(
      `SELECT last_read_chapter_id, last_read_chapter_number
       FROM manga
       WHERE id = ?
       LIMIT 1`,
      [mangaKey],
    ),
    db.getAllAsync<ChapterRow>(
      `SELECT * FROM chapters
       WHERE manga_id = ?
       ORDER BY chapter_number ASC, COALESCE(uploaded_at, fetched_at) ASC`,
      [mangaKey],
    ),
  ]);

  if (chapterRows.length === 0) {
    return null;
  }

  const chapters = chapterRows.map(mapChapterRow);
  const readableChapters = chapters.filter((ch) => !ch.isLocked);
  const pool = readableChapters.length > 0 ? readableChapters : chapters;

  // 1. Check manga's last_read_chapter_id
  if (mangaRow?.last_read_chapter_id) {
    const targetRawId = extractChapterId(mangaKey, mangaRow.last_read_chapter_id);
    const lastRead = pool.find((ch) => ch.id === targetRawId);
    if (lastRead) {
      if (!lastRead.isRead) {
        return lastRead;
      }
      // Last read chapter is finished — pick next unread chapter after it
      const nextUnread = pool.find(
        (ch) => !ch.isRead && ch.chapterNumber > lastRead.chapterNumber,
      );
      if (nextUnread) {
        return nextUnread;
      }
    }
  }

  // 2. Check any unfinished chapter with saved page progress (highest chapter number first)
  for (let i = pool.length - 1; i >= 0; i -= 1) {
    const ch = pool[i];
    if (!ch.isRead && (ch.lastPageRead ?? 0) > 0) {
      return ch;
    }
  }

  // 3. Lowest-numbered unread chapter
  const firstUnread = pool.find((ch) => !ch.isRead);
  if (firstUnread) {
    return firstUnread;
  }

  // 4. Fallback: Chapter 1 (lowest-numbered chapter)
  return pool[0] ?? null;
}

/**
 * Toggles the bookmark flag on a chapter.
 */
export async function setChapterBookmarked(
  sourceId: string,
  mangaId: string,
  chapterId: string,
  isBookmarked: boolean,
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const scopedId = makeChapterKey(sourceId, mangaKey, chapterId);
  await db.runAsync('UPDATE chapters SET is_bookmarked = ? WHERE id = ?', [
    isBookmarked ? 1 : 0,
    scopedId,
  ]);
}

/**
 * Returns recent chapter updates for library manga, strictly isolated by `isPrivate`.
 */
export async function getRecentUpdates(
  isPrivate: boolean,
  limit = 100,
): Promise<ChapterUpdateItem[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<ChapterUpdateRow>(
    `SELECT
       c.*,
       m.title AS manga_title,
       m.cover_url AS manga_cover_url,
       m.url AS manga_url,
       m.source_manga_id AS manga_source_manga_id,
       m.is_private AS manga_is_private
     FROM chapters c
     INNER JOIN manga m ON m.id = c.manga_id
     WHERE m.in_library = 1
       AND m.is_private = ?
     ORDER BY COALESCE(c.uploaded_at, c.fetched_at) DESC, c.chapter_number DESC
     LIMIT ?`,
    [isPrivate ? 1 : 0, limit],
  );

  return rows.map((row) => ({
    ...mapChapterRow(row),
    mangaKey: row.manga_id,
    sourceMangaId: row.manga_source_manga_id,
    mangaTitle: row.manga_title,
    mangaCoverUrl: row.manga_cover_url,
    mangaUrl: row.manga_url,
    isPrivate: row.manga_is_private === 1,
    fetchedAt: row.fetched_at,
  }));
}
