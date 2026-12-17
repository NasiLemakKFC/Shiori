import { create } from 'zustand';
import {
  clearDownloadsByPrivacy,
  deleteDownloadsForManga,
  getAllDownloads,
  getDownloadedChaptersForManga,
  resetInterruptedDownloads,
  syncDownloadPrivacyForManga,
} from '../db/downloadRepo';
import { extractChapterId, makeChapterKey, makeMangaKey } from '../db/keys';
import {
  cancelChapterDownload,
  deleteChapterFiles,
  enqueueDownload,
  enqueueDownloads,
  getDownloadQueueState,
  pausePrivateDownloadsOnVaultLock,
  pauseQueue as managerPauseQueue,
  reconcileDownloadStorageSizes,
  resumeQueue as managerResumeQueue,
  retryDownload,
  sanitizeDownloadKey,
  seedPendingQueueIds,
  subscribeDownloadEvents,
} from '../features/downloads/downloadManager';
import type {
  DownloadedChapterRecord,
  DownloadedMangaGroup,
  DownloadStorageSummary,
  EnqueueDownloadInput,
} from '../types/download';
import { onVaultLock, useVaultStore } from './useVaultStore';

let didResetInterruptedOnBoot = false;

function buildChapterLookupKey(
  sourceId: string,
  mangaId: string,
  chapterId: string,
): string {
  const mangaKey = makeMangaKey(sourceId, mangaId);
  const rawChapterId = extractChapterId(mangaKey, chapterId);
  return makeChapterKey(sourceId, mangaKey, rawChapterId);
}

export interface DownloadStoreState {
  recordsByChapterKey: Record<string, DownloadedChapterRecord>;
  isPaused: boolean;
  isHydrated: boolean;
  activeDownloadId: string | null;

  hydrate: () => Promise<void>;
  loadPrivateDownloads: () => Promise<void>;
  enqueueChapter: (
    input: EnqueueDownloadInput,
  ) => Promise<DownloadedChapterRecord>;
  enqueueChapters: (
    inputs: EnqueueDownloadInput[],
  ) => Promise<DownloadedChapterRecord[]>;
  pauseQueue: () => void;
  resumeQueue: () => void;
  cancelOrDeleteChapter: (
    sourceId: string,
    mangaId: string,
    chapterId: string,
  ) => Promise<void>;
  deleteMangaDownloads: (sourceId: string, mangaId: string) => Promise<void>;
  clearDownloads: (isPrivate: boolean) => Promise<void>;
  retryChapter: (
    sourceId: string,
    mangaId: string,
    chapterId: string,
  ) => Promise<DownloadedChapterRecord | null>;
  syncMangaPrivacy: (
    sourceId: string,
    mangaId: string,
    isPrivate: boolean,
  ) => Promise<void>;
  clearPrivateData: () => void;
  reconcileStorageSizes: (force?: boolean) => Promise<void>;

  getChapterDownload: (
    sourceId: string,
    mangaId: string,
    chapterId: string,
  ) => DownloadedChapterRecord | null;
  getDownloadedGroups: (isPrivate: boolean) => DownloadedMangaGroup[];
  getActiveQueue: (isPrivate: boolean) => DownloadedChapterRecord[];
  getDownloadedCountForManga: (sourceId: string, mangaId: string) => number;
  getStorageBytesForManga: (sourceId: string, mangaId: string) => number;
  getStorageSummary: (isPrivate: boolean) => DownloadStorageSummary;
}

