import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVaultStore } from '../../store/useVaultStore';
import { colors, radii, spacing, typography } from '../../theme/tokens';
import { isValidPin, verifyPin } from './pinCrypto';

type FlowStep =
  | 'unlock'
  | 'setup_enter'
  | 'setup_confirm'
  | 'change_verify_old'
  | 'change_enter_new'
  | 'change_confirm_new';

export interface VaultAuthModalProps {
  /** Optional callback fired after successful unlock, PIN setup, or PIN change. */
  onSuccess?: () => void;
  /** Optional callback fired when user dismisses the modal without completing auth. */
  onCancel?: () => void;
}

const KEYPAD_ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

const MAX_PIN_LENGTH = 6;
const MIN_PIN_LENGTH = 4;

export function VaultAuthModal({
  onSuccess,
  onCancel,
}: VaultAuthModalProps): React.JSX.Element {
  const insets = useSafeAreaInsets();

  const visible = useVaultStore((s) => s.authModalVisible);
  const mode = useVaultStore((s) => s.authModalMode);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);
  const storedPinLength = useVaultStore((s) => s.pinLength);
  const biometricsAvailable = useVaultStore((s) => s.biometricsAvailable);
  const biometricsEnabled = useVaultStore((s) => s.biometricsEnabled);
  const biometricType = useVaultStore((s) => s.biometricType);
  const closeAuthModal = useVaultStore((s) => s.closeAuthModal);
  const unlockWithBiometrics = useVaultStore((s) => s.unlockWithBiometrics);
  const unlockWithPin = useVaultStore((s) => s.unlockWithPin);
  const setupPin = useVaultStore((s) => s.setupPin);
  const changePin = useVaultStore((s) => s.changePin);

  const [step, setStep] = useState<FlowStep>('unlock');
  const [pinInput, setPinInput] = useState('');
  const [draftPin, setDraftPin] = useState('');
  const [verifiedOldPin, setVerifiedOldPin] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const autoBioTriggeredRef = useRef(false);
  const shakeX = useSharedValue(0);

  const triggerShake = useCallback(() => {
    shakeX.value = withSequence(
      withTiming(-12, { duration: 45 }),
      withTiming(12, { duration: 45 }),
      withTiming(-10, { duration: 45 }),
      withTiming(10, { duration: 45 }),
      withTiming(-6, { duration: 40 }),
      withTiming(0, { duration: 40 }),
    );
  }, [shakeX]);

  const dotsAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  const canUseBiometrics =
    step === 'unlock' &&
    isPinConfigured &&
    biometricsAvailable &&
    biometricsEnabled;

  const biometricLabel = useMemo(() => {
    if (biometricType === 'faceid') return 'Face ID';
    if (biometricType === 'touchid') return 'Touch ID';
    return 'Biometrics';
  }, [biometricType]);

  const biometricIconName: keyof typeof Ionicons.glyphMap = useMemo(() => {
    if (biometricType === 'touchid') return 'finger-print-outline';
    return 'scan-outline';
  }, [biometricType]);

  const handleBiometricPress = useCallback(async () => {
    if (busy || !canUseBiometrics) return;
    setBusy(true);
    setErrorText(null);
    try {
      const ok = await unlockWithBiometrics();
      if (ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onSuccess?.();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, canUseBiometrics, unlockWithBiometrics, onSuccess]);

  // Reset modal flow whenever it opens
  useEffect(() => {
    if (!visible) {
      autoBioTriggeredRef.current = false;
      return;
    }

    const initialStep: FlowStep =
      mode === 'change'
        ? 'change_verify_old'
        : mode === 'setup' || !isPinConfigured
          ? 'setup_enter'
          : 'unlock';

    setStep(initialStep);
    setPinInput('');
    setDraftPin('');
    setVerifiedOldPin('');
    setErrorText(null);
    setBusy(false);
  }, [visible, mode, isPinConfigured]);

  // Auto-prompt Face ID / Touch ID once on open if enabled in unlock mode
  useEffect(() => {
    if (
      visible &&
      step === 'unlock' &&
      canUseBiometrics &&
      !autoBioTriggeredRef.current
    ) {
      autoBioTriggeredRef.current = true;
      const timeout = setTimeout(() => {
        void handleBiometricPress();
      }, 220);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [visible, step, canUseBiometrics, handleBiometricPress]);

  const handleDismiss = useCallback(() => {
    closeAuthModal();
    onCancel?.();
  }, [closeAuthModal, onCancel]);

  const failWithFeedback = useCallback(
    (message: string) => {
      setErrorText(message);
      setPinInput('');
      triggerShake();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    },
    [triggerShake],
  );

  const submitPin = useCallback(
    async (candidate: string) => {
      if (busy || !isValidPin(candidate)) return;
      setBusy(true);
      setErrorText(null);

      try {
        switch (step) {
          case 'unlock': {
            const ok = await unlockWithPin(candidate);
            if (ok) {
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              setPinInput('');
              onSuccess?.();
            } else {
              failWithFeedback('Incorrect PIN. Try again.');
            }
            break;
          }

          case 'setup_enter': {
            setDraftPin(candidate);
            setPinInput('');
            setStep('setup_confirm');
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            break;
          }

          case 'setup_confirm': {
            if (candidate !== draftPin) {
              setDraftPin('');
              setStep('setup_enter');
              failWithFeedback('PINs did not match. Start over.');
              break;
            }
            const ok = await setupPin(candidate);
            if (ok) {
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              setPinInput('');
              setDraftPin('');
              onSuccess?.();
            } else {
              failWithFeedback('Could not save PIN. Try again.');
            }
            break;
          }

          case 'change_verify_old': {
            const valid = await verifyPin(candidate);
            if (!valid) {
              failWithFeedback('Incorrect current PIN.');
              break;
            }
            setVerifiedOldPin(candidate);
            setPinInput('');
            setStep('change_enter_new');
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            break;
          }

          case 'change_enter_new': {
            setDraftPin(candidate);
            setPinInput('');
            setStep('change_confirm_new');
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            break;
          }

          case 'change_confirm_new': {
            if (candidate !== draftPin) {
              setDraftPin('');
              setStep('change_enter_new');
              failWithFeedback('New PINs did not match. Try again.');
              break;
            }
            const ok = await changePin(verifiedOldPin, candidate);
            if (ok) {
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              setPinInput('');
              setDraftPin('');
              setVerifiedOldPin('');
              onSuccess?.();
            } else {
              failWithFeedback('Unable to update PIN. Try again.');
            }
            break;
          }
        }
      } finally {
        setBusy(false);
      }
    },
    [
      busy,
      step,
      draftPin,
      verifiedOldPin,
      unlockWithPin,
      setupPin,
      changePin,
      onSuccess,
      failWithFeedback,
    ],
  );

  const expectedLength = useMemo(() => {
    if (step === 'unlock' || step === 'change_verify_old') {
      return storedPinLength;
    }
    if (step === 'setup_confirm' || step === 'change_confirm_new') {
      return draftPin.length || MIN_PIN_LENGTH;
    }
    return null; // variable 4..6 during initial creation
  }, [step, storedPinLength, draftPin.length]);

  const handleDigitPress = useCallback(
    (digit: string) => {
      if (busy) return;
      const limit = expectedLength ?? MAX_PIN_LENGTH;
      if (pinInput.length >= limit) return;

      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setErrorText(null);
      const next = `${pinInput}${digit}`;
      setPinInput(next);

      if (expectedLength !== null && next.length === expectedLength) {
        void submitPin(next);
      } else if (expectedLength === null && next.length === MAX_PIN_LENGTH) {
        void submitPin(next);
      }
    },
    [busy, expectedLength, pinInput, submitPin],
  );

  const handleBackspace = useCallback(() => {
    if (busy || pinInput.length === 0) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPinInput((prev) => prev.slice(0, -1));
    setErrorText(null);
  }, [busy, pinInput.length]);

  const headerCopy = useMemo(() => {
    switch (step) {
      case 'unlock':
        return {
          title: 'Private Vault',
          subtitle: canUseBiometrics
            ? `Use ${biometricLabel} or enter your PIN`
            : 'Enter your vault PIN to unlock',
        };
      case 'setup_enter':
        return {
          title: 'Create Vault PIN',
          subtitle: 'Choose a 4–6 digit passcode for private titles',
        };
      case 'setup_confirm':
        return {
          title: 'Confirm Vault PIN',
          subtitle: 'Re-enter your passcode to confirm',
        };
      case 'change_verify_old':
        return {
          title: 'Current Vault PIN',
          subtitle: 'Verify your existing passcode first',
        };
      case 'change_enter_new':
        return {
          title: 'New Vault PIN',
          subtitle: 'Choose a new 4–6 digit passcode',
        };
      case 'change_confirm_new':
        return {
          title: 'Confirm New PIN',
          subtitle: 'Re-enter your new passcode to save',
        };
    }
  }, [step, canUseBiometrics, biometricLabel]);

  const isCreatingPin =
    step === 'setup_enter' || step === 'change_enter_new';

  const dotCount = useMemo(() => {
    if (expectedLength !== null) {
      return expectedLength;
    }
    return Math.max(MIN_PIN_LENGTH, Math.min(MAX_PIN_LENGTH, pinInput.length));
  }, [expectedLength, pinInput.length]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleDismiss}
    >
      <View style={styles.root}>
        <BlurView intensity={75} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.scrim} />

        <View
          style={[
            styles.content,
            {
              paddingTop: Math.max(insets.top, spacing.lg) + spacing.sm,
              paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.sm,
            },
          ]}
        >
          {/* Top Bar */}
          <View style={styles.topBar}>
            <View style={styles.topBarSpacer} />
            <Pressable
              onPress={handleDismiss}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Cancel vault authentication"
              style={({ pressed }) => [
                styles.cancelButton,
                pressed && styles.cancelButtonPressed,
              ]}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>

          {/* Header & PIN Dots */}
          <View style={styles.headerSection}>
            <View style={styles.shieldBadge}>
              <Ionicons
                name={isCreatingPin ? 'key-outline' : 'shield-checkmark'}
                size={30}
                color={colors.vault}
              />
            </View>

            <Text style={styles.title}>{headerCopy.title}</Text>
            <Text style={styles.subtitle}>{headerCopy.subtitle}</Text>

            <Animated.View style={[styles.dotsRow, dotsAnimatedStyle]}>
              {Array.from({ length: dotCount }).map((_, index) => {
                const filled = index < pinInput.length;
                return (
                  <View
                    key={index}
                    style={[
                      styles.dot,
                      filled && styles.dotFilled,
                      errorText ? styles.dotError : null,
                    ]}
                  />
                );
              })}
            </Animated.View>

            <View style={styles.feedbackSlot}>
              {errorText ? (
                <Text style={styles.errorText}>{errorText}</Text>
              ) : isCreatingPin && pinInput.length >= MIN_PIN_LENGTH ? (
                <Pressable
                  onPress={() => void submitPin(pinInput)}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.continuePill,
                    pressed && styles.continuePillPressed,
                  ]}
                >
                  <Text style={styles.continuePillText}>
                    Continue with {pinInput.length}-digit PIN
                  </Text>
                  <Ionicons
                    name="arrow-forward"
                    size={15}
                    color={colors.textPrimary}
                  />
                </Pressable>
              ) : canUseBiometrics ? (
                <Pressable
                  onPress={() => void handleBiometricPress()}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.bioPill,
                    pressed && styles.bioPillPressed,
                  ]}
                >
                  <Ionicons
                    name={biometricIconName}
                    size={16}
                    color={colors.vault}
                  />
                  <Text style={styles.bioPillText}>
                    Unlock with {biometricLabel}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Numeric Keypad */}
          <View style={styles.keypad}>
            {KEYPAD_ROWS.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.keypadRow}>
                {row.map((digit) => (
                  <Pressable
                    key={digit}
                    disabled={busy}
                    onPress={() => handleDigitPress(digit)}
                    accessibilityRole="button"
                    accessibilityLabel={`Digit ${digit}`}
                    style={({ pressed }) => [
                      styles.keyButton,
                      pressed && styles.keyButtonPressed,
                    ]}
                  >
                    <Text style={styles.keyDigit}>{digit}</Text>
                  </Pressable>
                ))}
              </View>
            ))}

            {/* Bottom Row: Biometrics / 0 / Backspace */}
            <View style={styles.keypadRow}>
              {canUseBiometrics ? (
                <Pressable
                  disabled={busy}
                  onPress={() => void handleBiometricPress()}
                  accessibilityRole="button"
                  accessibilityLabel={`Unlock with ${biometricLabel}`}
                  style={({ pressed }) => [
                    styles.keyActionButton,
                    pressed && styles.keyButtonPressed,
                  ]}
                >
                  <Ionicons
                    name={biometricIconName}
                    size={28}
                    color={colors.vault}
                  />
                </Pressable>
              ) : (
                <View style={styles.keyPlaceholder} />
              )}

              <Pressable
                disabled={busy}
                onPress={() => handleDigitPress('0')}
                accessibilityRole="button"
                accessibilityLabel="Digit 0"
                style={({ pressed }) => [
                  styles.keyButton,
                  pressed && styles.keyButtonPressed,
                ]}
              >
                <Text style={styles.keyDigit}>0</Text>
              </Pressable>

              <Pressable
                disabled={busy || pinInput.length === 0}
                onPress={handleBackspace}
                accessibilityRole="button"
                accessibilityLabel="Delete digit"
                style={({ pressed }) => [
                  styles.keyActionButton,
                  pressed && pinInput.length > 0 && styles.keyButtonPressed,
                ]}
              >
                <Ionicons
                  name="backspace-outline"
                  size={26}
                  color={
                    pinInput.length > 0
                      ? colors.textPrimary
                      : colors.textMuted
                  }
                />
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const KEY_SIZE = 74;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  content: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xxl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 40,
  },
  topBarSpacer: {
    width: 64,
  },
  cancelButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
  },
  cancelButtonPressed: {
    backgroundColor: colors.cardPressed,
  },
  cancelText: {
    ...typography.callout,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  headerSection: {
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  shieldBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.vaultMuted,
    borderWidth: 1,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  title: {
    ...typography.title2,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  subtitle: {
    ...typography.subheadline,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: spacing.xs,
    maxWidth: 280,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    marginTop: spacing.xxl,
    height: 24,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.textTertiary,
    backgroundColor: 'transparent',
  },
  dotFilled: {
    borderColor: colors.vault,
    backgroundColor: colors.vault,
  },
  dotError: {
    borderColor: colors.danger,
  },
  feedbackSlot: {
    minHeight: 44,
    marginTop: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    ...typography.footnote,
    color: colors.danger,
    fontWeight: '500',
    textAlign: 'center',
  },
  continuePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.vault,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.pill,
  },
  continuePillPressed: {
    opacity: 0.85,
  },
  continuePillText: {
    ...typography.subheadline,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  bioPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.vaultMuted,
    borderWidth: 1,
    borderColor: colors.vaultBorder,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
  },
  bioPillPressed: {
    opacity: 0.8,
  },
  bioPillText: {
    ...typography.subheadline,
    color: colors.vault,
    fontWeight: '600',
  },
  keypad: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 300,
    gap: spacing.md + 2,
    marginBottom: spacing.sm,
  },
  keypadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  keyButton: {
    width: KEY_SIZE,
    height: KEY_SIZE,
    borderRadius: KEY_SIZE / 2,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyButtonPressed: {
    backgroundColor: colors.cardPressed,
    borderColor: colors.vaultBorder,
  },
  keyActionButton: {
    width: KEY_SIZE,
    height: KEY_SIZE,
    borderRadius: KEY_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyPlaceholder: {
    width: KEY_SIZE,
    height: KEY_SIZE,
  },
  keyDigit: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '500',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
});
