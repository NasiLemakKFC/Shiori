import { create } from 'zustand';
import { getSetting, setSetting } from '../db/settingsRepo';
import {
  DEFAULT_READER_SETTINGS,
  type ReaderSettings,
} from '../types/manga';

const SETTING_READER_KEY = 'reader.settings';

export interface SettingsStoreState {
  readerSettings: ReaderSettings;
  isHydrated: boolean;

  hydrate: () => Promise<void>;
  updateReaderSettings: (partial: Partial<ReaderSettings>) => Promise<void>;
  resetReaderSettings: () => Promise<void>;
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  readerSettings: { ...DEFAULT_READER_SETTINGS },
  isHydrated: false,

  hydrate: async () => {
    const saved = await getSetting<Partial<ReaderSettings>>(
      SETTING_READER_KEY,
      {},
    );
    set({
      readerSettings: {
        ...DEFAULT_READER_SETTINGS,
        ...saved,
      },
      isHydrated: true,
    });
  },

  updateReaderSettings: async (partial) => {
    const next: ReaderSettings = {
      ...get().readerSettings,
      ...partial,
    };
    set({ readerSettings: next });
    await setSetting(SETTING_READER_KEY, next);
  },

  resetReaderSettings: async () => {
    const next: ReaderSettings = { ...DEFAULT_READER_SETTINGS };
    set({ readerSettings: next });
    await setSetting(SETTING_READER_KEY, next);
  },
}));