export const useDownloadStore = create<DownloadStoreState>((set, get) => ({
  recordsByChapterKey: {},
  isPaused: false,
  isHydrated: false,
  activeDownloadId: null,

  hydrate: async () => {
    if (!didResetInterruptedOnBoot) {
      didResetInterruptedOnBoot = true;
      await resetInterruptedDownloads();
    }

    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    const [normalRecords, privateRecords] = await Promise.all([
      getAllDownloads(false),
      vaultUnlocked ? getAllDownloads(true) : Promise.resolve([]),
    ]);

    // Re-check vault lock in case the app backgrounded mid-query
    const allowPrivate = useVaultStore.getState().isUnlocked;
    const merged: Record<string, DownloadedChapterRecord> = {};
    for (const record of normalRecords) {
      merged[record.id] = record;
    }
    if (allowPrivate) {
      for (const record of privateRecords) {
        merged[record.id] = record;
      }
    }

    const queueState = getDownloadQueueState();
    const visibleActiveId =
      queueState.activeDownloadId && merged[queueState.activeDownloadId]
        ? queueState.activeDownloadId
        : null;

    set({
      recordsByChapterKey: merged,
      isPaused: queueState.isPaused,
      activeDownloadId: visibleActiveId,
      isHydrated: true,
    });

    // Re-seed any pending queued records in FIFO order
    const queuedIds = Object.values(merged)
      .filter((r) => r.status === 'queued')
      .sort((a, b) => a.downloadedAt - b.downloadedAt)
      .map((r) => r.id);
    if (queuedIds.length > 0) {
      seedPendingQueueIds(queuedIds);
    }

    // Backfill disk sizes for any pre-existing completed downloads with 0 bytes recorded
    void reconcileDownloadStorageSizes(Object.values(merged), { force: false });
  },

  loadPrivateDownloads: async () => {
    if (!useVaultStore.getState().isUnlocked) {
      get().clearPrivateData();
      return;
    }

    const privateRecords = await getAllDownloads(true);
    if (!useVaultStore.getState().isUnlocked) {
      get().clearPrivateData();
      return;
    }

    set((state) => {
      const next: Record<string, DownloadedChapterRecord> = {};
      for (const [key, record] of Object.entries(state.recordsByChapterKey)) {
        if (!record.isPrivate) {
          next[key] = record;
        }
      }
      for (const record of privateRecords) {
        next[record.id] = record;
      }
      return { recordsByChapterKey: next };
    });

    const privateQueuedIds = privateRecords
      .filter((r) => r.status === 'queued')
      .sort((a, b) => a.downloadedAt - b.downloadedAt)
      .map((r) => r.id);
    if (privateQueuedIds.length > 0) {
      seedPendingQueueIds(privateQueuedIds);
    }

    // Backfill disk sizes for any pre-existing private completed downloads with 0 bytes
    void reconcileDownloadStorageSizes(privateRecords, { force: false });
  },

  enqueueChapter: async (input) => {
    const saved = await enqueueDownload(input);
    if (!saved.isPrivate || useVaultStore.getState().isUnlocked) {
      set((state) => ({
        recordsByChapterKey: {
          ...state.recordsByChapterKey,
          [saved.id]: saved,
        },
      }));
    }
    return saved;
  },

  enqueueChapters: async (inputs) => {
    const savedList = await enqueueDownloads(inputs);
    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    set((state) => {
      const next = { ...state.recordsByChapterKey };
      for (const saved of savedList) {
        if (!saved.isPrivate || vaultUnlocked) {
          next[saved.id] = saved;
        }
      }
      return { recordsByChapterKey: next };
    });
    return savedList;
  },

  pauseQueue: () => {
    managerPauseQueue();
    set({ isPaused: true });
  },

  resumeQueue: () => {
    const { recordsByChapterKey } = get();
    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    const queuedIds = Object.values(recordsByChapterKey)
      .filter((r) => r.status === 'queued' && (!r.isPrivate || vaultUnlocked))
      .sort((a, b) => a.downloadedAt - b.downloadedAt)
      .map((r) => r.id);

    set({ isPaused: false });
    managerResumeQueue();
    if (queuedIds.length > 0) {
      seedPendingQueueIds(queuedIds);
    }
  },

  cancelOrDeleteChapter: async (sourceId, mangaId, chapterId) => {
    const id = buildChapterLookupKey(sourceId, mangaId, chapterId);
    await cancelChapterDownload(id);
    set((state) => {
      if (!(id in state.recordsByChapterKey)) {
        return state;
      }
      const next = { ...state.recordsByChapterKey };
      delete next[id];
      return {
        recordsByChapterKey: next,
        activeDownloadId:
          state.activeDownloadId === id ? null : state.activeDownloadId,
      };
    });
  },

  deleteMangaDownloads: async (sourceId, mangaId) => {
    const mangaKey = makeMangaKey(sourceId, mangaId);
    const existing = await getDownloadedChaptersForManga(sourceId, mangaId);

    for (const record of existing) {
      if (record.status === 'downloading' || record.status === 'queued') {
        await cancelChapterDownload(record.id);
      }
    }

    const removed = await deleteDownloadsForManga(sourceId, mangaId);
    const dirsToDelete = new Set<string>();
    for (const record of [...existing, ...removed]) {
      dirsToDelete.add(sanitizeDownloadKey(record.id));
      if (record.localDir) {
        dirsToDelete.add(record.localDir);
      }
    }
    await Promise.all(
      Array.from(dirsToDelete).map((dir) => deleteChapterFiles(dir)),
    );

    set((state) => {
      const next: Record<string, DownloadedChapterRecord> = {};
      let nextActiveId = state.activeDownloadId;
      for (const [key, record] of Object.entries(state.recordsByChapterKey)) {
        if (record.mangaKey === mangaKey) {
          if (nextActiveId === key) {
            nextActiveId = null;
          }
          continue;
        }
        next[key] = record;
      }
      return {
        recordsByChapterKey: next,
        activeDownloadId: nextActiveId,
      };
    });
  },

  clearDownloads: async (isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return;
    }

    const existing = await getAllDownloads(isPrivate);
    for (const record of existing) {
      if (record.status === 'downloading' || record.status === 'queued') {
        await cancelChapterDownload(record.id);
      }
    }

    const removed = await clearDownloadsByPrivacy(isPrivate);
    const dirsToDelete = new Set<string>();
    for (const record of [...existing, ...removed]) {
      dirsToDelete.add(sanitizeDownloadKey(record.id));
      if (record.localDir) {
        dirsToDelete.add(record.localDir);
      }
    }
    await Promise.all(
      Array.from(dirsToDelete).map((dir) => deleteChapterFiles(dir)),
    );

    set((state) => {
      const next: Record<string, DownloadedChapterRecord> = {};
      let nextActiveId = state.activeDownloadId;
      for (const [key, record] of Object.entries(state.recordsByChapterKey)) {
        if (record.isPrivate === isPrivate) {
          if (nextActiveId === key) {
            nextActiveId = null;
          }
          continue;
        }
        next[key] = record;
      }
      return {
        recordsByChapterKey: next,
        activeDownloadId: nextActiveId,
      };
    });
  },

  retryChapter: async (sourceId, mangaId, chapterId) => {
    const id = buildChapterLookupKey(sourceId, mangaId, chapterId);
    const updated = await retryDownload(id);
    if (updated && (!updated.isPrivate || useVaultStore.getState().isUnlocked)) {
      set((state) => ({
        recordsByChapterKey: {
          ...state.recordsByChapterKey,
          [updated.id]: updated,
        },
      }));
    }
    return updated;
  },

  syncMangaPrivacy: async (sourceId, mangaId, isPrivate) => {
    const mangaKey = makeMangaKey(sourceId, mangaId);
    await syncDownloadPrivacyForManga(mangaKey, isPrivate);

    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    set((state) => {
      const next: Record<string, DownloadedChapterRecord> = {};
      const privateIdsToPause = new Set<string>();
      let nextActiveId = state.activeDownloadId;

      for (const [key, record] of Object.entries(state.recordsByChapterKey)) {
        if (record.mangaKey === mangaKey) {
          if (isPrivate && !vaultUnlocked) {
            privateIdsToPause.add(key);
            if (nextActiveId === key) {
              nextActiveId = null;
            }
            continue;
          }
          next[key] = { ...record, isPrivate, updatedAt: Date.now() };
        } else {
          next[key] = record;
        }
      }

      if (privateIdsToPause.size > 0) {
        pausePrivateDownloadsOnVaultLock(privateIdsToPause);
      }

      return {
        recordsByChapterKey: next,
        activeDownloadId: nextActiveId,
      };
    });
  },

  clearPrivateData: () => {
    const { recordsByChapterKey, activeDownloadId } = get();
    const privateIds = new Set<string>();
    const next: Record<string, DownloadedChapterRecord> = {};

    for (const [key, record] of Object.entries(recordsByChapterKey)) {
      if (record.isPrivate) {
        privateIds.add(key);
      } else {
        next[key] = record;
      }
    }

    pausePrivateDownloadsOnVaultLock(privateIds);

    set({
      recordsByChapterKey: next,
      activeDownloadId:
        activeDownloadId && privateIds.has(activeDownloadId)
          ? null
          : activeDownloadId,
    });
  },

  reconcileStorageSizes: async (force = false) => {
    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    const records = Object.values(get().recordsByChapterKey).filter(
      (record) => !record.isPrivate || vaultUnlocked,
    );
    await reconcileDownloadStorageSizes(records, { force });
  },

  getChapterDownload: (sourceId, mangaId, chapterId) => {
    const id = buildChapterLookupKey(sourceId, mangaId, chapterId);
    const record = get().recordsByChapterKey[id] ?? null;
    if (!record) {
      return null;
    }
    if (record.isPrivate && !useVaultStore.getState().isUnlocked) {
      return null;
    }
    return record;
  },

  getDownloadedGroups: (isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return [];
    }

    const groupsMap = new Map<string, DownloadedMangaGroup>();
    for (const record of Object.values(get().recordsByChapterKey)) {
      if (record.isPrivate !== isPrivate || record.status !== 'completed') {
        continue;
      }

      const existing = groupsMap.get(record.mangaKey);
      if (existing) {
        existing.chapters.push(record);
        existing.chapterCount += 1;
        existing.totalBytes += record.totalBytes;
        if (record.downloadedAt > existing.latestDownloadedAt) {
          existing.latestDownloadedAt = record.downloadedAt;
        }
        if (!existing.mangaCoverUrl && record.mangaCoverUrl) {
          existing.mangaCoverUrl = record.mangaCoverUrl;
        }
      } else {
        groupsMap.set(record.mangaKey, {
          mangaKey: record.mangaKey,
          sourceId: record.sourceId,
          sourceMangaId: record.sourceMangaId,
          mangaTitle: record.mangaTitle,
          mangaCoverUrl: record.mangaCoverUrl,
          isPrivate: record.isPrivate,
          chapterCount: 1,
          totalBytes: record.totalBytes,
          latestDownloadedAt: record.downloadedAt,
          chapters: [record],
        });
      }
    }

    const groups = Array.from(groupsMap.values());
    for (const group of groups) {
      group.chapters.sort(
        (a, b) =>
          b.chapterNumber - a.chapterNumber || b.downloadedAt - a.downloadedAt,
      );
    }

    groups.sort(
      (a, b) =>
        b.latestDownloadedAt - a.latestDownloadedAt ||
        a.mangaTitle.localeCompare(b.mangaTitle),
    );

    return groups;
  },

  getActiveQueue: (isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return [];
    }

    const statusRank: Record<DownloadedChapterRecord['status'], number> = {
      downloading: 0,
      queued: 1,
      failed: 2,
      completed: 3,
    };

    return Object.values(get().recordsByChapterKey)
      .filter(
        (record) =>
          record.isPrivate === isPrivate &&
          (record.status === 'downloading' ||
            record.status === 'queued' ||
            record.status === 'failed'),
      )
      .sort((a, b) => {
        const rankDiff = statusRank[a.status] - statusRank[b.status];
        if (rankDiff !== 0) {
          return rankDiff;
        }
        if (a.status === 'failed') {
          return b.updatedAt - a.updatedAt;
        }
        return a.downloadedAt - b.downloadedAt;
      });
  },

  getDownloadedCountForManga: (sourceId, mangaId) => {
    const mangaKey = makeMangaKey(sourceId, mangaId);
    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    let count = 0;
    for (const record of Object.values(get().recordsByChapterKey)) {
      if (record.mangaKey !== mangaKey || record.status !== 'completed') {
        continue;
      }
      if (record.isPrivate && !vaultUnlocked) {
        continue;
      }
      count += 1;
    }
    return count;
  },

  getStorageBytesForManga: (sourceId, mangaId) => {
    const mangaKey = makeMangaKey(sourceId, mangaId);
    const vaultUnlocked = useVaultStore.getState().isUnlocked;
    let total = 0;
    for (const record of Object.values(get().recordsByChapterKey)) {
      if (record.mangaKey !== mangaKey || record.status !== 'completed') {
        continue;
      }
      if (record.isPrivate && !vaultUnlocked) {
        continue;
      }
      total += Math.max(0, record.totalBytes);
    }
    return total;
  },

  getStorageSummary: (isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return {
        completedBytes: 0,
        pendingBytes: 0,
        totalBytes: 0,
        completedChapterCount: 0,
        seriesCount: 0,
        averageBytesPerChapter: 0,
      };
    }

    let completedBytes = 0;
    let pendingBytes = 0;
    let completedChapterCount = 0;
    const seriesKeys = new Set<string>();

    for (const record of Object.values(get().recordsByChapterKey)) {
      if (record.isPrivate !== isPrivate) {
        continue;
      }
      const bytes = Math.max(0, record.totalBytes);
      if (record.status === 'completed') {
        completedBytes += bytes;
        completedChapterCount += 1;
        seriesKeys.add(record.mangaKey);
      } else {
        pendingBytes += bytes;
      }
    }

    return {
      completedBytes,
      pendingBytes,
      totalBytes: completedBytes + pendingBytes,
      completedChapterCount,
      seriesCount: seriesKeys.size,
      averageBytesPerChapter:
        completedChapterCount > 0
          ? Math.round(completedBytes / completedChapterCount)
          : 0,
    };
  },
}));

