import {
  getManga,
  getPendingSyncTracks,
  getSetting,
  getTrack,
  getTracksForManga,
  KEY_SEPARATOR,
  updateTrackFields,
  upsertManga,
  upsertTrack,
} from '../../db';
import type {
  MangaTrackRecord,
  TrackerId,
  TrackerSearchResult,
  TrackerStatus,
  TrackerUpdatePatch,
} from '../../types/tracker';
import {
  fetchAnilistMangaEntry,
  searchAnilistManga,
  updateAnilistMangaEntry,
} from './anilistClient';
import {
  fetchMalMangaEntry,
  searchMalManga,
  updateMalMangaEntry,
} from './malClient';
import { getTrackerAuth } from './tokenStore';

export const TRACKER_AUTO_SYNC_SETTING_KEY = 'tracker.autoSyncEnabled';

function splitMangaKey(mangaKey: string): { sourceId: string; mangaId: string } | null {
  const idx = mangaKey.indexOf(KEY_SEPARATOR);
  if (idx <= 0) return null;
  return {
    sourceId: mangaKey.slice(0, idx),
    mangaId: mangaKey.slice(idx + KEY_SEPARATOR.length),
  };
}

export async function searchTracker(
  trackerId: TrackerId,
  query: string,
): Promise<TrackerSearchResult[]> {
  if (trackerId === 'mal') {
    return searchMalManga(query);
  }
  return searchAnilistManga(query);
}

export async function linkMangaToTracker(params: {
  sourceId: string;
  mangaId: string;
  mangaIsPrivate: boolean;
  result: TrackerSearchResult;
  localHighestChapter?: number;
}): Promise<MangaTrackRecord> {
  const { sourceId, mangaId, mangaIsPrivate, result, localHighestChapter } = params;
  const trackerId = result.trackerId;

  // Ensure parent manga row exists to satisfy manga_trackers FK constraint
  const existingManga = await getManga(sourceId, mangaId);
  if (!existingManga) {
    await upsertManga({
      sourceId,
      sourceMangaId: mangaId,
      url: result.siteUrl || '',
      title: result.title,
      coverUrl: result.coverUrl || '',
      isPrivate: mangaIsPrivate,
    });
  }

  let totalChapters = result.totalChapters ?? 0;
  let remoteUrl = result.siteUrl ?? '';
  let remoteTitle = result.title;
  let existing = result.existingEntry ?? null;
  let hasRemoteEntry = Boolean(existing);

  try {
    if (trackerId === 'mal') {
      const remote = await fetchMalMangaEntry(result.remoteId);
      remoteTitle = remote.title || remoteTitle;
      totalChapters = remote.totalChapters || totalChapters;
      remoteUrl = remote.siteUrl || remoteUrl;
      hasRemoteEntry = remote.hasExistingEntry;
      if (remote.hasExistingEntry) {
        existing = {
          status: remote.status,
          lastChapterRead: remote.lastChapterRead,
          score: remote.score,
          isPrivateEntry: false,
        };
      }
    } else {
      const remote = await fetchAnilistMangaEntry(result.remoteId);
      remoteTitle = remote.title || remoteTitle;
      totalChapters = remote.totalChapters || totalChapters;
      remoteUrl = remote.siteUrl || remoteUrl;
      hasRemoteEntry = remote.hasExistingEntry;
      if (remote.hasExistingEntry) {
        existing = {
          status: remote.status,
          lastChapterRead: remote.lastChapterRead,
          score: remote.score,
          isPrivateEntry: remote.isPrivateEntry,
        };
      }
    }
  } catch {
    // Fall back to search result metadata if remote detail lookup fails transiently
  }

  const localFloor = Math.max(0, Math.floor(localHighestChapter ?? 0));
  const remoteProgress = Math.max(0, Math.floor(existing?.lastChapterRead ?? 0));
  const nextProgress = Math.max(remoteProgress, localFloor);

  const isPrivateEntry =
    trackerId === 'anilist'
      ? (existing?.isPrivateEntry ?? mangaIsPrivate)
      : false;

  let nextStatus: TrackerStatus = existing?.status ?? (nextProgress > 0 ? 'reading' : 'plan_to_read');
  if (!hasRemoteEntry) {
    nextStatus = nextProgress > 0 ? 'reading' : 'plan_to_read';
  }
  if (totalChapters > 0 && nextProgress >= totalChapters && nextProgress > 0) {
    nextStatus = 'completed';
  }

  const nextScore = existing?.score ?? 0;
  const shouldPushRemote =
    !hasRemoteEntry ||
    nextProgress > remoteProgress ||
    (trackerId === 'anilist' &&
      mangaIsPrivate &&
      existing !== null &&
      !existing.isPrivateEntry);

  let pendingSync = false;
  let lastSyncedAt: number | null = hasRemoteEntry ? Date.now() : null;

  if (shouldPushRemote) {
    try {
      if (trackerId === 'mal') {
        const pushed = await updateMalMangaEntry(result.remoteId, {
          status: nextStatus,
          lastChapterRead: nextProgress,
          score: nextScore,
        });
        nextStatus = pushed.status;
      } else {
        const pushed = await updateAnilistMangaEntry(result.remoteId, {
          status: nextStatus,
          lastChapterRead: nextProgress,
          score: nextScore,
          isPrivateEntry,
        });
        nextStatus = pushed.status;
      }
      pendingSync = false;
      lastSyncedAt = Date.now();
    } catch {
      pendingSync = true;
    }
  }

  return upsertTrack(sourceId, mangaId, {
    trackerId,
    remoteId: result.remoteId,
    title: remoteTitle,
    remoteUrl,
    status: nextStatus,
    lastChapterRead: nextProgress,
    totalChapters,
    score: nextScore,
    isPrivateEntry,
    pendingSync,
    lastSyncedAt,
  });
}

