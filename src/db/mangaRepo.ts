import type {
  LibraryManga,
  MangaStatus,
  ReadingMode,
} from '../types/manga';
import {
  checkpointDbAsync,
  getDb,
  runInTransaction,
  type SQLiteTransactionExecutor,
} from './client';
import { extractSourceMangaId, makeMangaKey } from './keys';

interface MangaRow {
  id: string;
  source_id: string;
  source_manga_id: string;
  url: string;
  title: string;
  cover_url: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres_json: string;
  status: string;
  in_library: number;
  is_private: number;
  reading_mode: string | null;
  notes: string | null;
  unread_count: number;
  total_chapters: number;
  last_read_chapter_id: string | null;
  last_read_chapter_number: number | null;
  last_read_at: number | null;
  date_added: number;
  last_updated_at: number | null;
}

interface MangaCategoryLinkRow {
  manga_id: string;
  category_id: string;
}

export interface UpsertMangaInput {
  /** Source-local ID or canonical key (`${sourceId}::${sourceMangaId}`). */
  id?: string;
  sourceId: string;
  sourceMangaId?: string;
  url: string;
  title: string;
  coverUrl: string;
  author?: string;
  artist?: string;
  description?: string;
  genres?: string[];
  status?: MangaStatus;
  inLibrary?: boolean;
  isPrivate?: boolean;
  readingMode?: ReadingMode | null;
  dateAdded?: number;
  lastUpdatedAt?: number;
}

function parseGenres(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

function parseStatus(raw: string | null | undefined): MangaStatus {
  switch (raw) {
    case 'ongoing':
    case 'completed':
    case 'hiatus':
    case 'cancelled':
    case 'unknown':
      return raw;
    default:
      return 'unknown';
  }
}

function parseReadingMode(raw: string | null | undefined): ReadingMode | undefined {
  if (raw === 'webtoon' || raw === 'manga_rtl') {
    return raw;
  }
  return undefined;
}

function mapMangaRow(row: MangaRow, categoryIds: string[] = []): LibraryManga {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceMangaId: row.source_manga_id,
    url: row.url,
    title: row.title,
    coverUrl: row.cover_url,
    author: row.author ?? undefined,
    artist: row.artist ?? undefined,
    description: row.description ?? undefined,
    genres: parseGenres(row.genres_json),
    status: parseStatus(row.status),
    inLibrary: row.in_library === 1,
    isPrivate: row.is_private === 1,
    readingMode: parseReadingMode(row.reading_mode),
    notes: row.notes ?? undefined,
    categoryIds,
    unreadCount: row.unread_count ?? 0,
    totalChapters: row.total_chapters ?? 0,
    lastReadChapterId: row.last_read_chapter_id ?? undefined,
    lastReadChapterNumber: row.last_read_chapter_number ?? undefined,
    lastReadAt: row.last_read_at ?? undefined,
    dateAdded: row.date_added,
    lastUpdatedAt: row.last_updated_at ?? undefined,
  };
}

async function fetchCategoryMapForMangaIds(
  executor: SQLiteTransactionExecutor,
  mangaIds: string[],
  isPrivateFilter?: boolean,
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (mangaIds.length === 0) {
    return result;
  }

  const placeholders = mangaIds.map(() => '?').join(', ');
  const params: (string | number)[] = [...mangaIds];
  let sql = `
    SELECT mc.manga_id, mc.category_id
    FROM manga_categories mc
    INNER JOIN categories c ON c.id = mc.category_id
    WHERE mc.manga_id IN (${placeholders})
  `;
  if (isPrivateFilter !== undefined) {
    sql += ' AND c.is_private = ?';
    params.push(isPrivateFilter ? 1 : 0);
  }
  sql += ' ORDER BY c.sort_order ASC, c.created_at ASC';

  const rows = await executor.getAllAsync<MangaCategoryLinkRow>(sql, params);
  for (const row of rows) {
    const list = result.get(row.manga_id);
    if (list) {
      list.push(row.category_id);
    } else {
      result.set(row.manga_id, [row.category_id]);
    }
  }
  return result;
}

