import { create } from 'zustand';
import {
  createCategory as createCategoryRepo,
  deleteCategory as deleteCategoryRepo,
  getCategories,
  renameCategory as renameCategoryRepo,
  setMangaCategories,
} from '../db/categoryRepo';
import { makeMangaKey } from '../db/keys';
import {
  getLibraryManga,
  getManga,
  setInLibrary,
  setMangaPrivate,
  setMangaReadingMode,
  upsertManga,
  type UpsertMangaInput,
} from '../db/mangaRepo';
import { getSetting, setSetting } from '../db/settingsRepo';
import type { Category, LibraryManga, ReadingMode } from '../types/manga';
import { useDownloadStore } from './useDownloadStore';
import { useHistoryStore } from './useHistoryStore';
import { onVaultLock, useVaultStore } from './useVaultStore';

const SETTING_LIBRARY_DISPLAY_KEY = 'library.displaySettings';

export type LibraryGridColumns = 2 | 3 | 4;
export type LibraryDisplayMode = 'grid' | 'list';
export type LibrarySortBy =
  | 'alphabetical'
  | 'lastRead'
  | 'dateAdded'
  | 'unreadCount';
export type LibraryFilterStatus = 'all' | 'ongoing' | 'completed';

export interface LibraryDisplaySettings {
  gridColumns: LibraryGridColumns;
  displayMode: LibraryDisplayMode;
  sortBy: LibrarySortBy;
  sortAsc: boolean;
  filterUnreadOnly: boolean;
  filterDownloadedOnly: boolean;
  filterStatus: LibraryFilterStatus;
  filterSourceId: string | null;
  showSourceBadge: boolean;
  showDownloadedBadge: boolean;
  showQuickResume: boolean;
}

export const DEFAULT_LIBRARY_DISPLAY_SETTINGS: LibraryDisplaySettings = {
  gridColumns: 3,
  displayMode: 'grid',
  sortBy: 'lastRead',
  sortAsc: false,
  filterUnreadOnly: false,
  filterDownloadedOnly: false,
  filterStatus: 'all',
  filterSourceId: null,
  showSourceBadge: true,
  showDownloadedBadge: true,
  showQuickResume: true,
};

export interface LibraryStoreState {
  normalManga: LibraryManga[];
  privateManga: LibraryManga[];
  normalCategories: Category[];
  privateCategories: Category[];
  activeCategoryId: string | null;
  privateActiveCategoryId: string | null;
  displaySettings: LibraryDisplaySettings;
  isDisplaySettingsHydrated: boolean;
  loading: boolean;
  error: string | null;

  setActiveCategory: (categoryId: string | null, isPrivate?: boolean) => void;
  loadLibrary: (isPrivate: boolean) => Promise<void>;
  hydrateDisplaySettings: () => Promise<void>;
  updateDisplaySettings: (
    partial: Partial<LibraryDisplaySettings>,
  ) => Promise<void>;
  resetLibraryFilters: () => Promise<void>;
  toggleFavorite: (
    manga: UpsertMangaInput,
    isPrivate?: boolean,
  ) => Promise<LibraryManga | null>;
  moveToVault: (
    sourceId: string,
    mangaId: string,
    isPrivate: boolean,
  ) => Promise<LibraryManga | null>;
  createCategory: (name: string, isPrivate: boolean) => Promise<Category>;
  renameCategory: (
    id: string,
    name: string,
    isPrivate: boolean,
  ) => Promise<Category | null>;
  deleteCategory: (id: string, isPrivate: boolean) => Promise<void>;
  assignCategories: (mangaKey: string, categoryIds: string[]) => Promise<void>;
  setReadingMode: (
    sourceId: string,
    mangaId: string,
    mode: ReadingMode | null,
  ) => Promise<void>;
  clearPrivateData: () => void;
}