// Keep Zustand store synchronized with live downloadManager progress & queue events
subscribeDownloadEvents((event) => {
  if (event.type === 'record_updated') {
    const { record } = event;
    if (record.isPrivate && !useVaultStore.getState().isUnlocked) {
      return;
    }
    useDownloadStore.setState((state) => ({
      recordsByChapterKey: {
        ...state.recordsByChapterKey,
        [record.id]: record,
      },
    }));
    return;
  }

  if (event.type === 'record_deleted') {
    useDownloadStore.setState((state) => {
      if (!(event.id in state.recordsByChapterKey)) {
        return state;
      }
      const next = { ...state.recordsByChapterKey };
      delete next[event.id];
      return {
        recordsByChapterKey: next,
        activeDownloadId:
          state.activeDownloadId === event.id ? null : state.activeDownloadId,
      };
    });
    return;
  }

  if (event.type === 'queue_state') {
    useDownloadStore.setState((state) => {
      const vaultUnlocked = useVaultStore.getState().isUnlocked;
      const activeRec = event.activeDownloadId
        ? state.recordsByChapterKey[event.activeDownloadId]
        : null;
      const visibleActiveId =
        event.activeDownloadId &&
        activeRec &&
        (!activeRec.isPrivate || vaultUnlocked)
          ? event.activeDownloadId
          : null;
      return {
        isPaused: event.isPaused,
        activeDownloadId: visibleActiveId,
      };
    });
  }
});

// Immediately purge private download metadata from memory whenever the Private Vault locks
onVaultLock(() => {
  useDownloadStore.getState().clearPrivateData();
});

// Auto-load private downloads into memory whenever the Private Vault transitions to unlocked
let prevVaultUnlocked = useVaultStore.getState().isUnlocked;
useVaultStore.subscribe((vaultState) => {
  if (vaultState.isUnlocked && !prevVaultUnlocked) {
    prevVaultUnlocked = true;
    void useDownloadStore.getState().loadPrivateDownloads();
  } else if (!vaultState.isUnlocked && prevVaultUnlocked) {
    prevVaultUnlocked = false;
  }
});
