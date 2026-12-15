import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useVaultStore } from '../../store/useVaultStore';

export interface VaultAutoLockResult {
  /**
   * True while the vault is unlocked, `hidePrivateInRecents` is enabled, the
   * native Face ID / Touch ID sheet is NOT active, and the app is transitioning
   * through `inactive` or `background` (masking iOS App Switcher snapshots).
   */
  isPrivacyShieldVisible: boolean;
}

/**
 * Listens to React Native `AppState` transitions and automatically locks the
 * Private Vault when the app enters `background`, while masking `inactive` /
 * `background` app-switcher snapshots with `isPrivacyShieldVisible` whenever
 * the vault is unlocked.
 *
 * iOS Face ID / Touch ID safety:
 * - Native biometric prompts briefly transition `AppState` to `'inactive'`.
 * - Auto-locking only triggers on `'background'` (and ignores any trailing
 *   biometric dismissal grace window), preventing Face ID unlock races and
 *   accidental lockouts from Control Center / Notification Center.
 * - `isPrivacyShieldVisible` is suppressed while locked or authenticating
 *   biometrics so there is zero flicker behind/over the Face ID sheet.
 */
export function useVaultAutoLock(): VaultAutoLockResult {
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const hidePrivateInRecents = useVaultStore((s) => s.hidePrivateInRecents);
  const isAuthenticatingBiometrics = useVaultStore(
    (s) => s.isAuthenticatingBiometrics,
  );
  const biometricsGraceUntil = useVaultStore((s) => s.biometricsGraceUntil);

  const [appState, setAppState] = useState<string>(
    () => AppState.currentState ?? 'active',
  );
  const backgroundedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearPendingTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        setAppState(nextState);
        const vault = useVaultStore.getState();

        if (nextState === 'background') {
          if (!vault.isUnlocked) {
            return;
          }

          if (vault.autoLockTimeoutSeconds <= 0) {
            // Immediate lock & synchronous in-memory purge of private data
            clearPendingTimer();
            backgroundedAtRef.current = null;
            vault.lock();
          } else if (backgroundedAtRef.current === null) {
            backgroundedAtRef.current = Date.now();
            clearPendingTimer();
            timerRef.current = setTimeout(() => {
              useVaultStore.getState().lock();
              backgroundedAtRef.current = null;
              timerRef.current = null;
            }, vault.autoLockTimeoutSeconds * 1000);
          }
        } else if (nextState === 'active') {
          clearPendingTimer();
          // Clear any remaining biometric grace once back in active foreground
          if (!vault.isAuthenticatingBiometrics) {
            vault.clearBiometricsGrace();
          }
          if (
            backgroundedAtRef.current !== null &&
            vault.isUnlocked &&
            Date.now() - backgroundedAtRef.current >=
              vault.autoLockTimeoutSeconds * 1000
          ) {
            vault.lock();
          }
          backgroundedAtRef.current = null;
        }
        // On `inactive`: do NOT lock (protects Face ID prompt dismissal & Control Center),
        // while `isPrivacyShieldVisible` masks the screen if vault is unlocked.
      },
    );

    return () => {
      clearPendingTimer();
      subscription.remove();
    };
  }, []);

  const inBiometricsGrace =
    isAuthenticatingBiometrics ||
    (biometricsGraceUntil > 0 && Date.now() < biometricsGraceUntil);

  const isPrivacyShieldVisible =
    hidePrivateInRecents &&
    isUnlocked &&
    !inBiometricsGrace &&
    (appState === 'background' || appState === 'inactive');

  return { isPrivacyShieldVisible };
}
