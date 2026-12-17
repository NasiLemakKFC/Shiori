import type {
  DownloadedChapterRecord,
  DownloadStatus,
} from '../types/download';
import { getDb, runInTransaction } from './client';
import {
  extractChapterId,
  extractSourceMangaId,
  makeChapterKey,
  makeMangaKey,
} from './keys';

interface DownloadedChapterRow {
  id: string;
  manga_id: string;
  source_id: string;
  source_manga_id: string;
  chapter_id: string;
  chapter_title: string;
  chapter_number: number;
  manga_title: string;
  manga_cover_url: string;
  is_private: number;
  status: string;
  page_count: number;
  downloaded_pages: number;
  total_bytes: number;
  local_dir: string;
  page_files_json: string;
  error_message: string | null;
  downloaded_at: number;
  updated_at: number;
}

export interface UpsertDownloadRecordInput {
  sourceId: string;
  /** Source-local manga ID or canonical SQLite key (`${sourceId}::${sourceMangaId}`). */
  mangaId: string;
  sourceMangaId?: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  mangaTitle: string;
  mangaCoverUrl?: string;
  isPrivate?: boolean;
  status?: DownloadStatus;
  pageCount?: number;
  downloadedPages?: number;
  totalBytes?: number;
  localDir?: string;
  pageFiles?: string[];
  errorMessage?: string | null;
  downloadedAt?: number;
}

export interface UpdateDownloadProgressInput {
  status?: DownloadStatus;
  pageCount?: number;
  downloadedPages?: number;
  totalBytes?: number;
  localDir?: string;
  pageFiles?: string[];
  errorMessage?: string | null;
  downloadedAt?: number;
}

function parseDownloadStatus(raw: string): DownloadStatus {
  switch (raw) {
    case 'queued':
    case 'downloading':
    case 'completed':
    case 'failed':
      return raw;
    default:
      return 'queued';
  }
}

function parsePageFiles(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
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

function mapDownloadRow(row: DownloadedChapterRow): DownloadedChapterRecord {
  return {
    id: row.id,
    mangaKey: row.manga_id,
    sourceId: row.source_id,
    sourceMangaId: row.source_manga_id,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    chapterNumber: row.chapter_number ?? 0,
    mangaTitle: row.manga_title,
    mangaCoverUrl: row.manga_cover_url ?? '',
    isPrivate: row.is_private === 1,
    status: parseDownloadStatus(row.status),
    pageCount: row.page_count ?? 0,
    downloadedPages: row.downloaded_pages ?? 0,
    totalBytes: row.total_bytes ?? 0,
    localDir: row.local_dir ?? '',
    pageFiles: parsePageFiles(row.page_files_json),
    errorMessage: row.error_message ?? null,
    downloadedAt: row.downloaded_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Fetches a single downloaded chapter record by its deterministic ID (`${mangaKey}::${chapterId}`).
 */
export async function getDownloadById(
  id: string,
): Promise<DownloadedChapterRecord | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<DownloadedChapterRow>(
    'SELECT * FROM downloaded_chapters WHERE id = ? LIMIT 1',
    [id],
  );
  return row ? mapDownloadRow(row) : null;
}

/**
 * Fetches a single downloaded chapter record by `(sourceId, mangaId, chapterId)`.
 * Accepts either raw source IDs or canonical SQLite keys.
 */
export async function getDownloadedChapter(
  sourceId: string,
  mangaId: string,
  chapterId: string,
): Promise<DownloadedChapterRecord | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rawChapterId = extractChapterId(mangaKey, chapterId);
  const row = await db.getFirstAsync<DownloadedChapterRow>(
    `SELECT * FROM downloaded_chapters
     WHERE manga_id = ? AND chapter_id = ?
     LIMIT 1`,
    [mangaKey, rawChapterId],
  );
  return row ? mapDownloadRow(row) : null;
}

/**
 * Lists all download records (any status) for a given manga, newest chapter first.
 */
export async function getDownloadedChaptersForManga(
  sourceId: string,
  mangaId: string,
): Promise<DownloadedChapterRecord[]> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rows = await db.getAllAsync<DownloadedChapterRow>(
    `SELECT * FROM downloaded_chapters
     WHERE manga_id = ?
     ORDER BY chapter_number DESC, downloaded_at DESC`,
    [mangaKey],
  );
  return rows.map(mapDownloadRow);
}

/**
 * Lists all download records strictly isolated by `isPrivate` (`0` = normal, `1` = Private Vault).
 */
