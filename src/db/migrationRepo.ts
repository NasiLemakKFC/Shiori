import type { Chapter, MangaDetails } from '../types/manga';
import { checkpointDbAsync, getDb, runInTransaction } from './client';
import {
  extractChapterId,
  extractSourceMangaId,
  KEY_SEPARATOR,
  makeChapterKey,
  makeMangaKey,
} from './keys';

export interface MigrateMangaOptions {
  /** SQLite key `${oldSourceId}::${oldSourceMangaId}` */
  oldMangaId: string;
  targetDetails: MangaDetails;
  targetChapters: Chapter[];
  /** Default true: transfer read/bookmark/lastPageRead matched by chapterNumber */
  migrateChapters?: boolean;
  /** Default true */
  migrateCategories?: boolean;
  /** Default true */
  migrateHistory?: boolean;
  /** Default true */
  migrateNotes?: boolean;
  /** Default true */
  migrateTrackers?: boolean;
  /** Default true: removes old manga from library (and clears its history if migrated) */
  removeOldFromLibrary?: boolean;
}

export interface MigrateMangaResult {
  newMangaId: string;
  migratedReadChapters: number;
  migratedBookmarks: number;
  migratedCategories: number;
  migratedHistoryEntries: number;
  migratedTrackers: number;
}

interface OldMangaRow {
  id: string;
  is_private: number;
  reading_mode: string | null;
  notes: string | null;
  last_read_chapter_number: number | null;
  last_read_at: number | null;
  date_added: number;
}

interface OldChapterRow {
  chapter_number: number;
  is_read: number;
  is_bookmarked: number;
  last_page_read: number;
  total_pages: number;
}

interface OldCategoryRow {
  category_id: string;
}

interface OldHistoryRow {
  id: string;
  chapter_id: string;
  chapter_title: string;
  chapter_number: number;
  page_index: number;
  total_pages: number;
  read_at: number;
  is_private: number;
}

interface OldTrackerRow {
  id: string;
  tracker_id: string;
  remote_id: number;
  title: string;
  remote_url: string;
  status: string;
  last_chapter_read: number;
  total_chapters: number;
  score: number;
  is_private_entry: number;
  pending_sync: number;
  last_synced_at: number | null;
  updated_at: number;
}

interface AggregatedOldChapter {
  isRead: boolean;
  isBookmarked: boolean;
  lastPageRead: number;
  totalPages: number;
}

function findMatchingChapter(
  chapters: Chapter[],
  targetChapterNumber: number,
): Chapter | null {
  if (chapters.length === 0) {
    return null;
  }

  // 1. Exact chapter_number match
  const exact = chapters.find((ch) => ch.chapterNumber === targetChapterNumber);
  if (exact) {
    return exact;
  }

  // 2. Closest chapter by chapter_number distance
  let closest: Chapter | null = null;
  let smallestDiff = Number.POSITIVE_INFINITY;
  for (const ch of chapters) {
    const diff = Math.abs(ch.chapterNumber - targetChapterNumber);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closest = ch;
    }
  }

  // 3. Fallback to first chapter
  return closest ?? chapters[0] ?? null;
}

/**
 * Migrates a manga from one source to another atomically inside SQLite,
 * optionally preserving chapter read/bookmark progress, categories, reading
 * history, notes, and tracker bindings.
 */