export async function pushManualTrackUpdate(
  sourceId: string,
  mangaId: string,
  trackerId: TrackerId,
  patch: TrackerUpdatePatch,
): Promise<MangaTrackRecord> {
  const existing = await getTrack(sourceId, mangaId, trackerId);
  if (!existing) {
    throw new Error('Tracker is not linked to this manga.');
  }

  const nextStatus = patch.status ?? existing.status;
  const nextProgress =
    patch.lastChapterRead !== undefined
      ? Math.max(0, Math.floor(patch.lastChapterRead))
      : existing.lastChapterRead;
  const nextScore =
    patch.score !== undefined
      ? Math.max(0, Math.min(10, patch.score))
      : existing.score;
  const nextPrivate =
    trackerId === 'anilist'
      ? (patch.isPrivateEntry ?? existing.isPrivateEntry)
      : false;

  await updateTrackFields(existing.id, {
    status: nextStatus,
    lastChapterRead: nextProgress,
    score: nextScore,
    isPrivateEntry: nextPrivate,
    pendingSync: true,
  });

  try {
    if (trackerId === 'mal') {
      const pushed = await updateMalMangaEntry(existing.remoteId, {
        status: nextStatus,
        lastChapterRead: nextProgress,
        score: nextScore,
      });
      const updated = await updateTrackFields(existing.id, {
        status: pushed.status,
        lastChapterRead: pushed.lastChapterRead,
        score: pushed.score,
        pendingSync: false,
        lastSyncedAt: Date.now(),
      });
      return updated ?? existing;
    }

    const pushed = await updateAnilistMangaEntry(existing.remoteId, {
      status: nextStatus,
      lastChapterRead: nextProgress,
      score: nextScore,
      isPrivateEntry: nextPrivate,
    });
    const updated = await updateTrackFields(existing.id, {
      status: pushed.status,
      lastChapterRead: pushed.lastChapterRead,
      score: pushed.score,
      isPrivateEntry: pushed.isPrivateEntry,
      pendingSync: false,
      lastSyncedAt: Date.now(),
    });
    return updated ?? existing;
  } catch (error) {
    throw error instanceof Error
      ? error
      : new Error('Saved locally, but remote tracker sync failed.');
  }
}

export async function pullRemoteTrackState(
  sourceId: string,
  mangaId: string,
  trackerId: TrackerId,
): Promise<MangaTrackRecord | null> {
  const existing = await getTrack(sourceId, mangaId, trackerId);
  if (!existing) return null;

  if (trackerId === 'mal') {
    const remote = await fetchMalMangaEntry(existing.remoteId);
    return updateTrackFields(existing.id, {
      totalChapters: remote.totalChapters || existing.totalChapters,
      status: remote.hasExistingEntry ? remote.status : existing.status,
      lastChapterRead: remote.hasExistingEntry
        ? remote.lastChapterRead
        : existing.lastChapterRead,
      score: remote.hasExistingEntry ? remote.score : existing.score,
      pendingSync: false,
      lastSyncedAt: Date.now(),
    });
  }

  const remote = await fetchAnilistMangaEntry(existing.remoteId);
  return updateTrackFields(existing.id, {
    totalChapters: remote.totalChapters || existing.totalChapters,
    status: remote.hasExistingEntry ? remote.status : existing.status,
    lastChapterRead: remote.hasExistingEntry
      ? remote.lastChapterRead
      : existing.lastChapterRead,
    score: remote.hasExistingEntry ? remote.score : existing.score,
    isPrivateEntry: remote.hasExistingEntry
      ? remote.isPrivateEntry
      : existing.isPrivateEntry,
    pendingSync: false,
    lastSyncedAt: Date.now(),
  });
}

