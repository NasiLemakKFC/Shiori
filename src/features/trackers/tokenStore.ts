import * as SecureStore from 'expo-secure-store';
import type { TrackerAccount, TrackerId } from '../../types/tracker';

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function authStorageKey(trackerId: TrackerId): string {
  return `mihon.tracker.auth.${trackerId}`;
}

function clientIdStorageKey(trackerId: TrackerId): string {
  return `mihon.tracker.clientId.${trackerId}`;
}

export interface StoredTrackerAuth {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number | null;
  clientId?: string;
  username?: string;
  userId?: string;
  avatarUrl?: string;
}

export async function getTrackerAuth(
  trackerId: TrackerId,
): Promise<StoredTrackerAuth | null> {
  try {
    const raw = await SecureStore.getItemAsync(
      authStorageKey(trackerId),
      SECURE_STORE_OPTIONS,
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as StoredTrackerAuth).accessToken === 'string' &&
      (parsed as StoredTrackerAuth).accessToken.length > 0
    ) {
      return parsed as StoredTrackerAuth;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveTrackerAuth(
  trackerId: TrackerId,
  auth: StoredTrackerAuth,
): Promise<void> {
  await SecureStore.setItemAsync(
    authStorageKey(trackerId),
    JSON.stringify(auth),
    SECURE_STORE_OPTIONS,
  );
}

export async function deleteTrackerAuth(trackerId: TrackerId): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(
      authStorageKey(trackerId),
      SECURE_STORE_OPTIONS,
    );
  } catch {
    // Ignore deletion errors if key does not exist
  }
}

export async function getSavedTrackerClientId(
  trackerId: TrackerId,
): Promise<string> {
  try {
    const val = await SecureStore.getItemAsync(
      clientIdStorageKey(trackerId),
      SECURE_STORE_OPTIONS,
    );
    return val ?? '';
  } catch {
    return '';
  }
}

export async function saveTrackerClientId(
  trackerId: TrackerId,
  clientId: string,
): Promise<void> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    try {
      await SecureStore.deleteItemAsync(
        clientIdStorageKey(trackerId),
        SECURE_STORE_OPTIONS,
      );
    } catch {
      // Ignore
    }
    return;
  }
  await SecureStore.setItemAsync(
    clientIdStorageKey(trackerId),
    trimmed,
    SECURE_STORE_OPTIONS,
  );
}

export function authToAccount(
  trackerId: TrackerId,
  auth: StoredTrackerAuth | null,
): TrackerAccount {
  if (!auth) {
    return { trackerId, connected: false };
  }
  return {
    trackerId,
    connected: true,
    username: auth.username,
    userId: auth.userId,
    avatarUrl: auth.avatarUrl,
    expiresAt: auth.expiresAt ?? null,
  };
}