export async function migrateMangaInDb(
  options: MigrateMangaOptions,
): Promise<MigrateMangaResult> {
  const {
    oldMangaId,
    targetDetails,
    targetChapters,
    migrateChapters = true,
    migrateCategories = true,
    migrateHistory = true,
    migrateNotes = true,
    migrateTrackers = true,
    removeOldFromLibrary = true,
  } = options;

  const targetSourceMangaId = extractSourceMangaId(
    targetDetails.sourceId,
    targetDetails.id,
  );
  const newMangaId = makeMangaKey(targetDetails.sourceId, targetSourceMangaId);

  if (newMangaId === oldMangaId) {
    throw new Error('Cannot migrate manga to the same source entry.');
  }

  const db = await getDb();
  const now = Date.now();

  const result = await runInTransaction(db, async (txn) => {
    const oldManga = await txn.getFirstAsync<OldMangaRow>(
      `SELECT id, is_private, reading_mode, notes, last_read_chapter_number, last_read_at, date_added
       FROM manga
       WHERE id = ?
       LIMIT 1`,
      [oldMangaId],
    );

    const existingDest = await txn.getFirstAsync<OldMangaRow>(
      `SELECT id, is_private, reading_mode, notes, last_read_chapter_number, last_read_at, date_added
       FROM manga
       WHERE id = ?
       LIMIT 1`,
      [newMangaId],
    );

    const oldCategories = migrateCategories
      ? await txn.getAllAsync<OldCategoryRow>(
          'SELECT category_id FROM manga_categories WHERE manga_id = ?',
          [oldMangaId],
        )
      : [];

    const oldChapters = migrateChapters
      ? await txn.getAllAsync<OldChapterRow>(
          `SELECT chapter_number, is_read, is_bookmarked, last_page_read, total_pages
           FROM chapters
           WHERE manga_id = ?`,
          [oldMangaId],
        )
      : [];

    const oldHistory = migrateHistory
      ? await txn.getAllAsync<OldHistoryRow>(
          `SELECT id, chapter_id, chapter_title, chapter_number, page_index, total_pages, read_at, is_private
           FROM reading_history
           WHERE manga_id = ?
           ORDER BY read_at ASC`,
          [oldMangaId],
        )
      : [];

    const oldTrackers = migrateTrackers
      ? await txn.getAllAsync<OldTrackerRow>(
          `SELECT id, tracker_id, remote_id, title, remote_url, status,
                  last_chapter_read, total_chapters, score, is_private_entry,
                  pending_sync, last_synced_at, updated_at
           FROM manga_trackers
           WHERE manga_id = ?`,
          [oldMangaId],
        )
      : [];

    const nextIsPrivate = oldManga
      ? oldManga.is_private
      : (existingDest?.is_private ?? 0);
    const nextReadingMode =
      oldManga?.reading_mode ?? existingDest?.reading_mode ?? null;
    const nextDateAdded =
      oldManga?.date_added ?? existingDest?.date_added ?? now;
    const nextNotes = migrateNotes
      ? (oldManga?.notes ?? existingDest?.notes ?? null)
      : (existingDest?.notes ?? null);
    const genresJson = JSON.stringify(targetDetails.genres ?? []);

    // Upsert destination manga row using ON CONFLICT DO UPDATE (never REPLACE, to avoid cascade deletes)
    await txn.runAsync(
      `INSERT INTO manga (
        id, source_id, source_manga_id, url, title, cover_url,
        author, artist, description, genres_json, status,
        in_library, is_private, reading_mode, notes,
        unread_count, total_chapters, date_added, last_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, 0, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        url = excluded.url,
        title = excluded.title,
        cover_url = excluded.cover_url,
        author = COALESCE(excluded.author, manga.author),
        artist = COALESCE(excluded.artist, manga.artist),
        description = COALESCE(excluded.description, manga.description),
        genres_json = excluded.genres_json,
        status = CASE WHEN excluded.status != 'unknown' THEN excluded.status ELSE manga.status END,
        in_library = 1,
        is_private = excluded.is_private,
        reading_mode = excluded.reading_mode,
        notes = excluded.notes,
        date_added = excluded.date_added,
        last_updated_at = excluded.last_updated_at`,
      [
        newMangaId,
        targetDetails.sourceId,
        targetSourceMangaId,
        targetDetails.url,
        targetDetails.title,
        targetDetails.coverUrl ?? '',
        targetDetails.author ?? null,
        targetDetails.artist ?? null,
        targetDetails.description ?? null,
        genresJson,
        targetDetails.status ?? 'unknown',
        nextIsPrivate,
        nextReadingMode,
        nextNotes,
        nextDateAdded,
        now,
      ],
    );

    if (existingDest && existingDest.is_private !== nextIsPrivate) {
      await txn.runAsync(
        'UPDATE downloaded_chapters SET is_private = ? WHERE manga_id = ?',
        [nextIsPrivate, newMangaId],
      );
      await txn.runAsync(
        'UPDATE reading_history SET is_private = ? WHERE manga_id = ?',
        [nextIsPrivate, newMangaId],
      );
    }

    // Build lookup of old chapters by chapter_number
    const oldChapterMap = new Map<number, AggregatedOldChapter>();
    let maxReadChapterNumber: number | null = null;

    if (migrateChapters) {
      for (const ch of oldChapters) {
        const isRead = ch.is_read === 1;
        const isBookmarked = ch.is_bookmarked === 1;

        if (
          isRead &&
          ch.chapter_number > 0 &&
          (maxReadChapterNumber === null ||
            ch.chapter_number > maxReadChapterNumber)
        ) {
          maxReadChapterNumber = ch.chapter_number;
        }

        const existing = oldChapterMap.get(ch.chapter_number);
        if (existing) {
          existing.isRead = existing.isRead || isRead;
          existing.isBookmarked = existing.isBookmarked || isBookmarked;
          existing.lastPageRead = Math.max(
            existing.lastPageRead,
            ch.last_page_read ?? 0,
          );
          existing.totalPages = Math.max(
            existing.totalPages,
            ch.total_pages ?? 0,
          );
        } else {
          oldChapterMap.set(ch.chapter_number, {
            isRead,
            isBookmarked,
            lastPageRead: ch.last_page_read ?? 0,
            totalPages: ch.total_pages ?? 0,
          });
        }
      }
    }

    let migratedReadChapters = 0;
    let migratedBookmarks = 0;

    // Upsert all targetChapters into chapters for newMangaId
    for (const ch of targetChapters) {
      const scopedId = makeChapterKey(
        targetDetails.sourceId,
        newMangaId,
        ch.id,
      );

      let isRead = ch.isRead ? 1 : 0;
      let isBookmarked = ch.isBookmarked ? 1 : 0;
      let lastPageRead = ch.lastPageRead ?? 0;

      if (migrateChapters) {
        const exactOld = oldChapterMap.get(ch.chapterNumber);
        const exactRead = exactOld?.isRead ?? false;
        const belowMaxRead =
          maxReadChapterNumber !== null &&
          ch.chapterNumber > 0 &&
          ch.chapterNumber <= maxReadChapterNumber;

        if (exactRead || belowMaxRead) {
          isRead = 1;
          migratedReadChapters += 1;
        }
        if (exactOld?.isBookmarked) {
          isBookmarked = 1;
          migratedBookmarks += 1;
        }
        if (exactOld && exactOld.lastPageRead > lastPageRead) {
          lastPageRead = exactOld.lastPageRead;
        }
      }

      if (migrateChapters) {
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
            is_read = MAX(chapters.is_read, excluded.is_read),
            is_bookmarked = MAX(chapters.is_bookmarked, excluded.is_bookmarked),
            last_page_read = MAX(chapters.last_page_read, excluded.last_page_read),
            total_pages = MAX(chapters.total_pages, excluded.total_pages),
            fetched_at = excluded.fetched_at`,
          [
            scopedId,
            newMangaId,
            targetDetails.sourceId,
            ch.url,
            ch.title,
            ch.chapterNumber,
            ch.volumeNumber ?? null,
            ch.scanlator ?? null,
            ch.uploadedAt ?? null,
            ch.dateText ?? null,
            isRead,
            isBookmarked,
            lastPageRead,
            ch.totalPages ?? 0,
            now,
          ],
        );
      } else {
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
            newMangaId,
            targetDetails.sourceId,
            ch.url,
            ch.title,
            ch.chapterNumber,
            ch.volumeNumber ?? null,
            ch.scanlator ?? null,
            ch.uploadedAt ?? null,
            ch.dateText ?? null,
            isRead,
            isBookmarked,
            lastPageRead,
            ch.totalPages ?? 0,
            now,
          ],
        );
      }
    }

    // Recompute unread_count, total_chapters, and last_read_* on the new manga
    const stats = await txn.getFirstAsync<{ total: number; unread: number }>(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread
       FROM chapters
       WHERE manga_id = ?`,
      [newMangaId],
    );

    let lastReadChapterId: string | null = null;
    let lastReadChapterNumber: number | null = null;
    let lastReadAt: number | null = null;

    if (migrateChapters) {
      let matchedLastRead: Chapter | null = null;
      if (oldManga?.last_read_chapter_number != null) {
        matchedLastRead = findMatchingChapter(
          targetChapters,
          oldManga.last_read_chapter_number,
        );
      }

      if (matchedLastRead) {
        lastReadChapterId = extractChapterId(newMangaId, matchedLastRead.id);
        lastReadChapterNumber = matchedLastRead.chapterNumber;
        lastReadAt = oldManga?.last_read_at ?? now;
      } else {
        const highestRead = await txn.getFirstAsync<{
          id: string;
          chapter_number: number;
        }>(
          `SELECT id, chapter_number
           FROM chapters
           WHERE manga_id = ? AND is_read = 1
           ORDER BY chapter_number DESC
           LIMIT 1`,
          [newMangaId],
        );
        if (highestRead) {
          lastReadChapterId = extractChapterId(newMangaId, highestRead.id);
          lastReadChapterNumber = highestRead.chapter_number;
          lastReadAt = oldManga?.last_read_at ?? now;
        }
      }

      await txn.runAsync(
        `UPDATE manga
         SET total_chapters = ?,
             unread_count = ?,
             last_read_chapter_id = ?,
             last_read_chapter_number = ?,
             last_read_at = ?
         WHERE id = ?`,
        [
          stats?.total ?? 0,
          stats?.unread ?? 0,
          lastReadChapterId,
          lastReadChapterNumber,
          lastReadAt,
          newMangaId,
        ],
      );
    } else {
      await txn.runAsync(
        `UPDATE manga
         SET total_chapters = ?,
             unread_count = ?
         WHERE id = ?`,
        [stats?.total ?? 0, stats?.unread ?? 0, newMangaId],
      );
    }

    // Migrate categories
    let migratedCategories = 0;
    if (migrateCategories && oldCategories.length > 0) {
      for (const cat of oldCategories) {
        await txn.runAsync(
          'INSERT OR IGNORE INTO manga_categories (manga_id, category_id) VALUES (?, ?)',
          [newMangaId, cat.category_id],
        );
        migratedCategories += 1;
      }
    }

    // Migrate reading history
    let migratedHistoryEntries = 0;
    if (migrateHistory && oldHistory.length > 0) {
      // Maintain historyRepo's 1-entry-per-manga invariant using id = newMangaId
      await txn.runAsync(
        'DELETE FROM reading_history WHERE manga_id = ? AND id != ?',
        [newMangaId, newMangaId],
      );

      for (const row of oldHistory) {
        const matched = findMatchingChapter(targetChapters, row.chapter_number);
        const mappedChapterId = matched
          ? extractChapterId(newMangaId, matched.id)
          : row.chapter_id;
        const mappedChapterTitle = matched ? matched.title : row.chapter_title;
        const mappedChapterNumber = matched
          ? matched.chapterNumber
          : row.chapter_number;
        const mappedTotalPages =
          matched && matched.totalPages && matched.totalPages > 0
            ? matched.totalPages
            : row.total_pages;
        const historyIsPrivate = oldManga ? nextIsPrivate : row.is_private;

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
            newMangaId,
            newMangaId,
            targetDetails.sourceId,
            targetDetails.title,
            targetDetails.coverUrl ?? '',
            mappedChapterId,
            mappedChapterTitle,
            mappedChapterNumber,
            row.page_index,
            mappedTotalPages,
            row.read_at,
            historyIsPrivate,
          ],
        );
        migratedHistoryEntries += 1;
      }
    }

    // Migrate trackers
    let migratedTrackers = 0;
    if (migrateTrackers && oldTrackers.length > 0) {
      for (const track of oldTrackers) {
        const newTrackId = `${newMangaId}${KEY_SEPARATOR}${track.tracker_id}`;
        await txn.runAsync(
          `INSERT INTO manga_trackers (
            id, manga_id, tracker_id, remote_id, title, remote_url,
            status, last_chapter_read, total_chapters, score,
            is_private_entry, pending_sync, last_synced_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(manga_id, tracker_id) DO UPDATE SET
            remote_id = excluded.remote_id,
            title = excluded.title,
            remote_url = excluded.remote_url,
            status = excluded.status,
            last_chapter_read = excluded.last_chapter_read,
            total_chapters = excluded.total_chapters,
            score = excluded.score,
            is_private_entry = excluded.is_private_entry,
            pending_sync = excluded.pending_sync,
            last_synced_at = excluded.last_synced_at,
            updated_at = excluded.updated_at`,
          [
            newTrackId,
            newMangaId,
            track.tracker_id,
            track.remote_id,
            track.title,
            track.remote_url,
            track.status,
            track.last_chapter_read,
            track.total_chapters,
            track.score,
            track.is_private_entry,
            track.pending_sync,
            track.last_synced_at,
            now,
          ],
        );
        await txn.runAsync('DELETE FROM manga_trackers WHERE id = ?', [
          track.id,
        ]);
        migratedTrackers += 1;
      }
    }

    // Remove old manga from library (and clear its history if migrated so history isn't duplicated)
    if (removeOldFromLibrary) {
      await txn.runAsync('UPDATE manga SET in_library = 0 WHERE id = ?', [
        oldMangaId,
      ]);
      if (migrateHistory) {
        await txn.runAsync('DELETE FROM reading_history WHERE manga_id = ?', [
          oldMangaId,
        ]);
      }
    }

    return {
      newMangaId,
      migratedReadChapters,
      migratedBookmarks,
      migratedCategories,
      migratedHistoryEntries,
      migratedTrackers,
    };
  });

  await checkpointDbAsync();

  return result;
}
