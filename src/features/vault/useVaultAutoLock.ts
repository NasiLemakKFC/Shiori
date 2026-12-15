import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useVaultStore } from '../../store/useVaultStore';

export interface VaultAutoLockResult {
  /**
   * True strictly while the Private Vault view is visible (`isUnlocked`),
   * `hidePrivateInRecents` is enabled, no native biometric prompt/grace window
   * is active, and the app is transitioning through `inactive` or `background`
   * (masking iOS App Switcher snapshots).
   */
  isPrivacyShieldVisible: boolean;
}

/**
 * Listens to React Native `AppState` transitions and manages Private Vault
 * auto-locking across both visible Vault view (`isUnlocked`) and hidden
 * grace-period sessions (`hasActiveSession`), while masking `inactive` /
 * `background` app-switcher snapshots with `isPrivacyShieldVisible` whenever
 * private content is actually visible on screen.
 *
 * iOS Face ID / Touch ID safety:
 * - Native biometric prompts briefly transition `AppState` to `'inactive'`.
 * - Auto-locking only triggers on `'background'` (and ignores any trailing
 *   biometric dismissal grace window), preventing Face ID unlock races and
 *   accidental lockouts from Control Center / Notification Center.
 * - `isPrivacyShieldVisible` is suppressed while in Normal view (`!isUnlocked`)
 *   or while authenticating biometrics so there is zero flicker behind/over
 *   the Face ID sheet or during normal browsing.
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
  const backgroundExpiresAtRef = useRef<number | null>(null);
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
          if (!vault.isUnlocked && !vault.hasActiveSession) {
            return;
          }

          if (vault.autoLockTimeoutSeconds <= 0) {
            // Immediate hard lock & synchronous in-memory purge of private data
            clearPendingTimer();
            backgroundedAtRef.current = null;
            backgroundExpiresAtRef.current = null;
            vault.lock();
          } else {
            const now = Date.now();
            const bgDeadline = now + vault.autoLockTimeoutSeconds * 1000;
            // Never extend an earlier hidden-session deadline when backgrounding
            const effectiveDeadline =
              vault.sessionExpiresAt !== null
                ? Math.min(vault.sessionExpiresAt, bgDeadline)
                : bgDeadline;

            if (effectiveDeadline <= now) {
              clearPendingTimer();
              backgroundedAtRef.current = null;
              backgroundExpiresAtRef.current = null;
              vault.lock();
              return;
            }

            if (backgroundedAtRef.current === null) {
              backgroundedAtRef.current = now;
            }
            backgroundExpiresAtRef.current = effectiveDeadline;
            clearPendingTimer();
            timerRef.current = setTimeout(() => {
              useVaultStore.getState().lock();
              backgroundedAtRef.current = null;
              backgroundExpiresAtRef.current = null;
              timerRef.current = null;
            }, Math.max(0, effectiveDeadline - now));
          }
        } else if (nextState === 'active') {
          clearPendingTimer();
          // Clear any remaining biometric grace once back in active foreground
          if (!vault.isAuthenticatingBiometrics) {
            vault.clearBiometricsGrace();
          }

          const now = Date.now();
          const expiredByDeadline =
            backgroundExpiresAtRef.current !== null &&
            now >= backgroundExpiresAtRef.current;
          const expiredByElapsed =
            backgroundedAtRef.current !== null &&
            now - backgroundedAtRef.current >=
              vault.autoLockTimeoutSeconds * 1000;
          const expiredBySession =
            vault.sessionExpiresAt !== null && now >= vault.sessionExpiresAt;

          if (
            (vault.isUnlocked || vault.hasActiveSession) &&
            (expiredByDeadline || expiredByElapsed || expiredBySession)
          ) {
            vault.lock();
          } else if (vault.hasActiveSession) {
            // Re-sync hidden grace timer in case iOS suspended JS timers while backgrounded
            vault.syncSessionExpiry();
          }

          backgroundedAtRef.current = null;
          backgroundExpiresAtRef.current = null;
        }
        // On `inactive`: do NOT lock (protects Face ID prompt dismissal & Control Center),
        // while `isPrivacyShieldVisible` masks the screen strictly when `isUnlocked` is true.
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