export async function syncChapterCompletion(
  sourceId: string,
  mangaId: string,
  completedChapterNumber: number,
): Promise<{ syncedTrackers: TrackerId[]; queuedTrackers: TrackerId[] }> {
  const syncedTrackers: TrackerId[] = [];
  const queuedTrackers: TrackerId[] = [];

  const autoSync = await getSetting<boolean>(TRACKER_AUTO_SYNC_SETTING_KEY, true);
  if (!autoSync) {
    return { syncedTrackers, queuedTrackers };
  }

  const targetProgress = Math.floor(completedChapterNumber);
  if (!Number.isFinite(targetProgress) || targetProgress <= 0) {
    return { syncedTrackers, queuedTrackers };
  }

  // Only touches trackers explicitly linked to this manga (never auto-links!)
  const tracks = await getTracksForManga(sourceId, mangaId);
  if (tracks.length === 0) {
    return { syncedTrackers, queuedTrackers };
  }

  for (const track of tracks) {
    if (targetProgress <= Math.floor(track.lastChapterRead)) {
      continue;
    }

    const auth = await getTrackerAuth(track.trackerId);
    if (!auth) {
      continue;
    }

    let nextStatus = track.status;
    if (track.totalChapters > 0 && targetProgress >= track.totalChapters) {
      nextStatus = 'completed';
    } else if (nextStatus === 'plan_to_read') {
      nextStatus = 'reading';
    }

    try {
      if (track.trackerId === 'mal') {
        const pushed = await updateMalMangaEntry(track.remoteId, {
          status: nextStatus,
          lastChapterRead: targetProgress,
        });
        await updateTrackFields(track.id, {
          status: pushed.status,
          lastChapterRead: pushed.lastChapterRead,
          pendingSync: false,
          lastSyncedAt: Date.now(),
        });
      } else {
        const pushed = await updateAnilistMangaEntry(track.remoteId, {
          status: nextStatus,
          lastChapterRead: targetProgress,
          isPrivateEntry: track.isPrivateEntry,
        });
        await updateTrackFields(track.id, {
          status: pushed.status,
          lastChapterRead: pushed.lastChapterRead,
          isPrivateEntry: pushed.isPrivateEntry,
          pendingSync: false,
          lastSyncedAt: Date.now(),
        });
      }
      syncedTrackers.push(track.trackerId);
    } catch {
      await updateTrackFields(track.id, {
        status: nextStatus,
        lastChapterRead: targetProgress,
        pendingSync: true,
      });
      queuedTrackers.push(track.trackerId);
    }
  }

  return { syncedTrackers, queuedTrackers };
}

export async function flushPendingSyncs(): Promise<void> {
  let pending: MangaTrackRecord[];
  try {
    pending = await getPendingSyncTracks();
  } catch {
    return;
  }

  for (const track of pending) {
    const auth = await getTrackerAuth(track.trackerId);
    if (!auth) continue;

    const parts = splitMangaKey(track.mangaKey);
    if (!parts) continue;

    try {
      if (track.trackerId === 'mal') {
        const pushed = await updateMalMangaEntry(track.remoteId, {
          status: track.status,
          lastChapterRead: track.lastChapterRead,
          score: track.score,
        });
        await updateTrackFields(track.id, {
          status: pushed.status,
          lastChapterRead: pushed.lastChapterRead,
          score: pushed.score,
          pendingSync: false,
          lastSyncedAt: Date.now(),
        });
      } else {
        const pushed = await updateAnilistMangaEntry(track.remoteId, {
          status: track.status,
          lastChapterRead: track.lastChapterRead,
          score: track.score,
          isPrivateEntry: track.isPrivateEntry,
        });
        await updateTrackFields(track.id, {
          status: pushed.status,
          lastChapterRead: pushed.lastChapterRead,
          score: pushed.score,
          isPrivateEntry: pushed.isPrivateEntry,
          pendingSync: false,
          lastSyncedAt: Date.now(),
        });
      }
    } catch {
      // Keep pendingSync = 1 to retry on next launch/sync
    }
  }
}
