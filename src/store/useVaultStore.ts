import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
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

export interface BiometricToggleResult {
  ok: boolean;
  isExpoGoLimitation?: boolean;
  cancelled?: boolean;
  message?: string;
}

export const EXPO_GO_FACE_ID_MESSAGE =
  'Apple restricts Face ID inside Expo Go on iOS because Expo Go does not include Face ID permissions. Your Vault PIN works now, and Face ID will work automatically once built via EAS Build.';

const SETTING_BIOMETRICS_ENABLED = 'vault.biometricsEnabled';
const SETTING_AUTO_LOCK_TIMEOUT = 'vault.autoLockTimeoutSeconds';
const SETTING_HIDE_IN_RECENTS = 'vault.hidePrivateInRecents';
const BIOMETRICS_GRACE_MS = 700;

type VaultLockListener = () => void;
const vaultLockListeners = new Set<VaultLockListener>();

let sessionExpiryTimer: ReturnType<typeof setTimeout> | null = null;

function clearSessionExpiryTimer(): void {
  if (sessionExpiryTimer !== null) {
    clearTimeout(sessionExpiryTimer);
    sessionExpiryTimer = null;
  }
}

function scheduleSessionExpiry(expiresAt: number, onExpire: () => void): void {
  clearSessionExpiryTimer();
  const delayMs = expiresAt - Date.now();
  if (delayMs <= 0) {
    onExpire();
    return;
  }
  sessionExpiryTimer = setTimeout(() => {
    sessionExpiryTimer = null;
    onExpire();
  }, delayMs);
}

