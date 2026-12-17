import { create } from 'zustand';
import {
  clearHistory,
  deleteHistoryEntry,
  getHistory,
  recordHistory,
  recordHistorySync,
  type RecordHistoryInput,
} from '../db/historyRepo';
import { extractSourceMangaId } from '../db/keys';
import type { HistoryEntry } from '../types/manga';
import { useSettingsStore } from './useSettingsStore';
import { onVaultLock, useVaultStore } from './useVaultStore';

function isSameMangaHistoryEntry(
  item: HistoryEntry,
  target: HistoryEntry,
): boolean {
  if (item.id === target.id || item.mangaId === target.mangaId) {
    return true;
  }
  return (
    item.sourceId === target.sourceId &&
    extractSourceMangaId(item.sourceId, item.mangaId) ===
      extractSourceMangaId(target.sourceId, target.mangaId)
  );
}

// Monotonic sequence counters per privacy scope so stale async `loadHistory`
// calls can never clobber fresher writes or mutations.
let normalScopeSeq = 0;
let privateScopeSeq = 0;

function bumpScopeSeq(isPrivate: boolean): number {
  if (isPrivate) {
    privateScopeSeq += 1;
    return privateScopeSeq;
  }
  normalScopeSeq += 1;
  return normalScopeSeq;
}

function getScopeSeq(isPrivate: boolean): number {
  return isPrivate ? privateScopeSeq : normalScopeSeq;
}

export interface HistoryStoreState {
  normalHistory: HistoryEntry[];
  privateHistory: HistoryEntry[];
  loading: boolean;
  error: string | null;

  hydrate: () => Promise<void>;
  loadHistory: (isPrivate: boolean, limit?: number) => Promise<void>;
  recordProgress: (
    entry: RecordHistoryInput,
    options?: { force?: boolean },
  ) => Promise<HistoryEntry | null>;
  recordProgressSync: (
    entry: RecordHistoryInput,
    options?: { force?: boolean; markRead?: boolean },
  ) => HistoryEntry | null;
  removeEntry: (id: string, isPrivate: boolean) => Promise<void>;
  clearAll: (isPrivate: boolean) => Promise<void>;
  clearPrivateData: () => void;
}

export const useHistoryStore = create<HistoryStoreState>((set, get) => {
  const applySavedEntry = (saved: HistoryEntry) => {
    bumpScopeSeq(false);
    bumpScopeSeq(true);

    if (saved.isPrivate) {
      if (useVaultStore.getState().isUnlocked) {
        set((state) => ({
          privateHistory: [
            saved,
            ...state.privateHistory.filter(
              (item) => !isSameMangaHistoryEntry(item, saved),
            ),
          ],
          // Ensure this manga never remains in normalHistory
          normalHistory: state.normalHistory.filter(
            (item) => !isSameMangaHistoryEntry(item, saved),
          ),
        }));
      } else {
        set((state) => ({
          normalHistory: state.normalHistory.filter(
            (item) => !isSameMangaHistoryEntry(item, saved),
          ),
        }));
      }
    } else {
      set((state) => ({
        normalHistory: [
          saved,
          ...state.normalHistory.filter(
            (item) => !isSameMangaHistoryEntry(item, saved),
          ),
        ],
        privateHistory: state.privateHistory.filter(
          (item) => !isSameMangaHistoryEntry(item, saved),
        ),
      }));
    }
  };

  return {
    normalHistory: [],
    privateHistory: [],
    loading: false,
    error: null,

    hydrate: async () => {
      await get().loadHistory(false);
      if (useVaultStore.getState().isUnlocked) {
        await get().loadHistory(true);
      }
    },

    loadHistory: async (isPrivate, limit = 100) => {
      if (isPrivate && !useVaultStore.getState().isUnlocked) {
        bumpScopeSeq(true);
        set({ privateHistory: [], loading: false });
        return;
      }

      const seq = bumpScopeSeq(isPrivate);
      set({ loading: true, error: null });
      try {
        const entries = await getHistory(isPrivate, limit);
        // Re-check vault lock in case the app backgrounded mid-query
        if (isPrivate && !useVaultStore.getState().isUnlocked) {
          set({ privateHistory: [], loading: false });
          return;
        }
        // Discard stale response if a newer write/load occurred while awaiting SQLite
        if (seq !== getScopeSeq(isPrivate)) {
          set({ loading: false });
          return;
        }
        if (isPrivate) {
          set({ privateHistory: entries, loading: false });
        } else {
          set({ normalHistory: entries, loading: false });
        }
      } catch (err) {
        if (seq !== getScopeSeq(isPrivate)) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to load reading history.';
        set({ error: message, loading: false });
      }
    },

    recordProgress: async (entry, options) => {
      const incognito = useSettingsStore.getState().readerSettings.incognitoMode;
      if (incognito && !options?.force) {
        return null;
      }

      const saved = await recordHistory(entry);
      applySavedEntry(saved);
      return saved;
    },

    recordProgressSync: (entry, options) => {
      const incognito = useSettingsStore.getState().readerSettings.incognitoMode;
      if (incognito && !options?.force) {
        return null;
      }

      const saved = recordHistorySync(entry, { markRead: options?.markRead });
      if (saved) {
        applySavedEntry(saved);
        return saved;
      }

      // Fallback to async persistence if DB wasn't ready for a synchronous write
      void get()
        .recordProgress(entry, { force: options?.force })
        .catch(() => {});
      return null;
    },

    removeEntry: async (id, isPrivate) => {
      bumpScopeSeq(isPrivate);
      await deleteHistoryEntry(id);
      if (isPrivate) {
        set((state) => ({
          privateHistory: state.privateHistory.filter((item) => item.id !== id),
        }));
      } else {
        set((state) => ({
          normalHistory: state.normalHistory.filter((item) => item.id !== id),
        }));
      }
    },

    clearAll: async (isPrivate) => {
      if (isPrivate && !useVaultStore.getState().isUnlocked) {
        return;
      }
      bumpScopeSeq(isPrivate);
      await clearHistory(isPrivate);
      if (isPrivate) {
        set({ privateHistory: [] });
      } else {
        set({ normalHistory: [] });
      }
    },

    clearPrivateData: () => {
      bumpScopeSeq(true);
      set({ privateHistory: [] });
    },
  };
});

// Immediately wipe private history from memory whenever the Private Vault locks
onVaultLock(() => {
  useHistoryStore.getState().clearPrivateData();
});
