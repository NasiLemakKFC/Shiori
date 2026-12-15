import * as LocalAuthentication from 'expo-local-authentication';
import { create } from 'zustand';
import { getSetting, setSetting } from '../db/settingsRepo';
import {
  getStoredPinLength,
  hasStoredPin,
  isValidPin,
  savePin,
  verifyPin,
} from '../features/vault/pinCrypto';

export type VaultAuthModalMode = 'unlock' | 'setup' | 'change';
export type BiometricKind = 'faceid' | 'touchid' | 'biometrics' | 'none';

const SETTING_BIOMETRICS_ENABLED = 'vault.biometricsEnabled';
const SETTING_AUTO_LOCK_TIMEOUT = 'vault.autoLockTimeoutSeconds';
const SETTING_HIDE_IN_RECENTS = 'vault.hidePrivateInRecents';

type VaultLockListener = () => void;
const vaultLockListeners = new Set<VaultLockListener>();

/**
 * Registers a synchronous callback invoked immediately whenever the Private
 * Vault locks so dependent stores can purge private data from RAM without
 * introducing circular imports.
 */
export function onVaultLock(listener: VaultLockListener): () => void {
  vaultLockListeners.add(listener);
  return () => {
    vaultLockListeners.delete(listener);
  };
}

function notifyVaultLockListeners(): void {
  vaultLockListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never allow one listener failure to stop remaining memory wipes
    }
  });
}

export interface VaultStoreState {
  /** In-memory unlocked session flag; immediately resets on lock or background */
  isUnlocked: boolean;
  /** Whether a 4–6 digit PIN hash has been saved in SecureStore */
  isPinConfigured: boolean;
  /** Length of the configured PIN (4..6) for auto-submit unlock UX */
  pinLength: number;
  /** True if hardware supports biometrics AND user has enrolled Face ID / Touch ID */
  biometricsAvailable: boolean;
  /** User preference to allow Face ID / Touch ID unlock */
  biometricsEnabled: boolean;
  /** Detected biometric modality for labeling UI buttons */
  biometricType: BiometricKind;
  /** True while the native Face ID / Touch ID system sheet is active */
  isAuthenticatingBiometrics: boolean;
  /** Unix ms timestamp until which trailing iOS `inactive` events from biometrics are ignored */
  biometricsGraceUntil: number;
  /** Controls visibility of VaultAuthModal */
  authModalVisible: boolean;
  /** Current flow displayed inside VaultAuthModal */
  authModalMode: VaultAuthModalMode;
  /** Seconds before auto-locking on background (0 = immediate on background/inactive) */
  autoLockTimeoutSeconds: number;
  /** Hide private vault UI when app enters iOS app switcher */
  hidePrivateInRecents: boolean;
  /** Unix ms timestamp of last successful unlock */
  lastUnlockedAt: number | null;
  /** True after initial hydrate() completes */
  isHydrated: boolean;

  hydrate: () => Promise<void>;
  openAuthModal: (mode?: VaultAuthModalMode) => void;
  closeAuthModal: () => void;
  unlockWithBiometrics: () => Promise<boolean>;
  unlockWithPin: (pin: string) => Promise<boolean>;
  setupPin: (pin: string) => Promise<boolean>;
  changePin: (oldPin: string, newPin: string) => Promise<boolean>;
  setBiometricsEnabled: (enabled: boolean) => Promise<void>;
  setAutoLockTimeoutSeconds: (seconds: number) => Promise<void>;
  setHidePrivateInRecents: (hide: boolean) => Promise<void>;
  clearBiometricsGrace: () => void;
  lock: () => void;
}

