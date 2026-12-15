import React, { useCallback } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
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
import * as Haptics from 'expo-haptics';
import { SPRING_SNAPPY, TIMING_FAST } from './presets';

export type HapticKind = 'light' | 'medium' | 'selection' | 'none';

export interface AnimatedPressableProps
  extends Omit<PressableProps, 'style' | 'children'> {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Target scale while pressed. Defaults to 0.965. */
  pressScale?: number;
  /** Target opacity while pressed. Defaults to 0.9. */
  pressOpacity?: number;
  /** Optional haptic feedback fired on press. Defaults to 'none'. */
  haptic?: HapticKind;
  /** Optional haptic feedback fired on long press. Defaults to 'none'. */
  longPressHaptic?: HapticKind;
}

const ReanimatedPressable = Animated.createAnimatedComponent(Pressable);

function triggerHaptic(kind: HapticKind) {
  if (kind === 'none') return;
  if (kind === 'selection') {
    void Haptics.selectionAsync();
  } else if (kind === 'light') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } else if (kind === 'medium') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }
}

export function AnimatedPressable({
  children,
  style,
  pressScale = 0.965,
  pressOpacity = 0.9,
  haptic = 'none',
  longPressHaptic = 'none',
  disabled,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  ...rest
}: AnimatedPressableProps) {
  const reducedMotion = useReducedMotion();
  const pressed = useSharedValue(0);

  const animatedStyle = useAnimatedStyle(() => {
    const scale = reducedMotion
      ? 1
      : interpolate(pressed.value, [0, 1], [1, pressScale]);
    const opacity = interpolate(pressed.value, [0, 1], [1, pressOpacity]);
    return {
      opacity,
      transform: [{ scale }],
    };
  }, [pressScale, pressOpacity, reducedMotion]);

  const handlePressIn = useCallback(
    (event: GestureResponderEvent) => {
      if (!disabled) {
        pressed.value = reducedMotion
          ? withTiming(1, TIMING_FAST)
          : withSpring(1, SPRING_SNAPPY);
      }
      onPressIn?.(event);
    },
    [disabled, onPressIn, pressed, reducedMotion],
  );

  const handlePressOut = useCallback(
    (event: GestureResponderEvent) => {
      pressed.value = reducedMotion
        ? withTiming(0, TIMING_FAST)
        : withSpring(0, SPRING_SNAPPY);
      onPressOut?.(event);
    },
    [onPressOut, pressed, reducedMotion],
  );

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      if (disabled) return;
      triggerHaptic(haptic);
      onPress?.(event);
    },
    [disabled, haptic, onPress],
  );

  const handleLongPress = useCallback(
    (event: GestureResponderEvent) => {
      if (disabled) return;
      triggerHaptic(longPressHaptic);
      onLongPress?.(event);
    },
    [disabled, longPressHaptic, onLongPress],
  );

  return (
    <ReanimatedPressable
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      style={[style, animatedStyle]}
      {...rest}
    >
      {children}
    </ReanimatedPressable>
  );
}
