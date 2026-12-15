import { create } from 'zustand';
import { getSetting, setSetting } from '../db/settingsRepo';

const SETTING_BROWSE_PREFS_KEY = 'browse.prefs';
const MAX_RECENT_SEARCHES = 10;

interface PersistedBrowsePrefs {
  recentSearches: string[];
  pinnedSourceIds: string[];
  sourceOrder: string[];
}

const DEFAULT_BROWSE_PREFS: PersistedBrowsePrefs = {
  recentSearches: [],
  pinnedSourceIds: [],
  sourceOrder: [],
};

export interface BrowsePrefsStoreState {
  recentSearches: string[];
  pinnedSourceIds: string[];
  sourceOrder: string[];
  isHydrated: boolean;

  hydrate: () => Promise<void>;
  addRecentSearch: (q: string) => Promise<void>;
  removeRecentSearch: (q: string) => Promise<void>;
  clearRecentSearches: () => Promise<void>;
  togglePinSource: (sourceId: string) => Promise<void>;
  moveSource: (
    sourceId: string,
    direction: 'up' | 'down',
    allSourceIds?: string[],
  ) => Promise<void>;
  setSourceOrder: (order: string[]) => Promise<void>;
}

async function persistBrowsePrefs(state: PersistedBrowsePrefs): Promise<void> {
  await setSetting<PersistedBrowsePrefs>(SETTING_BROWSE_PREFS_KEY, {
    recentSearches: state.recentSearches,
    pinnedSourceIds: state.pinnedSourceIds,
    sourceOrder: state.sourceOrder,
  });
}

export const useBrowsePrefsStore = create<BrowsePrefsStoreState>((set, get) => ({
  ...DEFAULT_BROWSE_PREFS,
  isHydrated: false,

  hydrate: async () => {
    const saved = await getSetting<Partial<PersistedBrowsePrefs>>(
      SETTING_BROWSE_PREFS_KEY,
      {},
    );
    set({
      recentSearches: Array.isArray(saved.recentSearches)
        ? saved.recentSearches.slice(0, MAX_RECENT_SEARCHES)
        : [],
      pinnedSourceIds: Array.isArray(saved.pinnedSourceIds)
        ? saved.pinnedSourceIds
        : [],
      sourceOrder: Array.isArray(saved.sourceOrder) ? saved.sourceOrder : [],
      isHydrated: true,
    });
  },

  addRecentSearch: async (q) => {
    const trimmed = q.trim();
    if (!trimmed) return;

    const lower = trimmed.toLowerCase();
    const deduped = get().recentSearches.filter(
      (item) => item.toLowerCase() !== lower,
    );
    const next = [trimmed, ...deduped].slice(0, MAX_RECENT_SEARCHES);

    set({ recentSearches: next });
    await persistBrowsePrefs({
      recentSearches: next,
      pinnedSourceIds: get().pinnedSourceIds,
      sourceOrder: get().sourceOrder,
    });
  },

  removeRecentSearch: async (q) => {
    const lower = q.trim().toLowerCase();
    const next = get().recentSearches.filter(
      (item) => item.toLowerCase() !== lower,
    );

    set({ recentSearches: next });
    await persistBrowsePrefs({
      recentSearches: next,
      pinnedSourceIds: get().pinnedSourceIds,
      sourceOrder: get().sourceOrder,
    });
  },

  clearRecentSearches: async () => {
    set({ recentSearches: [] });
    await persistBrowsePrefs({
      recentSearches: [],
      pinnedSourceIds: get().pinnedSourceIds,
      sourceOrder: get().sourceOrder,
    });
  },

  togglePinSource: async (sourceId) => {
    const current = get().pinnedSourceIds;
    const isPinned = current.includes(sourceId);
    const next = isPinned
      ? current.filter((id) => id !== sourceId)
      : [...current, sourceId];

    set({ pinnedSourceIds: next });
    await persistBrowsePrefs({
      recentSearches: get().recentSearches,
      pinnedSourceIds: next,
      sourceOrder: get().sourceOrder,
    });
  },

  moveSource: async (sourceId, direction, allSourceIds) => {
    // Seed order with any missing source IDs if provided so up/down works on first reorder
    const baseOrder = [...get().sourceOrder];
    if (allSourceIds && allSourceIds.length > 0) {
      for (const id of allSourceIds) {
        if (!baseOrder.includes(id)) {
          baseOrder.push(id);
        }
      }
    }

    let idx = baseOrder.indexOf(sourceId);
    if (idx === -1) {
      if (direction === 'up') {
        baseOrder.unshift(sourceId);
      } else {
        baseOrder.push(sourceId);
      }
      set({ sourceOrder: baseOrder });
      await persistBrowsePrefs({
        recentSearches: get().recentSearches,
        pinnedSourceIds: get().pinnedSourceIds,
        sourceOrder: baseOrder,
      });
      return;
    }

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= baseOrder.length) {
      return;
    }

    const next = [...baseOrder];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);

    set({ sourceOrder: next });
    await persistBrowsePrefs({
      recentSearches: get().recentSearches,
      pinnedSourceIds: get().pinnedSourceIds,
      sourceOrder: next,
    });
  },

  setSourceOrder: async (order) => {
    const deduped = Array.from(new Set(order));
    set({ sourceOrder: deduped });
    await persistBrowsePrefs({
      recentSearches: get().recentSearches,
      pinnedSourceIds: get().pinnedSourceIds,
      sourceOrder: deduped,
    });
  },
}));
