import {
  Easing,
  LinearTransition,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated';

/**
 * Finely tuned iOS-calibrated Reanimated 4 physics presets for Shiori.
 * All springs are critically/near-critically damped for crisp 60/120fps
 * feel without rubbery overshoot or jank.
 */

/** Crisp tactile response for buttons, chips, and spring checkmarks. */
export const SPRING_SNAPPY: WithSpringConfig = {
  damping: 20,
  stiffness: 320,
  mass: 0.75,
};

/** Fluid motion for sliding segmented pills and bottom sheets. */
export const SPRING_SMOOTH: WithSpringConfig = {
  damping: 24,
  stiffness: 220,
  mass: 0.9,
};

/** Calm, composed settle for panel swaps and layout transitions. */
export const SPRING_GENTLE: WithSpringConfig = {
  damping: 26,
  stiffness: 170,
  mass: 1,
};

/** Fast micro-fade timing (180ms cubic ease-out). */
export const TIMING_FAST: WithTimingConfig = {
  duration: 180,
  easing: Easing.out(Easing.cubic),
};

/** Smooth surface & backdrop timing (240ms cubic ease-out). */
export const TIMING_SMOOTH: WithTimingConfig = {
  duration: 240,
  easing: Easing.out(Easing.cubic),
};

/** GPU-accelerated spring layout transition for list/container reflows. */
export const LAYOUT_SPRING = LinearTransition.springify()
  .damping(22)
  .stiffness(240)
  .mass(0.85);
