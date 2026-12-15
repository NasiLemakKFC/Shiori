import { create } from 'zustand';
import {
  clearHistory,
  deleteHistoryEntry,
  getHistory,
  recordHistory,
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

export interface HistoryStoreState {
  normalHistory: HistoryEntry[];
  privateHistory: HistoryEntry[];
  loading: boolean;
  error: string | null;

  loadHistory: (isPrivate: boolean, limit?: number) => Promise<void>;
  recordProgress: (
    entry: RecordHistoryInput,
    options?: { force?: boolean },
  ) => Promise<HistoryEntry | null>;
  removeEntry: (id: string, isPrivate: boolean) => Promise<void>;
  clearAll: (isPrivate: boolean) => Promise<void>;
  clearPrivateData: () => void;
}

export const useHistoryStore = create<HistoryStoreState>((set) => ({
  normalHistory: [],
  privateHistory: [],
  loading: false,
  error: null,

  loadHistory: async (isPrivate, limit = 100) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      set({ privateHistory: [], loading: false });
      return;
    }

    set({ loading: true, error: null });
    try {
      const entries = await getHistory(isPrivate, limit);
      // Re-check vault lock in case the app backgrounded mid-query
      if (isPrivate && !useVaultStore.getState().isUnlocked) {
        set({ privateHistory: [], loading: false });
        return;
      }
      if (isPrivate) {
        set({ privateHistory: entries, loading: false });
      } else {
        set({ normalHistory: entries, loading: false });
      }
    } catch (err) {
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

    return saved;
  },

  removeEntry: async (id, isPrivate) => {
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
    await clearHistory(isPrivate);
    if (isPrivate) {
      set({ privateHistory: [] });
    } else {
      set({ normalHistory: [] });
    }
  },

  clearPrivateData: () => {
    set({ privateHistory: [] });
  },
}));

// Immediately wipe private history from memory whenever the Private Vault locks
onVaultLock(() => {
  useHistoryStore.getState().clearPrivateData();
});