export async function getAllDownloads(
  isPrivate: boolean,
): Promise<DownloadedChapterRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<DownloadedChapterRow>(
    `SELECT * FROM downloaded_chapters
     WHERE is_private = ?
     ORDER BY downloaded_at DESC, updated_at DESC`,
    [isPrivate ? 1 : 0],
  );
  return rows.map(mapDownloadRow);
}

/**
 * Returns a map of `mangaKey -> completed chapter count` strictly isolated by `isPrivate`.
 */
export async function getCompletedDownloadCountsByManga(
  isPrivate: boolean,
): Promise<Record<string, number>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ manga_id: string; count: number }>(
    `SELECT manga_id, COUNT(*) AS count
     FROM downloaded_chapters
     WHERE is_private = ? AND status = 'completed'
     GROUP BY manga_id`,
    [isPrivate ? 1 : 0],
  );

  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.manga_id] = row.count;
  }
  return counts;
}

/**
 * Returns total storage in bytes across all completed downloaded chapters
 * strictly isolated by `isPrivate`.
 */
export async function getTotalDownloadStorageBytes(
  isPrivate: boolean,
): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number | null }>(
    `SELECT COALESCE(SUM(total_bytes), 0) AS total
     FROM downloaded_chapters
     WHERE is_private = ? AND status = 'completed'`,
    [isPrivate ? 1 : 0],
  );
  return Math.max(0, row?.total ?? 0);
}

/**
 * Inserts or updates a chapter download record.
 *
 * PRIVACY INVARIANT:
 * Checks `manga.is_private` in SQLite when present; if the manga is marked
 * private, the download record is guaranteed to be stored with `is_private = 1`.
 */
export async function upsertDownloadRecord(
  input: UpsertDownloadRecordInput,
): Promise<DownloadedChapterRecord> {
  const db = await getDb();
  const sourceMangaId = extractSourceMangaId(
    input.sourceId,
    input.sourceMangaId ?? input.mangaId,
  );
  const mangaKey = makeMangaKey(input.sourceId, sourceMangaId);
  const rawChapterId = extractChapterId(mangaKey, input.chapterId);
  const id = makeChapterKey(input.sourceId, sourceMangaId, rawChapterId);
  const now = Date.now();

  return runInTransaction(db, async (txn) => {
    const mangaRow = await txn.getFirstAsync<{ is_private: number }>(
      'SELECT is_private FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );
    const effectiveIsPrivate =
      input.isPrivate === true || mangaRow?.is_private === 1;
    const privateFlag = effectiveIsPrivate ? 1 : 0;

    const status: DownloadStatus = input.status ?? 'queued';
    const pageCount = Math.max(0, input.pageCount ?? 0);
    const downloadedPages = Math.max(0, input.downloadedPages ?? 0);
    const totalBytes = Math.max(0, input.totalBytes ?? 0);
    const localDir = input.localDir ?? '';
    const pageFilesJson = JSON.stringify(input.pageFiles ?? []);
    const errorMessage = input.errorMessage ?? null;
    const downloadedAt = input.downloadedAt ?? now;

    await txn.runAsync(
      `INSERT INTO downloaded_chapters (
        id, manga_id, source_id, source_manga_id, chapter_id,
        chapter_title, chapter_number, manga_title, manga_cover_url,
        is_private, status, page_count, downloaded_pages, total_bytes,
        local_dir, page_files_json, error_message, downloaded_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(manga_id, chapter_id) DO UPDATE SET
        chapter_title = excluded.chapter_title,
        chapter_number = excluded.chapter_number,
        manga_title = excluded.manga_title,
        manga_cover_url = CASE
          WHEN excluded.manga_cover_url != '' THEN excluded.manga_cover_url
          ELSE downloaded_chapters.manga_cover_url
        END,
        is_private = excluded.is_private,
        status = excluded.status,
        page_count = excluded.page_count,
        downloaded_pages = excluded.downloaded_pages,
        total_bytes = excluded.total_bytes,
        local_dir = excluded.local_dir,
        page_files_json = excluded.page_files_json,
        error_message = excluded.error_message,
        downloaded_at = excluded.downloaded_at,
        updated_at = excluded.updated_at`,
      [
        id,
        mangaKey,
        input.sourceId,
        sourceMangaId,
        rawChapterId,
        input.chapterTitle,
        input.chapterNumber,
        input.mangaTitle,
        input.mangaCoverUrl ?? '',
        privateFlag,
        status,
        pageCount,
        downloadedPages,
        totalBytes,
        localDir,
        pageFilesJson,
        errorMessage,
        downloadedAt,
        now,
      ],
    );

    const saved = await txn.getFirstAsync<DownloadedChapterRow>(
      'SELECT * FROM downloaded_chapters WHERE id = ? LIMIT 1',
      [id],
    );
    if (!saved) {
      throw new Error(`Failed to read back upserted download record: ${id}`);
    }
    return mapDownloadRow(saved);
  });
}

/**
 * Partially updates progress, status, file paths, byte totals, or error message
 * for an existing download record.
 */
export async function updateDownloadProgress(
  id: string,
  patch: UpdateDownloadProgressInput,
): Promise<DownloadedChapterRecord | null> {
  const db = await getDb();
  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.pageCount !== undefined) {
    sets.push('page_count = ?');
    params.push(Math.max(0, patch.pageCount));
  }
  if (patch.downloadedPages !== undefined) {
    sets.push('downloaded_pages = ?');
    params.push(Math.max(0, patch.downloadedPages));
  }
  if (patch.totalBytes !== undefined) {
    sets.push('total_bytes = ?');
    params.push(Math.max(0, patch.totalBytes));
  }
  if (patch.localDir !== undefined) {
    sets.push('local_dir = ?');
    params.push(patch.localDir);
  }
  if (patch.pageFiles !== undefined) {
    sets.push('page_files_json = ?');
    params.push(JSON.stringify(patch.pageFiles));
  }
  if (patch.errorMessage !== undefined) {
    sets.push('error_message = ?');
    params.push(patch.errorMessage);
  }
  if (patch.downloadedAt !== undefined) {
    sets.push('downloaded_at = ?');
    params.push(patch.downloadedAt);
  }

  if (sets.length === 0) {
    return getDownloadById(id);
  }

  sets.push('updated_at = ?');
  params.push(Date.now());
  params.push(id);

  await db.runAsync(
    `UPDATE downloaded_chapters SET ${sets.join(', ')} WHERE id = ?`,
    params,
  );

  return getDownloadById(id);
}