async function detectBiometrics(): Promise<{
  available: boolean;
  kind: BiometricKind;
}> {
  try {
    const [hasHardware, isEnrolled, supportedTypes] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);

    const available = hasHardware && isEnrolled;
    if (!available) {
      return { available: false, kind: 'none' };
    }

    if (
      supportedTypes.includes(
        LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION,
      )
    ) {
      return { available: true, kind: 'faceid' };
    }
    if (
      supportedTypes.includes(
        LocalAuthentication.AuthenticationType.FINGERPRINT,
      )
    ) {
      return { available: true, kind: 'touchid' };
    }
    return { available: true, kind: 'biometrics' };
  } catch {
    return { available: false, kind: 'none' };
  }
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  isUnlocked: false,
  isPinConfigured: false,
  pinLength: 4,
  biometricsAvailable: false,
  biometricsEnabled: true,
  biometricType: 'none',
  isAuthenticatingBiometrics: false,
  biometricsGraceUntil: 0,
  authModalVisible: false,
  authModalMode: 'unlock',
  autoLockTimeoutSeconds: 0,
  hidePrivateInRecents: true,
  lastUnlockedAt: null,
  isHydrated: false,

  hydrate: async () => {
    const [
      pinConfigured,
      storedLength,
      bio,
      biometricsEnabled,
      autoLockTimeoutSeconds,
      hidePrivateInRecents,
    ] = await Promise.all([
      hasStoredPin(),
      getStoredPinLength(),
      detectBiometrics(),
      getSetting<boolean>(SETTING_BIOMETRICS_ENABLED, true),
      getSetting<number>(SETTING_AUTO_LOCK_TIMEOUT, 0),
      getSetting<boolean>(SETTING_HIDE_IN_RECENTS, true),
    ]);

    set({
      isPinConfigured: pinConfigured,
      pinLength: storedLength ?? 4,
      biometricsAvailable: bio.available,
      biometricType: bio.kind,
      biometricsEnabled,
      autoLockTimeoutSeconds,
      hidePrivateInRecents,
      isHydrated: true,
    });
  },

  openAuthModal: (mode) => {
    const { isPinConfigured } = get();
    const resolvedMode: VaultAuthModalMode =
      mode ?? (isPinConfigured ? 'unlock' : 'setup');
    set({
      authModalVisible: true,
      authModalMode: resolvedMode,
    });
  },

  closeAuthModal: () => {
    set({ authModalVisible: false });
  },

  unlockWithBiometrics: async () => {
    const {
      biometricsAvailable,
      biometricsEnabled,
      isPinConfigured,
      isAuthenticatingBiometrics,
    } = get();
    if (
      !biometricsAvailable ||
      !biometricsEnabled ||
      !isPinConfigured ||
      isAuthenticatingBiometrics
    ) {
      return false;
    }

    const BIOMETRICS_GRACE_MS = 700;
    set({ isAuthenticatingBiometrics: true });

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Private Vault',
        cancelLabel: 'Use PIN',
        disableDeviceFallback: true,
      });

      if (result.success) {
        set({
          isUnlocked: true,
          lastUnlockedAt: Date.now(),
          authModalVisible: false,
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
        });
        return true;
      }

      set({
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
      });
      return false;
    } catch {
      set({
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
      });
      return false;
    }
  },

  unlockWithPin: async (pin) => {
    if (!isValidPin(pin)) {
      return false;
    }
    const ok = await verifyPin(pin);
    if (ok) {
      set({
        isUnlocked: true,
        lastUnlockedAt: Date.now(),
        authModalVisible: false,
      });
    }
    return ok;
  },

  setupPin: async (pin) => {
    if (!isValidPin(pin)) {
      return false;
    }
    await savePin(pin);
    set({
      isPinConfigured: true,
      pinLength: pin.length,
      isUnlocked: true,
      lastUnlockedAt: Date.now(),
      authModalVisible: false,
    });
    return true;
  },

  changePin: async (oldPin, newPin) => {
    if (!isValidPin(oldPin) || !isValidPin(newPin)) {
      return false;
    }
    const verified = await verifyPin(oldPin);
    if (!verified) {
      return false;
    }
    await savePin(newPin);
    set({
      isPinConfigured: true,
      pinLength: newPin.length,
      authModalVisible: false,
    });
    return true;
  },

  setBiometricsEnabled: async (enabled) => {
    set({ biometricsEnabled: enabled });
    await setSetting(SETTING_BIOMETRICS_ENABLED, enabled);
  },

  setAutoLockTimeoutSeconds: async (seconds) => {
    const normalized = Math.max(0, Math.floor(seconds));
    set({ autoLockTimeoutSeconds: normalized });
    await setSetting(SETTING_AUTO_LOCK_TIMEOUT, normalized);
  },

  setHidePrivateInRecents: async (hide) => {
    set({ hidePrivateInRecents: hide });
    await setSetting(SETTING_HIDE_IN_RECENTS, hide);
  },

  clearBiometricsGrace: () => {
    if (get().biometricsGraceUntil !== 0) {
      set({ biometricsGraceUntil: 0 });
    }
  },

  lock: () => {
    set({
      isUnlocked: false,
      lastUnlockedAt: null,
      biometricsGraceUntil: 0,
    });
    notifyVaultLockListeners();
  },
}));