async function getMangaRowByKey(
  executor: SQLiteTransactionExecutor,
  mangaKey: string,
): Promise<LibraryManga | null> {
  const row = await executor.getFirstAsync<MangaRow>(
    'SELECT * FROM manga WHERE id = ? LIMIT 1',
    [mangaKey],
  );
  if (!row) {
    return null;
  }
  const categoryMap = await fetchCategoryMapForMangaIds(
    executor,
    [row.id],
    row.is_private === 1,
  );
  return mapMangaRow(row, categoryMap.get(row.id) ?? []);
}

/**
 * Inserts or updates a manga record in SQLite without clobbering existing
 * library/privacy/reading progress fields when omitted from `input`.
 */
export async function upsertManga(input: UpsertMangaInput): Promise<LibraryManga> {
  const rawId = input.sourceMangaId ?? input.id;
  if (!rawId) {
    throw new Error('upsertManga requires either `sourceMangaId` or `id`.');
  }

  const sourceMangaId = extractSourceMangaId(input.sourceId, rawId);
  const mangaKey = makeMangaKey(input.sourceId, sourceMangaId);
  const now = Date.now();
  const db = await getDb();

  return runInTransaction(db, async (txn) => {
    const existing = await txn.getFirstAsync<MangaRow>(
      'SELECT * FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );

    if (!existing) {
      const inLibrary = input.inLibrary ? 1 : 0;
      const isPrivate = input.isPrivate ? 1 : 0;
      const genresJson = JSON.stringify(input.genres ?? []);
      const status = input.status ?? 'unknown';
      const readingMode = input.readingMode ?? null;
      const dateAdded = input.dateAdded ?? now;
      const lastUpdatedAt = input.lastUpdatedAt ?? now;

      await txn.runAsync(
        `INSERT INTO manga (
          id, source_id, source_manga_id, url, title, cover_url,
          author, artist, description, genres_json, status,
          in_library, is_private, reading_mode,
          unread_count, total_chapters, date_added, last_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        [
          mangaKey,
          input.sourceId,
          sourceMangaId,
          input.url,
          input.title,
          input.coverUrl ?? '',
          input.author ?? null,
          input.artist ?? null,
          input.description ?? null,
          genresJson,
          status,
          inLibrary,
          isPrivate,
          readingMode,
          dateAdded,
          lastUpdatedAt,
        ],
      );
    } else {
      const nextGenresJson =
        input.genres !== undefined
          ? JSON.stringify(input.genres)
          : existing.genres_json;
      const nextStatus =
        input.status !== undefined && input.status !== 'unknown'
          ? input.status
          : existing.status;
      const nextInLibrary =
        input.inLibrary !== undefined
          ? input.inLibrary
            ? 1
            : 0
          : existing.in_library;
      const nextIsPrivate =
        input.isPrivate !== undefined
          ? input.isPrivate
            ? 1
            : 0
          : existing.is_private;
      const nextReadingMode =
        input.readingMode !== undefined ? input.readingMode : existing.reading_mode;
      const nextDateAdded =
        !existing.in_library && nextInLibrary === 1
          ? input.dateAdded ?? now
          : existing.date_added;
      const nextLastUpdatedAt = input.lastUpdatedAt ?? now;

      await txn.runAsync(
        `UPDATE manga SET
          url = ?,
          title = ?,
          cover_url = ?,
          author = ?,
          artist = ?,
          description = ?,
          genres_json = ?,
          status = ?,
          in_library = ?,
          is_private = ?,
          reading_mode = ?,
          date_added = ?,
          last_updated_at = ?
        WHERE id = ?`,
        [
          input.url || existing.url,
          input.title || existing.title,
          input.coverUrl || existing.cover_url,
          input.author !== undefined ? input.author : existing.author,
          input.artist !== undefined ? input.artist : existing.artist,
          input.description !== undefined ? input.description : existing.description,
          nextGenresJson,
          nextStatus,
          nextInLibrary,
          nextIsPrivate,
          nextReadingMode,
          nextDateAdded,
          nextLastUpdatedAt,
          mangaKey,
        ],
      );

      // Keep reading_history & downloaded_chapters privacy synchronized if isPrivate changed here
      if (nextIsPrivate !== existing.is_private) {
        await txn.runAsync(
          'UPDATE reading_history SET is_private = ? WHERE manga_id = ?',
          [nextIsPrivate, mangaKey],
        );
        await txn.runAsync(
          'UPDATE downloaded_chapters SET is_private = ? WHERE manga_id = ?',
          [nextIsPrivate, mangaKey],
        );
        await txn.runAsync(
          `DELETE FROM manga_categories
           WHERE manga_id = ?
             AND category_id IN (SELECT id FROM categories WHERE is_private != ?)`,
          [mangaKey, nextIsPrivate],
        );
      }
    }

    const updated = await getMangaRowByKey(txn, mangaKey);
    if (!updated) {
      throw new Error(`Failed to read back upserted manga: ${mangaKey}`);
    }
    return updated;
  });
}

/**
 * Fetches a single manga by `sourceId` + `mangaId` (accepts either raw sourceMangaId or canonical key).
 */
export async function getManga(
  sourceId: string,
  mangaId: string,
): Promise<LibraryManga | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  return getMangaRowByKey(db, mangaKey);
}

/**
 * Fetches a single manga by its canonical SQLite primary key (`${sourceId}::${sourceMangaId}`).
 */
export async function getMangaByKey(mangaKey: string): Promise<LibraryManga | null> {
  const db = await getDb();
  return getMangaRowByKey(db, mangaKey);
}

/**
 * Lists library manga strictly isolated by `isPrivate` (`0` = normal, `1` = Private Vault).
 * Optionally filters by a `categoryId` belonging to the same privacy scope.
 */
export async function getLibraryManga(
  isPrivate: boolean,
  categoryId?: string | null,
): Promise<LibraryManga[]> {
  const db = await getDb();
  const privateFlag = isPrivate ? 1 : 0;

  let rows: MangaRow[];
  if (categoryId) {
    rows = await db.getAllAsync<MangaRow>(
      `SELECT m.*
       FROM manga m
       INNER JOIN manga_categories mc ON mc.manga_id = m.id
       INNER JOIN categories c ON c.id = mc.category_id
       WHERE m.in_library = 1
         AND m.is_private = ?
         AND mc.category_id = ?
         AND c.is_private = ?
       ORDER BY m.date_added DESC, m.title ASC`,
      [privateFlag, categoryId, privateFlag],
    );
  } else {
    rows = await db.getAllAsync<MangaRow>(
      `SELECT *
       FROM manga
       WHERE in_library = 1
         AND is_private = ?
       ORDER BY date_added DESC, title ASC`,
      [privateFlag],
    );
  }

  const categoryMap = await fetchCategoryMapForMangaIds(
    db,
    rows.map((r) => r.id),
    isPrivate,
  );

  return rows.map((row) => mapMangaRow(row, categoryMap.get(row.id) ?? []));
}

/**
 * Adds or removes a manga from the Library.
 * When `isPrivate` is provided, atomically updates `manga.is_private`,
 * `reading_history.is_private`, and clears mismatched categories in one transaction.
 */
export async function setInLibrary(
  sourceId: string,
  mangaId: string,
  inLibrary: boolean,
  isPrivate?: boolean,
): Promise<LibraryManga | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const now = Date.now();

  return runInTransaction(db, async (txn) => {
    const existing = await txn.getFirstAsync<MangaRow>(
      'SELECT * FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );
    if (!existing) {
      return null;
    }

    const nextInLibrary = inLibrary ? 1 : 0;
    const nextIsPrivate =
      isPrivate !== undefined ? (isPrivate ? 1 : 0) : existing.is_private;
    const nextDateAdded =
      !existing.in_library && nextInLibrary === 1 ? now : existing.date_added;

    await txn.runAsync(
      `UPDATE manga
       SET in_library = ?, is_private = ?, date_added = ?
       WHERE id = ?`,
      [nextInLibrary, nextIsPrivate, nextDateAdded, mangaKey],
    );

    if (nextIsPrivate !== existing.is_private) {
      await txn.runAsync(
        'UPDATE reading_history SET is_private = ? WHERE manga_id = ?',
        [nextIsPrivate, mangaKey],
      );
      await txn.runAsync(
        'UPDATE downloaded_chapters SET is_private = ? WHERE manga_id = ?',
        [nextIsPrivate, mangaKey],
      );
      await txn.runAsync(
        `DELETE FROM manga_categories
         WHERE manga_id = ?
           AND category_id IN (SELECT id FROM categories WHERE is_private != ?)`,
        [mangaKey, nextIsPrivate],
      );
    }

    return getMangaRowByKey(txn, mangaKey);
  });
}

/**
 * Moves a manga into or out of the Private Vault.
 *
 * ATOMIC PRIVACY INVARIANT:
 * Updates BOTH `manga.is_private` AND all `reading_history.is_private` rows for
 * this manga inside a single SQLite transaction, and strips any category links
 * belonging to the opposite privacy scope.
 */
export async function setMangaPrivate(
  sourceId: string,
  mangaId: string,
  isPrivate: boolean,
): Promise<LibraryManga | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const privateFlag = isPrivate ? 1 : 0;

  return runInTransaction(db, async (txn) => {
    const existing = await txn.getFirstAsync<{ id: string }>(
      'SELECT id FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );
    if (!existing) {
      return null;
    }

    await txn.runAsync('UPDATE manga SET is_private = ? WHERE id = ?', [
      privateFlag,
      mangaKey,
    ]);

    await txn.runAsync(
      'UPDATE reading_history SET is_private = ? WHERE manga_id = ?',
      [privateFlag, mangaKey],
    );

    await txn.runAsync(
      'UPDATE downloaded_chapters SET is_private = ? WHERE manga_id = ?',
      [privateFlag, mangaKey],
    );

    await txn.runAsync(
      `DELETE FROM manga_categories
       WHERE manga_id = ?
         AND category_id IN (SELECT id FROM categories WHERE is_private != ?)`,
      [mangaKey, privateFlag],
    );

    return getMangaRowByKey(txn, mangaKey);
  });
}

/**
 * Sets or clears the per-series reading mode override (`'webtoon' | 'manga_rtl' | null`).
 */
export async function setMangaReadingMode(
  sourceId: string,
  mangaId: string,
  mode: ReadingMode | null,
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  await db.runAsync('UPDATE manga SET reading_mode = ? WHERE id = ?', [
    mode,
    mangaKey,
  ]);
}

/**
 * Recomputes `total_chapters` and `unread_count` for a manga from its `chapters` rows.
 */
export async function recalculateMangaChapterCounts(
  sourceId: string,
  mangaId: string,
  executor?: SQLiteTransactionExecutor,
): Promise<void> {
  const db = executor ?? (await getDb());
  const mangaKey = makeMangaKey(sourceId, mangaId);

  const stats = await db.getFirstAsync<{ total: number; unread: number }>(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread
     FROM chapters
     WHERE manga_id = ?`,
    [mangaKey],
  );

  await db.runAsync(
    'UPDATE manga SET total_chapters = ?, unread_count = ? WHERE id = ?',
    [stats?.total ?? 0, stats?.unread ?? 0, mangaKey],
  );
}

/**
 * Sets or clears per-manga user notes. Empty/whitespace-only strings are stored as NULL.
 */
export async function setMangaNotes(
  mangaIdOrKey: string,
  notes: string,
): Promise<void> {
  const db = await getDb();
  const trimmed = notes.trim();
  const value = trimmed.length > 0 ? trimmed : null;
  await db.runAsync('UPDATE manga SET notes = ? WHERE id = ?', [
    value,
    mangaIdOrKey,
  ]);
  await checkpointDbAsync();
}

/**
 * Resets all reading progress for a manga atomically:
 * - Marks all chapters unread and resets `last_page_read` to 0
 * - Clears `last_read_chapter_id`, `last_read_chapter_number`, `last_read_at`, and resets `unread_count = total_chapters`
 * - Deletes all `reading_history` rows for the manga
 */
export async function resetMangaReadingProgress(
  mangaIdOrKey: string,
): Promise<void> {
  const db = await getDb();
  await runInTransaction(db, async (txn) => {
    await txn.runAsync(
      'UPDATE chapters SET is_read = 0, last_page_read = 0 WHERE manga_id = ?',
      [mangaIdOrKey],
    );
    await txn.runAsync(
      `UPDATE manga
       SET last_read_chapter_id = NULL,
           last_read_chapter_number = NULL,
           last_read_at = NULL,
           unread_count = total_chapters
       WHERE id = ?`,
      [mangaIdOrKey],
    );
    await txn.runAsync('DELETE FROM reading_history WHERE manga_id = ?', [
      mangaIdOrKey,
    ]);
  });
  await checkpointDbAsync();
}
