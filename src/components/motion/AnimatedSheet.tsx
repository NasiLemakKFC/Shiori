import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type DimensionValue,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, layout, radii, spacing } from '../../theme/tokens';
import { SPRING_SMOOTH, TIMING_FAST, TIMING_SMOOTH } from './presets';

export interface AnimatedSheetProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Optional custom border tint (e.g. `colors.vaultBorder` for Private Vault). */
  accentBorderColor?: string;
  /** Show top iOS drag handle pill. Defaults to true. */
  showHandle?: boolean;
  /** Allow tapping the dimmed backdrop to close. Defaults to true. */
  dismissOnBackdropPress?: boolean;
  /** Max height of the sheet. Defaults to '88%'. */
  maxHeight?: DimensionValue;
  /** Optional extra style applied to the sheet container. */
  contentStyle?: StyleProp<ViewStyle>;
}

const DEFAULT_SLIDE_DISTANCE = 420;

export function AnimatedSheet({
  visible,
  onClose,
  children,
  accentBorderColor,
  showHandle = true,
  dismissOnBackdropPress = true,
  maxHeight = '88%',
  contentStyle,
}: AnimatedSheetProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const progress = useSharedValue(visible ? 1 : 0);
  const backdropOpacity = useSharedValue(visible ? 1 : 0);
  const measuredHeight = useSharedValue(DEFAULT_SLIDE_DISTANCE);

  const handleFinishClose = useCallback(() => {
    if (!visibleRef.current) {
      setMounted(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      backdropOpacity.value = withTiming(1, TIMING_SMOOTH);
      progress.value = reducedMotion
        ? withTiming(1, TIMING_FAST)
        : withSpring(1, SPRING_SMOOTH);
    } else if (mounted) {
      backdropOpacity.value = withTiming(0, TIMING_FAST);
      progress.value = withTiming(0, TIMING_FAST, (finished) => {
        if (finished) {
          scheduleOnRN(handleFinishClose);
        }
      });
    }
  }, [backdropOpacity, handleFinishClose, mounted, progress, reducedMotion, visible]);

  const handleSheetLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      if (height > 0) {
        measuredHeight.value = Math.max(height + 36, 260);
      }
    },
    [measuredHeight],
  );

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return {
        opacity: progress.value,
      };
    }
    const slideDist = measuredHeight.value;
    const translateY = interpolate(progress.value, [0, 1], [slideDist, 0]);
    const scale = interpolate(progress.value, [0, 1], [0.985, 1]);
    return {
      opacity: interpolate(progress.value, [0, 0.25, 1], [0.4, 1, 1]),
      transform: [{ translateY }, { scale }],
    };
  }, [reducedMotion]);

  if (!mounted) {
    return null;
  }

  const bottomPadding = Math.max(insets.bottom, spacing.md);

  return (
    <Modal
      visible={mounted}
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        {/* Smoothly fading dark frosted backdrop */}
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, backdropStyle]}
        >
          <BlurView
            intensity={28}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.backdropScrim} />
        </Animated.View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardContainer}
        >
          <Pressable
            style={styles.backdropDismissArea}
            onPress={dismissOnBackdropPress ? onClose : undefined}
            accessibilityRole="button"
            accessibilityLabel="Dismiss sheet"
          />

          <Animated.View
            onLayout={handleSheetLayout}
            style={[
              styles.sheet,
              { maxHeight, paddingBottom: bottomPadding },
              accentBorderColor ? { borderColor: accentBorderColor } : null,
              contentStyle,
              sheetStyle,
            ]}
          >
            <BlurView
              intensity={85}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.sheetTint} />
            <View style={styles.sheetTopSheen} />

            {showHandle ? (
              <View style={styles.handleWrap}>
                <View style={styles.handlePill} />
              </View>
            ) : null}

            {children}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdropScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
  },
  keyboardContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropDismissArea: {
    flex: 1,
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
    borderWidth: layout.hairline,
    borderBottomWidth: 0,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 16,
  },
  sheetTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(13, 13, 15, 0.88)',
  },
  sheetTopSheen: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: layout.hairline,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  handleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: spacing.sm + 2,
    paddingBottom: spacing.xs,
  },
  handlePill: {
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
});
