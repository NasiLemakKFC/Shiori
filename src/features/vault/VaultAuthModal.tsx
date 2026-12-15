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
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import {
  EXPO_GO_FACE_ID_MESSAGE,
  useVaultStore,
} from '../../store/useVaultStore';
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

const SPRING_MODAL = { damping: 24, stiffness: 250, mass: 0.85 } as const;
const SPRING_KEY_DOWN = { damping: 18, stiffness: 440, mass: 0.58 } as const;
const SPRING_KEY_UP = { damping: 16, stiffness: 320, mass: 0.7 } as const;
const SPRING_DOT_POP = { damping: 11, stiffness: 460, mass: 0.55 } as const;
const SPRING_DOT_SETTLE = { damping: 16, stiffness: 320, mass: 0.7 } as const;

interface PinDotProps {
  filled: boolean;
  hasError: boolean;
}

const PinDot = React.memo(function PinDot({
  filled,
  hasError,
}: PinDotProps): React.JSX.Element {
  const scale = useSharedValue(1);
  const fillProgress = useSharedValue(filled ? 1 : 0);
  const errorProgress = useSharedValue(hasError ? 1 : 0);
  const prevFilledRef = useRef(filled);

  useEffect(() => {
    const wasFilled = prevFilledRef.current;
    prevFilledRef.current = filled;

    fillProgress.value = withTiming(filled ? 1 : 0, {
      duration: 110,
      easing: Easing.out(Easing.quad),
    });

    if (filled && !wasFilled) {
      scale.value = withSequence(
        withSpring(1.34, SPRING_DOT_POP),
        withSpring(1, SPRING_DOT_SETTLE),
      );
    } else if (!filled && wasFilled) {
      scale.value = withSpring(1, SPRING_DOT_SETTLE);
    }
  }, [filled, fillProgress, scale]);

  useEffect(() => {
    errorProgress.value = withTiming(hasError ? 1 : 0, { duration: 140 });
  }, [hasError, errorProgress]);

  const animatedStyle = useAnimatedStyle(() => {
    const idleBorder = interpolateColor(
      errorProgress.value,
      [0, 1],
      [colors.textTertiary, colors.danger],
    );
    const borderColor = interpolateColor(
      fillProgress.value,
      [0, 1],
      [idleBorder, colors.vault],
    );
    const backgroundColor = interpolateColor(
      fillProgress.value,
      [0, 1],
      ['rgba(168, 85, 247, 0)', colors.vault],
    );

    return {
      transform: [{ scale: scale.value }],
      borderColor,
      backgroundColor,
    };
  });

  return <Animated.View style={[styles.dot, animatedStyle]} />;
});

interface KeypadSpringButtonProps {
  onPress: () => void;
  disabled?: boolean;
  pressScale?: number;
  variant: 'digit' | 'action' | 'pill';
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

const KeypadSpringButton = React.memo(function KeypadSpringButton({
  onPress,
  disabled = false,
  pressScale = 0.92,
  variant,
  accessibilityLabel,
  style,
  children,
}: KeypadSpringButtonProps): React.JSX.Element {
  const scale = useSharedValue(1);
  const pressed = useSharedValue(0);

  const handlePressIn = useCallback(() => {
    if (disabled) return;
    scale.value = withSpring(pressScale, SPRING_KEY_DOWN);
    pressed.value = withTiming(1, { duration: 65 });
  }, [disabled, pressScale, scale, pressed]);

  const handlePressOut = useCallback(() => {
    scale.value = withSpring(1, SPRING_KEY_UP);
    pressed.value = withTiming(0, { duration: 140 });
  }, [scale, pressed]);

  const animatedStyle = useAnimatedStyle(() => {
    if (variant === 'digit') {
      return {
        transform: [{ scale: scale.value }],
        backgroundColor: interpolateColor(
          pressed.value,
          [0, 1],
          [colors.card, colors.cardPressed],
        ),
        borderColor: interpolateColor(
          pressed.value,
          [0, 1],
          [colors.border, colors.vaultBorder],
        ),
      };
    }

    if (variant === 'action') {
      return {
        transform: [{ scale: scale.value }],
        backgroundColor: interpolateColor(
          pressed.value,
          [0, 1],
          ['rgba(31, 31, 38, 0)', colors.cardPressed],
        ),
      };
    }

    return {
      transform: [{ scale: scale.value }],
      opacity: 1 - pressed.value * 0.12,
    };
  });

  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
    </Pressable>
  );
});

