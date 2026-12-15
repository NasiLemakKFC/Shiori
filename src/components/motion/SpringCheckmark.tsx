import React, { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../../theme/tokens';
import { SPRING_SNAPPY, TIMING_FAST } from './presets';

export interface SpringCheckmarkProps {
  checked: boolean;
  accentColor?: string;
  size?: number;
}

export function SpringCheckmark({
  checked,
  accentColor = colors.accent,
  size = 22,
}: SpringCheckmarkProps) {
  const reducedMotion = useReducedMotion();
  const isFirstRenderRef = useRef(true);

  const boxScale = useSharedValue(1);
  const checkScale = useSharedValue(checked ? 1 : 0.4);
  const checkOpacity = useSharedValue(checked ? 1 : 0);

  useEffect(() => {
    const isFirst = isFirstRenderRef.current;
    isFirstRenderRef.current = false;

    if (isFirst) {
      checkScale.value = checked ? 1 : 0.4;
      checkOpacity.value = checked ? 1 : 0;
      boxScale.value = 1;
      return;
    }

    if (checked) {
      checkOpacity.value = withTiming(1, TIMING_FAST);
      if (reducedMotion) {
        checkScale.value = 1;
        boxScale.value = 1;
      } else {
        boxScale.value = withSequence(
          withSpring(0.88, SPRING_SNAPPY),
          withSpring(1.06, SPRING_SNAPPY),
          withSpring(1, SPRING_SNAPPY),
        );
        checkScale.value = withSequence(
          withSpring(1.16, SPRING_SNAPPY),
          withSpring(1, SPRING_SNAPPY),
        );
      }
    } else {
      checkOpacity.value = withTiming(0, { duration: 120 });
      checkScale.value = reducedMotion ? 0.4 : withTiming(0.45, { duration: 120 });
      boxScale.value = reducedMotion
        ? 1
        : withSequence(
            withSpring(0.93, SPRING_SNAPPY),
            withSpring(1, SPRING_SNAPPY),
          );
    }
  }, [boxScale, checkOpacity, checkScale, checked, reducedMotion]);

  const boxAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: boxScale.value }],
  }));

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: checkOpacity.value,
    transform: [{ scale: checkScale.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.box,
        {
          width: size,
          height: size,
          borderRadius: Math.max(radii.xs + 2, Math.round(size * 0.3)),
          backgroundColor: checked ? accentColor : 'transparent',
          borderColor: checked ? accentColor : colors.textTertiary,
        },
        boxAnimatedStyle,
      ]}
    >
      <Animated.View style={iconAnimatedStyle}>
        <Ionicons
          name="checkmark"
          size={Math.round(size * 0.68)}
          color={colors.textOnAccent}
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1.6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
