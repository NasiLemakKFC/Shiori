import { create } from 'zustand';
import { getSetting, setSetting } from '../db/settingsRepo';
import { verifyAndStoreAnilistToken } from '../features/trackers/anilistClient';
import { exchangeMalCode } from '../features/trackers/malClient';
import { TRACKER_AUTO_SYNC_SETTING_KEY } from '../features/trackers/syncService';
import {
  authToAccount,
  deleteTrackerAuth,
  getSavedTrackerClientId,
  getTrackerAuth,
  saveTrackerClientId,
} from '../features/trackers/tokenStore';
import type { TrackerAccount, TrackerId } from '../types/tracker';

export interface TrackerStoreState {
  accounts: Record<TrackerId, TrackerAccount>;
  savedClientIds: Record<TrackerId, string>;
  autoSyncEnabled: boolean;
  isHydrated: boolean;

  hydrate: () => Promise<void>;
  setAutoSyncEnabled: (enabled: boolean) => Promise<void>;
  saveClientId: (trackerId: TrackerId, clientId: string) => Promise<void>;
  completeMalAuth: (
    clientId: string,
    code: string,
    codeVerifier: string,
  ) => Promise<TrackerAccount>;
  completeAnilistAuth: (
    accessToken: string,
    clientId?: string,
  ) => Promise<TrackerAccount>;
  disconnectTracker: (trackerId: TrackerId) => Promise<void>;
}

export const useTrackerStore = create<TrackerStoreState>((set) => ({
  accounts: {
    mal: { trackerId: 'mal', connected: false },
    anilist: { trackerId: 'anilist', connected: false },
  },
  savedClientIds: {
    mal: '',
    anilist: '',
  },
  autoSyncEnabled: true,
  isHydrated: false,

  hydrate: async () => {
    const [malAuth, anilistAuth, malClientId, anilistClientId, autoSync] =
      await Promise.all([
        getTrackerAuth('mal'),
        getTrackerAuth('anilist'),
        getSavedTrackerClientId('mal'),
        getSavedTrackerClientId('anilist'),
        getSetting<boolean>(TRACKER_AUTO_SYNC_SETTING_KEY, true),
      ]);

    set({
      accounts: {
        mal: authToAccount('mal', malAuth),
        anilist: authToAccount('anilist', anilistAuth),
      },
      savedClientIds: {
        mal: malClientId,
        anilist: anilistClientId,
      },
      autoSyncEnabled: autoSync,
      isHydrated: true,
    });
  },

  setAutoSyncEnabled: async (enabled) => {
    set({ autoSyncEnabled: enabled });
    await setSetting(TRACKER_AUTO_SYNC_SETTING_KEY, enabled);
  },

  saveClientId: async (trackerId, clientId) => {
    const trimmed = clientId.trim();
    set((state) => ({
      savedClientIds: {
        ...state.savedClientIds,
        [trackerId]: trimmed,
      },
    }));
    await saveTrackerClientId(trackerId, trimmed);
  },

  completeMalAuth: async (clientId, code, codeVerifier) => {
    const stored = await exchangeMalCode(clientId, code, codeVerifier);
    const account = authToAccount('mal', stored);
    set((state) => ({
      accounts: {
        ...state.accounts,
        mal: account,
      },
      savedClientIds: {
        ...state.savedClientIds,
        mal: clientId.trim(),
      },
    }));
    return account;
  },

  completeAnilistAuth: async (accessToken, clientId) => {
    const stored = await verifyAndStoreAnilistToken(accessToken, clientId);
    const account = authToAccount('anilist', stored);
    set((state) => ({
      accounts: {
        ...state.accounts,
        anilist: account,
      },
      savedClientIds: {
        ...state.savedClientIds,
        anilist: clientId?.trim() || state.savedClientIds.anilist,
      },
    }));
    return account;
  },

  disconnectTracker: async (trackerId) => {
    await deleteTrackerAuth(trackerId);
    set((state) => ({
      accounts: {
        ...state.accounts,
        [trackerId]: { trackerId, connected: false },
      },
    }));
  },
}));