export const useLibraryStore = create<LibraryStoreState>((set, get) => ({
  normalManga: [],
  privateManga: [],
  normalCategories: [],
  privateCategories: [],
  activeCategoryId: null,
  privateActiveCategoryId: null,
  displaySettings: { ...DEFAULT_LIBRARY_DISPLAY_SETTINGS },
  isDisplaySettingsHydrated: false,
  loading: false,
  error: null,

  setActiveCategory: (categoryId, isPrivate = false) => {
    if (isPrivate) {
      set({ privateActiveCategoryId: categoryId });
    } else {
      set({ activeCategoryId: categoryId });
    }
  },

  hydrateDisplaySettings: async () => {
    const saved = await getSetting<Partial<LibraryDisplaySettings>>(
      SETTING_LIBRARY_DISPLAY_KEY,
      {},
    );
    set({
      displaySettings: {
        ...DEFAULT_LIBRARY_DISPLAY_SETTINGS,
        ...saved,
      },
      isDisplaySettingsHydrated: true,
    });
  },

  updateDisplaySettings: async (partial) => {
    const next: LibraryDisplaySettings = {
      ...get().displaySettings,
      ...partial,
    };
    set({ displaySettings: next });
    await setSetting(SETTING_LIBRARY_DISPLAY_KEY, next);
  },

  resetLibraryFilters: async () => {
    const next: LibraryDisplaySettings = {
      ...get().displaySettings,
      filterUnreadOnly: false,
      filterDownloadedOnly: false,
      filterStatus: 'all',
      filterSourceId: null,
    };
    set({ displaySettings: next });
    await setSetting(SETTING_LIBRARY_DISPLAY_KEY, next);
  },

  loadLibrary: async (isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      set({
        privateManga: [],
        privateCategories: [],
        privateActiveCategoryId: null,
        loading: false,
      });
      return;
    }

    set({ loading: true, error: null });
    try {
      const [mangaList, categories] = await Promise.all([
        getLibraryManga(isPrivate),
        getCategories(isPrivate),
      ]);

      // Guard against vault locking while SQLite query was in-flight
      if (isPrivate && !useVaultStore.getState().isUnlocked) {
        set({
          privateManga: [],
          privateCategories: [],
          privateActiveCategoryId: null,
          loading: false,
        });
        return;
      }

      if (isPrivate) {
        const activeCat = get().privateActiveCategoryId;
        const stillValid =
          activeCat === null || categories.some((c) => c.id === activeCat);
        set({
          privateManga: mangaList,
          privateCategories: categories,
          privateActiveCategoryId: stillValid ? activeCat : null,
          loading: false,
        });
      } else {
        const activeCat = get().activeCategoryId;
        const stillValid =
          activeCat === null || categories.some((c) => c.id === activeCat);
        set({
          normalManga: mangaList,
          normalCategories: categories,
          activeCategoryId: stillValid ? activeCat : null,
          loading: false,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load library.';
      set({ error: message, loading: false });
    }
  },

  toggleFavorite: async (manga, isPrivate = false) => {
    const rawId = manga.sourceMangaId ?? manga.id;
    if (!rawId) {
      throw new Error('toggleFavorite requires `sourceMangaId` or `id`.');
    }

    const existing = await getManga(manga.sourceId, rawId);
    let updated: LibraryManga | null;

    if (!existing) {
      updated = await upsertManga({
        ...manga,
        inLibrary: true,
        isPrivate,
      });
    } else if (!existing.inLibrary) {
      await upsertManga(manga);
      updated = await setInLibrary(manga.sourceId, rawId, true, isPrivate);
    } else {
      updated = await setInLibrary(manga.sourceId, rawId, false);
    }

    if (updated && (!existing || updated.isPrivate !== existing.isPrivate)) {
      await useDownloadStore
        .getState()
        .syncMangaPrivacy(manga.sourceId, rawId, updated.isPrivate);
    }

    await get().loadLibrary(false);
    if (useVaultStore.getState().isUnlocked) {
      await get().loadLibrary(true);
    }

    return updated;
  },

  moveToVault: async (sourceId, mangaId, isPrivate) => {
    const updated = await setMangaPrivate(sourceId, mangaId, isPrivate);
    await useDownloadStore
      .getState()
      .syncMangaPrivacy(sourceId, mangaId, isPrivate);

    await get().loadLibrary(false);
    await useHistoryStore.getState().loadHistory(false);

    if (useVaultStore.getState().isUnlocked) {
      await Promise.all([
        get().loadLibrary(true),
        useHistoryStore.getState().loadHistory(true),
      ]);
    }

    return updated;
  },

  createCategory: async (name, isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      throw new Error('Cannot create a private category while vault is locked.');
    }
    const created = await createCategoryRepo(name, isPrivate);
    if (isPrivate) {
      set((state) => ({
        privateCategories: [...state.privateCategories, created],
      }));
    } else {
      set((state) => ({
        normalCategories: [...state.normalCategories, created],
      }));
    }
    return created;
  },

  renameCategory: async (id, name, isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return null;
    }
    const updated = await renameCategoryRepo(id, name);
    if (!updated) return null;

    if (isPrivate) {
      set((state) => ({
        privateCategories: state.privateCategories.map((c) =>
          c.id === id ? updated : c,
        ),
      }));
    } else {
      set((state) => ({
        normalCategories: state.normalCategories.map((c) =>
          c.id === id ? updated : c,
        ),
      }));
    }
    return updated;
  },

  deleteCategory: async (id, isPrivate) => {
    if (isPrivate && !useVaultStore.getState().isUnlocked) {
      return;
    }
    await deleteCategoryRepo(id);
    if (isPrivate) {
      set((state) => ({
        privateCategories: state.privateCategories.filter((c) => c.id !== id),
        privateActiveCategoryId:
          state.privateActiveCategoryId === id
            ? null
            : state.privateActiveCategoryId,
        privateManga: state.privateManga.map((m) => ({
          ...m,
          categoryIds: m.categoryIds.filter((cid) => cid !== id),
        })),
      }));
    } else {
      set((state) => ({
        normalCategories: state.normalCategories.filter((c) => c.id !== id),
        activeCategoryId:
          state.activeCategoryId === id ? null : state.activeCategoryId,
        normalManga: state.normalManga.map((m) => ({
          ...m,
          categoryIds: m.categoryIds.filter((cid) => cid !== id),
        })),
      }));
    }
  },

  assignCategories: async (mangaKey, categoryIds) => {
    const validIds = await setMangaCategories(mangaKey, categoryIds);
    set((state) => ({
      normalManga: state.normalManga.map((m) =>
        m.id === mangaKey ? { ...m, categoryIds: validIds } : m,
      ),
      privateManga: state.privateManga.map((m) =>
        m.id === mangaKey ? { ...m, categoryIds: validIds } : m,
      ),
    }));
  },

  setReadingMode: async (sourceId, mangaId, mode) => {
    const mangaKey = makeMangaKey(sourceId, mangaId);
    await setMangaReadingMode(sourceId, mangaKey, mode);
    const nextMode = mode ?? undefined;
    set((state) => ({
      normalManga: state.normalManga.map((m) =>
        m.id === mangaKey ? { ...m, readingMode: nextMode } : m,
      ),
      privateManga: state.privateManga.map((m) =>
        m.id === mangaKey ? { ...m, readingMode: nextMode } : m,
      ),
    }));
  },

  clearPrivateData: () => {
    set({
      privateManga: [],
      privateCategories: [],
      privateActiveCategoryId: null,
    });
  },
}));

// Immediately wipe private library & categories from memory whenever the Private Vault locks
onVaultLock(() => {
  useLibraryStore.getState().clearPrivateData();
});