/**
 * Registers a synchronous callback invoked immediately whenever the Private
 * Vault hard-locks so dependent stores can purge private data from RAM without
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

function isRunningInExpoGoIos(): boolean {
  return (
    Platform.OS === 'ios' &&
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient
  );
}

function isMissingFaceIdUsageError(
  error?: string,
  warning?: string,
): boolean {
  if (error === 'missing_usage_description') {
    return true;
  }
  if (
    typeof warning === 'string' &&
    warning.toLowerCase().includes('nsfaceidusagedescription')
  ) {
    return true;
  }
  return false;
}

function isBiometricCancelledError(error?: string): boolean {
  return (
    error === 'user_cancel' ||
    error === 'app_cancel' ||
    error === 'system_cancel' ||
    error === 'user_fallback'
  );
}

function mapBiometricErrorMessage(
  error: string | undefined,
  warning: string | undefined,
  biometricType: BiometricKind,
): { isExpoGoLimitation: boolean; message: string } {
  if (isMissingFaceIdUsageError(error, warning)) {
    return {
      isExpoGoLimitation: true,
      message: EXPO_GO_FACE_ID_MESSAGE,
    };
  }

  switch (error) {
    case 'not_enrolled':
      return {
        isExpoGoLimitation: false,
        message:
          'No Face ID or Touch ID is enrolled on this device. Set it up in iOS Settings first.',
      };
    case 'passcode_not_set':
      return {
        isExpoGoLimitation: false,
        message:
          'Set a device passcode in iOS Settings before enabling biometric unlock.',
      };
    case 'lockout':
      return {
        isExpoGoLimitation: false,
        message:
          'Biometrics temporarily locked after too many attempts. Enter your Vault PIN instead.',
      };
    case 'not_available':
      if (isRunningInExpoGoIos() && biometricType === 'faceid') {
        return {
          isExpoGoLimitation: true,
          message: EXPO_GO_FACE_ID_MESSAGE,
        };
      }
      return {
        isExpoGoLimitation: false,
        message: 'Biometric authentication is not available on this device.',
      };
    case 'authentication_failed':
      return {
        isExpoGoLimitation: false,
        message: 'Biometric recognition did not match. Try again or use PIN.',
      };
    default:
      return {
        isExpoGoLimitation: false,
        message: 'Biometric authentication failed. Please use your Vault PIN.',
      };
  }
}

export interface VaultStoreState {
  /** Whether Private Vault view is currently visible (strict UI privacy gate) */
  isUnlocked: boolean;
  /** True when user has an active authenticated session (viewing vault OR hidden within grace timeout) */
  hasActiveSession: boolean;
  /** Unix ms timestamp when a hidden/backgrounded session expires (null while viewing vault or fully locked) */
  sessionExpiresAt: number | null;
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
  /** True on iOS Expo Go with Face ID hardware where Apple blocks Face ID without NSFaceIDUsageDescription */
  isExpoGoFaceIdRestricted: boolean;
  /** Last human-readable biometric error or restriction notice (cleared on modal close/success) */
  lastBiometricError: string | null;
  /** True while the native Face ID / Touch ID system sheet is active */
  isAuthenticatingBiometrics: boolean;
  /** Unix ms timestamp until which trailing iOS `inactive` events from biometrics are ignored */
  biometricsGraceUntil: number;
  /** Controls visibility of VaultAuthModal */
  authModalVisible: boolean;
  /** Current flow displayed inside VaultAuthModal */
  authModalMode: VaultAuthModalMode;
  /** Seconds before auto-locking when hidden or backgrounded (0 = immediate lock) */
  autoLockTimeoutSeconds: number;
  /** Hide private vault UI when app enters iOS app switcher */
  hidePrivateInRecents: boolean;
  /** Unix ms timestamp of last successful unlock / re-entry */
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
  testAndSetBiometricsEnabled: (
    enabled: boolean,
  ) => Promise<BiometricToggleResult>;
  clearBiometricError: () => void;
  setAutoLockTimeoutSeconds: (seconds: number) => Promise<void>;
  setHidePrivateInRecents: (hide: boolean) => Promise<void>;
  clearBiometricsGrace: () => void;
  /**
   * Switches back to Normal view (`isUnlocked: false`).
   * - If `autoLockTimeoutSeconds <= 0`: immediately hard-locks and purges private RAM.
   * - If `autoLockTimeoutSeconds > 0`: keeps `hasActiveSession: true` until timeout expires.
   */
  hideVaultView: () => void;
  /**
   * Smart toggle for the Privacy Eye button:
   * - If currently in Vault view -> calls `hideVaultView()`.
   * - If hidden with an unexpired session -> instantly re-opens Vault view with ZERO PIN prompt.
   * - Otherwise -> clears any expired session and opens `VaultAuthModal`.
   */
  toggleVaultView: () => void;
  /**
   * Verifies `sessionExpiresAt` against wall-clock time (essential after iOS background suspension).
   * Returns `true` if the session expired and was hard-locked; otherwise re-arms the timer and returns `false`.
   */
  syncSessionExpiry: () => boolean;
  /** Hard lock: clears session, cancels timers, resets UI visibility, and purges private RAM immediately */
  lock: () => void;
}

