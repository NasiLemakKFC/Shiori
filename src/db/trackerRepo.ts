import type {
  MangaTrackRecord,
  TrackerId,
  TrackerStatus,
} from '../types/tracker';
import { getDb } from './client';
import { KEY_SEPARATOR, makeMangaKey } from './keys';

interface MangaTrackerRow {
  id: string;
  manga_id: string;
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

function makeTrackKey(mangaKey: string, trackerId: TrackerId): string {
  return `${mangaKey}${KEY_SEPARATOR}${trackerId}`;
}

function parseTrackerId(raw: string): TrackerId {
  return raw === 'anilist' ? 'anilist' : 'mal';
}

function parseTrackerStatus(raw: string): TrackerStatus {
  switch (raw) {
    case 'reading':
    case 'completed':
    case 'on_hold':
    case 'dropped':
    case 'plan_to_read':
      return raw;
    default:
      return 'reading';
  }
}

function mapTrackerRow(row: MangaTrackerRow): MangaTrackRecord {
  return {
    id: row.id,
    mangaKey: row.manga_id,
    trackerId: parseTrackerId(row.tracker_id),
    remoteId: row.remote_id,
    title: row.title,
    remoteUrl: row.remote_url ?? '',
    status: parseTrackerStatus(row.status),
    lastChapterRead: row.last_chapter_read ?? 0,
    totalChapters: row.total_chapters ?? 0,
    score: row.score ?? 0,
    isPrivateEntry: row.is_private_entry === 1,
    pendingSync: row.pending_sync === 1,
    lastSyncedAt: row.last_synced_at ?? null,
    updatedAt: row.updated_at,
  };
}

export async function getTracksForManga(
  sourceId: string,
  mangaId: string,
): Promise<MangaTrackRecord[]> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rows = await db.getAllAsync<MangaTrackerRow>(
    `SELECT * FROM manga_trackers WHERE manga_id = ? ORDER BY tracker_id ASC`,
    mangaKey,
  );
  return rows.map(mapTrackerRow);
}

export async function getTrack(
  sourceId: string,
  mangaId: string,
  trackerId: TrackerId,
): Promise<MangaTrackRecord | null> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const row = await db.getFirstAsync<MangaTrackerRow>(
    `SELECT * FROM manga_trackers WHERE manga_id = ? AND tracker_id = ?`,
    mangaKey,
    trackerId,
  );
  return row ? mapTrackerRow(row) : null;
}

export async function upsertTrack(
  sourceId: string,
  mangaId: string,
  input: Omit<MangaTrackRecord, 'id' | 'mangaKey' | 'updatedAt'>,
): Promise<MangaTrackRecord> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const id = makeTrackKey(mangaKey, input.trackerId);
  const now = Date.now();

  await db.runAsync(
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
    id,
    mangaKey,
    input.trackerId,
    input.remoteId,
    input.title,
    input.remoteUrl ?? '',
    input.status,
    input.lastChapterRead,
    input.totalChapters,
    input.score,
    input.isPrivateEntry ? 1 : 0,
    input.pendingSync ? 1 : 0,
    input.lastSyncedAt ?? null,
    now,
  );

  const saved = await getTrack(sourceId, mangaId, input.trackerId);
  if (!saved) {
    throw new Error('Failed to load upserted manga tracker record');
  }
  return saved;
}

export async function updateTrackFields(
  id: string,
  patch: Partial<
    Pick<
      MangaTrackRecord,
      | 'status'
      | 'lastChapterRead'
      | 'totalChapters'
      | 'score'
      | 'isPrivateEntry'
      | 'pendingSync'
      | 'lastSyncedAt'
    >
  >,
): Promise<MangaTrackRecord | null> {
  const db = await getDb();
  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.lastChapterRead !== undefined) {
    sets.push('last_chapter_read = ?');
    params.push(patch.lastChapterRead);
  }
  if (patch.totalChapters !== undefined) {
    sets.push('total_chapters = ?');
    params.push(patch.totalChapters);
  }
  if (patch.score !== undefined) {
    sets.push('score = ?');
    params.push(patch.score);
  }
  if (patch.isPrivateEntry !== undefined) {
    sets.push('is_private_entry = ?');
    params.push(patch.isPrivateEntry ? 1 : 0);
  }
  if (patch.pendingSync !== undefined) {
    sets.push('pending_sync = ?');
    params.push(patch.pendingSync ? 1 : 0);
  }
  if (patch.lastSyncedAt !== undefined) {
    sets.push('last_synced_at = ?');
    params.push(patch.lastSyncedAt);
  }

  if (sets.length === 0) {
    const existing = await db.getFirstAsync<MangaTrackerRow>(
      `SELECT * FROM manga_trackers WHERE id = ?`,
      id,
    );
    return existing ? mapTrackerRow(existing) : null;
  }

  sets.push('updated_at = ?');
  params.push(Date.now());
  params.push(id);

  await db.runAsync(
    `UPDATE manga_trackers SET ${sets.join(', ')} WHERE id = ?`,
    ...params,
  );

  const row = await db.getFirstAsync<MangaTrackerRow>(
    `SELECT * FROM manga_trackers WHERE id = ?`,
    id,
  );
  return row ? mapTrackerRow(row) : null;
}

export async function deleteTrack(
  sourceId: string,
  mangaId: string,
  trackerId: TrackerId,
): Promise<void> {
  const db = await getDb();
  const mangaKey = makeMangaKey(sourceId, mangaId);
  await db.runAsync(
    `DELETE FROM manga_trackers WHERE manga_id = ? AND tracker_id = ?`,
    mangaKey,
    trackerId,
  );
}

export async function getPendingSyncTracks(): Promise<MangaTrackRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<MangaTrackerRow>(
    `SELECT * FROM manga_trackers WHERE pending_sync = 1 ORDER BY updated_at ASC`,
  );
  return rows.map(mapTrackerRow);
}