/**
 * Synchronizes `downloaded_chapters.is_private` whenever a manga is moved into
 * or out of the Private Vault.
 */
export async function syncDownloadPrivacyForManga(
  mangaKey: string,
  isPrivate: boolean,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE downloaded_chapters
     SET is_private = ?, updated_at = ?
     WHERE manga_id = ?`,
    [isPrivate ? 1 : 0, Date.now(), mangaKey],
  );
}

/**
 * Resets any stale `downloading` rows left over from a prior app termination
 * to `failed` so they do not appear stuck spinning on cold start.
 */
export async function resetInterruptedDownloads(): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    `UPDATE downloaded_chapters
     SET status = 'failed',
         error_message = COALESCE(error_message, 'Download interrupted'),
         updated_at = ?
     WHERE status = 'downloading'`,
    [Date.now()],
  );
  return result.changes;
}

/**
 * Deletes a single download record by its ID.
 */
export async function deleteDownloadRecord(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM downloaded_chapters WHERE id = ?', [id]);
}

/**
 * Deletes all download records for a given manga and returns the deleted records
 * (including `localDir`) so callers can remove files from disk.
 */
export async function deleteDownloadsForManga(
  sourceId: string,
  mangaId: string,
): Promise<DownloadedChapterRecord[]> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  return runInTransaction(db, async (txn) => {
    const rows = await txn.getAllAsync<DownloadedChapterRow>(
      'SELECT * FROM downloaded_chapters WHERE manga_id = ?',
      [mangaKey],
    );
    await txn.runAsync('DELETE FROM downloaded_chapters WHERE manga_id = ?', [
      mangaKey,
    ]);
    return rows.map(mapDownloadRow);
  });
}

/**
 * Clears all download records strictly within the specified privacy scope and
 * returns the deleted records so callers can delete their files from disk.
 */
export async function clearDownloadsByPrivacy(
  isPrivate: boolean,
): Promise<DownloadedChapterRecord[]> {
  const db = await getDb();
  const privateFlag = isPrivate ? 1 : 0;
  return runInTransaction(db, async (txn) => {
    const rows = await txn.getAllAsync<DownloadedChapterRow>(
      'SELECT * FROM downloaded_chapters WHERE is_private = ?',
      [privateFlag],
    );
    await txn.runAsync(
      'DELETE FROM downloaded_chapters WHERE is_private = ?',
      [privateFlag],
    );
    return rows.map(mapDownloadRow);
  });
}
