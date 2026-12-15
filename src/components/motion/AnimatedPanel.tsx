import React, { useEffect, useRef } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SPRING_GENTLE } from './presets';

export interface AnimatedPanelProps {
  /** Changing this key triggers a silky crossfade + micro-motion settle. */
  transitionKey: string | number;
  children: React.ReactNode;
  /** Vertical entrance offset in pixels. Defaults to 6. */
  distance?: number;
  /** Starting scale on transition. Defaults to 0.985. */
  initialScale?: number;
  /** Opacity fade duration in ms. Defaults to 200. */
  duration?: number;
  /** Whether to also play the subtle entrance on initial mount. Defaults to false. */
  animateOnMount?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function AnimatedPanel({
  transitionKey,
  children,
  distance = 6,
  initialScale = 0.985,
  duration = 200,
  animateOnMount = false,
  style,
}: AnimatedPanelProps) {
  const reducedMotion = useReducedMotion();
  const isFirstRenderRef = useRef(true);

  const opacity = useSharedValue(animateOnMount ? 0 : 1);
  const translateY = useSharedValue(
    animateOnMount && !reducedMotion ? distance : 0,
  );
  const scale = useSharedValue(
    animateOnMount && !reducedMotion ? initialScale : 1,
  );

  useEffect(() => {
    const isFirst = isFirstRenderRef.current;
    isFirstRenderRef.current = false;

    if (isFirst && !animateOnMount) {
      opacity.value = 1;
      translateY.value = 0;
      scale.value = 1;
      return;
    }

    opacity.value = 0;
    opacity.value = withTiming(1, {
      duration,
      easing: Easing.out(Easing.cubic),
    });

    if (reducedMotion) {
      translateY.value = 0;
      scale.value = 1;
      return;
    }

    translateY.value = distance;
    scale.value = initialScale;
    translateY.value = withSpring(0, SPRING_GENTLE);
    scale.value = withSpring(1, SPRING_GENTLE);
  }, [
    animateOnMount,
    distance,
    duration,
    initialScale,
    opacity,
    reducedMotion,
    scale,
    transitionKey,
    translateY,
  ]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
  }));

  return (
    <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
  );
}