async function detectBiometrics(): Promise<{
  available: boolean;
  kind: BiometricKind;
  isExpoGoFaceIdRestricted: boolean;
}> {
  try {
    const [hasHardware, isEnrolled, supportedTypes] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);

    const available = hasHardware && isEnrolled;
    const supportsFaceId = supportedTypes.includes(
      LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION,
    );
    const supportsTouchId = supportedTypes.includes(
      LocalAuthentication.AuthenticationType.FINGERPRINT,
    );

    const expoGoIos = isRunningInExpoGoIos();

    if (!available) {
      return {
        available: false,
        kind: 'none',
        isExpoGoFaceIdRestricted: expoGoIos && supportsFaceId,
      };
    }

    if (supportsFaceId) {
      return {
        available: true,
        kind: 'faceid',
        isExpoGoFaceIdRestricted: expoGoIos,
      };
    }
    if (supportsTouchId) {
      return {
        available: true,
        kind: 'touchid',
        isExpoGoFaceIdRestricted: false,
      };
    }
    return {
      available: true,
      kind: 'biometrics',
      isExpoGoFaceIdRestricted: false,
    };
  } catch {
    return {
      available: false,
      kind: 'none',
      isExpoGoFaceIdRestricted: false,
    };
  }
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  isUnlocked: false,
  hasActiveSession: false,
  sessionExpiresAt: null,
  isPinConfigured: false,
  pinLength: 4,
  biometricsAvailable: false,
  biometricsEnabled: false,
  biometricType: 'none',
  isExpoGoFaceIdRestricted: false,
  lastBiometricError: null,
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
      storedBiometricsEnabled,
      autoLockTimeoutSeconds,
      hidePrivateInRecents,
    ] = await Promise.all([
      hasStoredPin(),
      getStoredPinLength(),
      detectBiometrics(),
      getSetting<boolean>(SETTING_BIOMETRICS_ENABLED, false),
      getSetting<number>(SETTING_AUTO_LOCK_TIMEOUT, 0),
      getSetting<boolean>(SETTING_HIDE_IN_RECENTS, true),
    ]);

    const effectiveBiometricsEnabled =
      bio.available && !bio.isExpoGoFaceIdRestricted
        ? storedBiometricsEnabled
        : false;

    set({
      isPinConfigured: pinConfigured,
      pinLength: storedLength ?? 4,
      biometricsAvailable: bio.available,
      biometricType: bio.kind,
      isExpoGoFaceIdRestricted: bio.isExpoGoFaceIdRestricted,
      biometricsEnabled: effectiveBiometricsEnabled,
      autoLockTimeoutSeconds: Math.max(0, Math.floor(autoLockTimeoutSeconds)),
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
      lastBiometricError: null,
    });
  },

  closeAuthModal: () => {
    set({
      authModalVisible: false,
      lastBiometricError: null,
    });
  },

  unlockWithBiometrics: async () => {
    const {
      biometricsAvailable,
      biometricsEnabled,
      biometricType,
      isExpoGoFaceIdRestricted,
      isPinConfigured,
      isAuthenticatingBiometrics,
    } = get();

    if (isExpoGoFaceIdRestricted) {
      set({ lastBiometricError: EXPO_GO_FACE_ID_MESSAGE });
      return false;
    }

    if (
      !biometricsAvailable ||
      !biometricsEnabled ||
      !isPinConfigured ||
      isAuthenticatingBiometrics
    ) {
      return false;
    }

    set({
      isAuthenticatingBiometrics: true,
      lastBiometricError: null,
    });

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Private Vault',
        cancelLabel: 'Use PIN',
        disableDeviceFallback: true,
      });

      if (result.success) {
        clearSessionExpiryTimer();
        set({
          isUnlocked: true,
          hasActiveSession: true,
          sessionExpiresAt: null,
          lastUnlockedAt: Date.now(),
          authModalVisible: false,
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: null,
        });
        return true;
      }

      const rawError = (result as { error?: string }).error;
      const rawWarning = (result as { warning?: string }).warning;

      if (isMissingFaceIdUsageError(rawError, rawWarning)) {
        set({
          isExpoGoFaceIdRestricted: true,
          biometricsEnabled: false,
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: EXPO_GO_FACE_ID_MESSAGE,
        });
        void setSetting(SETTING_BIOMETRICS_ENABLED, false);
        return false;
      }

      if (isBiometricCancelledError(rawError)) {
        set({
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: null,
        });
        return false;
      }

      const mapped = mapBiometricErrorMessage(
        rawError,
        rawWarning,
        biometricType,
      );
      set({
        isExpoGoFaceIdRestricted:
          mapped.isExpoGoLimitation || get().isExpoGoFaceIdRestricted,
        biometricsEnabled: mapped.isExpoGoLimitation
          ? false
          : get().biometricsEnabled,
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
        lastBiometricError: mapped.message,
      });
      if (mapped.isExpoGoLimitation) {
        void setSetting(SETTING_BIOMETRICS_ENABLED, false);
      }
      return false;
    } catch {
      set({
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
        lastBiometricError:
          'Unable to start biometric authentication. Please enter your PIN.',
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
      clearSessionExpiryTimer();
      set({
        isUnlocked: true,
        hasActiveSession: true,
        sessionExpiresAt: null,
        lastUnlockedAt: Date.now(),
        authModalVisible: false,
        lastBiometricError: null,
      });
    }
    return ok;
  },

  setupPin: async (pin) => {
    if (!isValidPin(pin)) {
      return false;
    }
    await savePin(pin);
    clearSessionExpiryTimer();
    set({
      isPinConfigured: true,
      pinLength: pin.length,
      isUnlocked: true,
      hasActiveSession: true,
      sessionExpiresAt: null,
      lastUnlockedAt: Date.now(),
      authModalVisible: false,
      lastBiometricError: null,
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
      lastBiometricError: null,
    });
    return true;
  },

  setBiometricsEnabled: async (enabled) => {
    if (enabled && get().isExpoGoFaceIdRestricted) {
      set({
        biometricsEnabled: false,
        lastBiometricError: EXPO_GO_FACE_ID_MESSAGE,
      });
      await setSetting(SETTING_BIOMETRICS_ENABLED, false);
      return;
    }
    set({
      biometricsEnabled: enabled,
      lastBiometricError: null,
    });
    await setSetting(SETTING_BIOMETRICS_ENABLED, enabled);
  },

  testAndSetBiometricsEnabled: async (enabled) => {
    if (!enabled) {
      set({
        biometricsEnabled: false,
        lastBiometricError: null,
      });
      await setSetting(SETTING_BIOMETRICS_ENABLED, false);
      return { ok: true };
    }

    // Re-check hardware & Expo Go restriction live in case iOS Settings changed
    const bio = await detectBiometrics();
    const restricted =
      bio.isExpoGoFaceIdRestricted || get().isExpoGoFaceIdRestricted;

    set({
      biometricsAvailable: bio.available,
      biometricType: bio.kind,
      isExpoGoFaceIdRestricted: restricted,
    });

    if (restricted) {
      set({
        biometricsEnabled: false,
        lastBiometricError: EXPO_GO_FACE_ID_MESSAGE,
      });
      await setSetting(SETTING_BIOMETRICS_ENABLED, false);
      return {
        ok: false,
        isExpoGoLimitation: true,
        message: EXPO_GO_FACE_ID_MESSAGE,
      };
    }

    if (!bio.available) {
      const message =
        'Biometric authentication is not set up on this device. Enable Face ID or Touch ID in iOS Settings first.';
      set({
        biometricsEnabled: false,
        lastBiometricError: message,
      });
      await setSetting(SETTING_BIOMETRICS_ENABLED, false);
      return { ok: false, message };
    }

    if (get().isAuthenticatingBiometrics) {
      return {
        ok: false,
        message: 'Biometric prompt is already active.',
      };
    }

    set({
      isAuthenticatingBiometrics: true,
      lastBiometricError: null,
    });

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Enable Biometric Unlock for Shiori Vault',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      });

      if (result.success) {
        set({
          biometricsEnabled: true,
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: null,
        });
        await setSetting(SETTING_BIOMETRICS_ENABLED, true);
        return { ok: true };
      }

      const rawError = (result as { error?: string }).error;
      const rawWarning = (result as { warning?: string }).warning;

      if (isMissingFaceIdUsageError(rawError, rawWarning)) {
        set({
          biometricsEnabled: false,
          isExpoGoFaceIdRestricted: true,
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: EXPO_GO_FACE_ID_MESSAGE,
        });
        await setSetting(SETTING_BIOMETRICS_ENABLED, false);
        return {
          ok: false,
          isExpoGoLimitation: true,
          message: EXPO_GO_FACE_ID_MESSAGE,
        };
      }

      if (isBiometricCancelledError(rawError)) {
        set({
          isAuthenticatingBiometrics: false,
          biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
          lastBiometricError: null,
        });
        return {
          ok: false,
          cancelled: true,
        };
      }

      const mapped = mapBiometricErrorMessage(rawError, rawWarning, bio.kind);
      set({
        biometricsEnabled: false,
        isExpoGoFaceIdRestricted:
          mapped.isExpoGoLimitation || get().isExpoGoFaceIdRestricted,
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
        lastBiometricError: mapped.message,
      });
      await setSetting(SETTING_BIOMETRICS_ENABLED, false);
      return {
        ok: false,
        isExpoGoLimitation: mapped.isExpoGoLimitation,
        message: mapped.message,
      };
    } catch {
      const message =
        'Unable to start biometric authentication on this device.';
      set({
        biometricsEnabled: false,
        isAuthenticatingBiometrics: false,
        biometricsGraceUntil: Date.now() + BIOMETRICS_GRACE_MS,
        lastBiometricError: message,
      });
      return { ok: false, message };
    }
  },

  clearBiometricError: () => {
    if (get().lastBiometricError !== null) {
      set({ lastBiometricError: null });
    }
  },

  setAutoLockTimeoutSeconds: async (seconds) => {
    const normalized = Math.max(0, Math.floor(seconds));
    set({ autoLockTimeoutSeconds: normalized });
    await setSetting(SETTING_AUTO_LOCK_TIMEOUT, normalized);

    // Respect updated timeout immediately if a hidden session is currently counting down
    const { isUnlocked, hasActiveSession } = get();
    if (!isUnlocked && hasActiveSession) {
      if (normalized <= 0) {
        get().lock();
      } else {
        const nextExpiresAt = Date.now() + normalized * 1000;
        set({ sessionExpiresAt: nextExpiresAt });
        scheduleSessionExpiry(nextExpiresAt, () => {
          const current = get();
          if (!current.isUnlocked && current.hasActiveSession) {
            current.lock();
          }
        });
      }
    }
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

  hideVaultView: () => {
    const { isUnlocked, hasActiveSession, sessionExpiresAt, autoLockTimeoutSeconds } =
      get();

    if (!isUnlocked) {
      if (
        hasActiveSession &&
        sessionExpiresAt !== null &&
        Date.now() >= sessionExpiresAt
      ) {
        get().lock();
      }
      return;
    }

    if (autoLockTimeoutSeconds <= 0) {
      // Immediate timeout: hard lock + synchronous RAM wipe
      get().lock();
      return;
    }

    const expiresAt = Date.now() + autoLockTimeoutSeconds * 1000;
    set({
      isUnlocked: false,
      hasActiveSession: true,
      sessionExpiresAt: expiresAt,
    });
    scheduleSessionExpiry(expiresAt, () => {
      const current = get();
      if (!current.isUnlocked && current.hasActiveSession) {
        current.lock();
      }
    });
  },

  toggleVaultView: () => {
    const {
      isUnlocked,
      hasActiveSession,
      sessionExpiresAt,
      isPinConfigured,
    } = get();

    if (isUnlocked) {
      get().hideVaultView();
      return;
    }

    if (
      hasActiveSession &&
      sessionExpiresAt !== null &&
      Date.now() < sessionExpiresAt
    ) {
      // Grace session still active: instantly re-open Vault view with zero PIN prompt
      clearSessionExpiryTimer();
      set({
        isUnlocked: true,
        hasActiveSession: true,
        sessionExpiresAt: null,
        lastUnlockedAt: Date.now(),
        lastBiometricError: null,
      });
      return;
    }

    // Expired or unauthenticated: ensure clean hard lock before prompting auth
    if (hasActiveSession) {
      get().lock();
    }
    get().openAuthModal(isPinConfigured ? 'unlock' : 'setup');
  },

  syncSessionExpiry: () => {
    const { isUnlocked, hasActiveSession, sessionExpiresAt } = get();
    if (!hasActiveSession) {
      clearSessionExpiryTimer();
      return false;
    }
    if (!isUnlocked && sessionExpiresAt !== null) {
      if (Date.now() >= sessionExpiresAt) {
        get().lock();
        return true;
      }
      // Re-arm timer for remaining grace duration (handles iOS background timer suspension)
      scheduleSessionExpiry(sessionExpiresAt, () => {
        const current = get();
        if (!current.isUnlocked && current.hasActiveSession) {
          current.lock();
        }
      });
    }
    return false;
  },

  lock: () => {
    clearSessionExpiryTimer();
    set({
      isUnlocked: false,
      hasActiveSession: false,
      sessionExpiresAt: null,
      lastUnlockedAt: null,
      biometricsGraceUntil: 0,
      lastBiometricError: null,
    });
    notifyVaultLockListeners();
  },
}));