export function VaultAuthModal({
  onSuccess,
  onCancel,
}: VaultAuthModalProps): React.JSX.Element | null {
  const insets = useSafeAreaInsets();

  const visible = useVaultStore((s) => s.authModalVisible);
  const mode = useVaultStore((s) => s.authModalMode);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);
  const storedPinLength = useVaultStore((s) => s.pinLength);
  const biometricsAvailable = useVaultStore((s) => s.biometricsAvailable);
  const biometricsEnabled = useVaultStore((s) => s.biometricsEnabled);
  const biometricType = useVaultStore((s) => s.biometricType);
  const isExpoGoFaceIdRestricted = useVaultStore(
    (s) => s.isExpoGoFaceIdRestricted,
  );
  const lastBiometricError = useVaultStore((s) => s.lastBiometricError);
  const closeAuthModal = useVaultStore((s) => s.closeAuthModal);
  const clearBiometricError = useVaultStore((s) => s.clearBiometricError);
  const unlockWithBiometrics = useVaultStore((s) => s.unlockWithBiometrics);
  const unlockWithPin = useVaultStore((s) => s.unlockWithPin);
  const setupPin = useVaultStore((s) => s.setupPin);
  const changePin = useVaultStore((s) => s.changePin);

  const [mounted, setMounted] = useState(visible);
  const [step, setStep] = useState<FlowStep>('unlock');
  const [pinInput, setPinInput] = useState('');
  const [draftPin, setDraftPin] = useState('');
  const [verifiedOldPin, setVerifiedOldPin] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const autoBioTriggeredRef = useRef(false);

  // Modal entrance / exit shared values
  const backdropOpacity = useSharedValue(0);
  const contentOpacity = useSharedValue(0);
  const contentTranslateY = useSharedValue(28);
  const contentScale = useSharedValue(0.95);

  // Step transition & wrong-PIN shake shared values
  const headerOpacity = useSharedValue(1);
  const headerTranslateY = useSharedValue(0);
  const shakeX = useSharedValue(0);

  const handleExitComplete = useCallback(() => {
    if (!useVaultStore.getState().authModalVisible) {
      setMounted(false);
    }
  }, []);

  // Drive smooth spring entrance & clean exit unmount
  useEffect(() => {
    if (visible) {
      setMounted(true);
      backdropOpacity.value = withTiming(1, {
        duration: 210,
        easing: Easing.out(Easing.cubic),
      });
      contentOpacity.value = withTiming(1, {
        duration: 190,
        easing: Easing.out(Easing.cubic),
      });
      contentTranslateY.value = withSpring(0, SPRING_MODAL);
      contentScale.value = withSpring(1, SPRING_MODAL);
    } else if (mounted) {
      contentOpacity.value = withTiming(0, {
        duration: 150,
        easing: Easing.in(Easing.cubic),
      });
      contentTranslateY.value = withTiming(24, {
        duration: 165,
        easing: Easing.in(Easing.cubic),
      });
      contentScale.value = withTiming(0.96, {
        duration: 165,
        easing: Easing.in(Easing.cubic),
      });
      backdropOpacity.value = withTiming(
        0,
        {
          duration: 175,
          easing: Easing.in(Easing.cubic),
        },
        (finished) => {
          if (finished) {
            scheduleOnRN(handleExitComplete);
          }
        },
      );
    }
  }, [
    visible,
    mounted,
    backdropOpacity,
    contentOpacity,
    contentTranslateY,
    contentScale,
    handleExitComplete,
  ]);

  // Subtle step transition micro-motion when advancing PIN setup / change steps
  useEffect(() => {
    if (!visible) return;
    headerOpacity.value = 0.55;
    headerTranslateY.value = 8;
    headerOpacity.value = withTiming(1, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
    });
    headerTranslateY.value = withSpring(0, SPRING_MODAL);
  }, [step, visible, headerOpacity, headerTranslateY]);

  const triggerShake = useCallback(() => {
    shakeX.value = withSequence(
      withTiming(-12, { duration: 42 }),
      withTiming(12, { duration: 42 }),
      withTiming(-9, { duration: 42 }),
      withTiming(9, { duration: 42 }),
      withTiming(-5, { duration: 38 }),
      withTiming(4, { duration: 36 }),
      withTiming(0, { duration: 36 }),
    );
  }, [shakeX]);

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [
      { translateY: contentTranslateY.value },
      { scale: contentScale.value },
    ],
  }));

  const headerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: headerOpacity.value,
    transform: [{ translateY: headerTranslateY.value }],
  }));

  const dotsAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  const canUseBiometrics =
    step === 'unlock' &&
    isPinConfigured &&
    biometricsAvailable &&
    biometricsEnabled &&
    !isExpoGoFaceIdRestricted;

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
    if (busy) return;
    if (isExpoGoFaceIdRestricted) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setErrorText(null);
      setInfoNotice(EXPO_GO_FACE_ID_MESSAGE);
      return;
    }
    if (!canUseBiometrics) return;

    setBusy(true);
    setErrorText(null);
    setInfoNotice(null);
    try {
      const ok = await unlockWithBiometrics();
      if (ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onSuccess?.();
      }
    } finally {
      setBusy(false);
    }
  }, [
    busy,
    isExpoGoFaceIdRestricted,
    canUseBiometrics,
    unlockWithBiometrics,
    onSuccess,
  ]);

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
    setInfoNotice(null);
    setBusy(false);
  }, [visible, mode, isPinConfigured]);

  // Auto-prompt Face ID / Touch ID once on open if enabled & supported in current runtime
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
      }, 240);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [visible, step, canUseBiometrics, handleBiometricPress]);

  const handleDismiss = useCallback(() => {
    void Haptics.selectionAsync();
    closeAuthModal();
    onCancel?.();
  }, [closeAuthModal, onCancel]);

  const failWithFeedback = useCallback(
    (message: string) => {
      setErrorText(message);
      setInfoNotice(null);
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
      setInfoNotice(null);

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
      setInfoNotice(null);
      if (lastBiometricError) {
        clearBiometricError();
      }
      const next = `${pinInput}${digit}`;
      setPinInput(next);

      if (expectedLength !== null && next.length === expectedLength) {
        void submitPin(next);
      } else if (expectedLength === null && next.length === MAX_PIN_LENGTH) {
        void submitPin(next);
      }
    },
    [
      busy,
      expectedLength,
      pinInput,
      lastBiometricError,
      clearBiometricError,
      submitPin,
    ],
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

  const activeBiometricHint =
    step === 'unlock' ? infoNotice ?? lastBiometricError : null;

  if (!mounted) {
    return null;
  }

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleDismiss}
    >
      <View style={styles.root}>
        {/* Animated Backdrop & AMOLED Blur */}
        <Animated.View style={[StyleSheet.absoluteFill, backdropAnimatedStyle]}>
          <BlurView
            intensity={80}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        </Animated.View>

        {/* Spring-Animated Foreground Content */}
        <Animated.View
          style={[
            styles.content,
            contentAnimatedStyle,
            {
              paddingTop: Math.max(insets.top, spacing.lg) + spacing.sm,
              paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.sm,
            },
          ]}
        >
          {/* Top Bar */}
          <View style={styles.topBar}>
            <View style={styles.topBarSpacer} />
            <KeypadSpringButton
              variant="pill"
              pressScale={0.94}
              onPress={handleDismiss}
              accessibilityLabel="Cancel vault authentication"
              style={styles.cancelButton}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </KeypadSpringButton>
          </View>

          {/* Header & PIN Dots */}
          <View style={styles.headerSection}>
            <Animated.View style={[styles.headerInner, headerAnimatedStyle]}>
              <View style={styles.shieldBadge}>
                <Ionicons
                  name={isCreatingPin ? 'key-outline' : 'shield-checkmark'}
                  size={30}
                  color={colors.vault}
                />
              </View>

              <Text style={styles.title}>{headerCopy.title}</Text>
              <Text style={styles.subtitle}>{headerCopy.subtitle}</Text>
            </Animated.View>

            <Animated.View style={[styles.dotsRow, dotsAnimatedStyle]}>
              {Array.from({ length: dotCount }).map((_, index) => (
                <PinDot
                  key={index}
                  filled={index < pinInput.length}
                  hasError={Boolean(errorText)}
                />
              ))}
            </Animated.View>

            {/* Feedback / Status / Action Slot */}
            <View style={styles.feedbackSlot}>
              {errorText ? (
                <View style={styles.errorPill}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={15}
                    color={colors.danger}
                  />
                  <Text style={styles.errorText}>{errorText}</Text>
                </View>
              ) : isCreatingPin && pinInput.length >= MIN_PIN_LENGTH ? (
                <KeypadSpringButton
                  variant="pill"
                  pressScale={0.96}
                  onPress={() => void submitPin(pinInput)}
                  disabled={busy}
                  accessibilityLabel={`Continue with ${pinInput.length}-digit PIN`}
                  style={styles.continuePill}
                >
                  <Text style={styles.continuePillText}>
                    Continue with {pinInput.length}-digit PIN
                  </Text>
                  <Ionicons
                    name="arrow-forward"
                    size={15}
                    color={colors.textPrimary}
                  />
                </KeypadSpringButton>
              ) : activeBiometricHint ? (
                <View style={styles.noticePill}>
                  <Ionicons
                    name="information-circle-outline"
                    size={15}
                    color={colors.vaultAmber}
                    style={styles.noticeIcon}
                  />
                  <Text style={styles.noticeText}>{activeBiometricHint}</Text>
                </View>
              ) : canUseBiometrics ? (
                <KeypadSpringButton
                  variant="pill"
                  pressScale={0.96}
                  onPress={() => void handleBiometricPress()}
                  disabled={busy}
                  accessibilityLabel={`Unlock with ${biometricLabel}`}
                  style={styles.bioPill}
                >
                  <Ionicons
                    name={biometricIconName}
                    size={16}
                    color={colors.vault}
                  />
                  <Text style={styles.bioPillText}>
                    Unlock with {biometricLabel}
                  </Text>
                </KeypadSpringButton>
              ) : step === 'unlock' && isExpoGoFaceIdRestricted ? (
                <KeypadSpringButton
                  variant="pill"
                  pressScale={0.97}
                  onPress={() => void handleBiometricPress()}
                  accessibilityLabel="Why Face ID is unavailable in Expo Go"
                  style={styles.expoGoHintPill}
                >
                  <Ionicons
                    name="information-circle-outline"
                    size={15}
                    color={colors.vaultAmber}
                  />
                  <Text style={styles.expoGoHintText}>
                    Face ID unavailable in Expo Go · Use PIN
                  </Text>
                </KeypadSpringButton>
              ) : null}
            </View>
          </View>

          {/* Numeric Keypad */}
          <View style={styles.keypad}>
            {KEYPAD_ROWS.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.keypadRow}>
                {row.map((digit) => (
                  <KeypadSpringButton
                    key={digit}
                    variant="digit"
                    pressScale={0.92}
                    disabled={busy}
                    onPress={() => handleDigitPress(digit)}
                    accessibilityLabel={`Digit ${digit}`}
                    style={styles.keyButton}
                  >
                    <Text style={styles.keyDigit}>{digit}</Text>
                  </KeypadSpringButton>
                ))}
              </View>
            ))}

            {/* Bottom Row: Biometrics / 0 / Backspace */}
            <View style={styles.keypadRow}>
              {canUseBiometrics ? (
                <KeypadSpringButton
                  variant="action"
                  pressScale={0.9}
                  disabled={busy}
                  onPress={() => void handleBiometricPress()}
                  accessibilityLabel={`Unlock with ${biometricLabel}`}
                  style={styles.keyActionButton}
                >
                  <Ionicons
                    name={biometricIconName}
                    size={28}
                    color={colors.vault}
                  />
                </KeypadSpringButton>
              ) : step === 'unlock' && isExpoGoFaceIdRestricted ? (
                <KeypadSpringButton
                  variant="action"
                  pressScale={0.92}
                  disabled={busy}
                  onPress={() => void handleBiometricPress()}
                  accessibilityLabel="Face ID unavailable in Expo Go"
                  style={styles.keyActionButton}
                >
                  <Ionicons
                    name="scan-outline"
                    size={26}
                    color={colors.textMuted}
                  />
                </KeypadSpringButton>
              ) : (
                <View style={styles.keyPlaceholder} />
              )}

              <KeypadSpringButton
                variant="digit"
                pressScale={0.92}
                disabled={busy}
                onPress={() => handleDigitPress('0')}
                accessibilityLabel="Digit 0"
                style={styles.keyButton}
              >
                <Text style={styles.keyDigit}>0</Text>
              </KeypadSpringButton>

              <KeypadSpringButton
                variant="action"
                pressScale={0.9}
                disabled={busy || pinInput.length === 0}
                onPress={handleBackspace}
                accessibilityLabel="Delete digit"
                style={styles.keyActionButton}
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
              </KeypadSpringButton>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const KEY_SIZE = 74;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrim: {
    backgroundColor: 'rgba(0, 0, 0, 0.74)',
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
  cancelText: {
    ...typography.callout,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  headerSection: {
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  headerInner: {
    alignItems: 'center',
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
  },
  feedbackSlot: {
    minHeight: 52,
    marginTop: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  errorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.dangerMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 3,
    borderRadius: radii.pill,
    maxWidth: 310,
  },
  errorText: {
    ...typography.footnote,
    color: colors.danger,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  noticePill: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    backgroundColor: colors.vaultAmberMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    maxWidth: 320,
  },
  noticeIcon: {
    marginTop: 1,
  },
  noticeText: {
    ...typography.caption1,
    color: colors.textPrimary,
    lineHeight: 17,
    flexShrink: 1,
  },
  expoGoHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 3,
    borderRadius: radii.pill,
  },
  expoGoHintText: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '500',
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
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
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
