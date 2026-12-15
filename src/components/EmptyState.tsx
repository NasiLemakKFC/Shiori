import React, { useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import { AnimatedPressable, SPRING_GENTLE, TIMING_SMOOTH } from './motion';

export interface EmptyStateProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  accentColor?: string;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  onAction,
  accentColor = colors.accent,
  compact = false,
  style,
}: EmptyStateProps) {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(0);
  const scale = useSharedValue(reducedMotion ? 1 : 0.96);
  const translateY = useSharedValue(reducedMotion ? 0 : 8);

  useEffect(() => {
    opacity.value = withTiming(1, TIMING_SMOOTH);
    if (!reducedMotion) {
      scale.value = withSpring(1, SPRING_GENTLE);
      translateY.value = withSpring(0, SPRING_GENTLE);
    }
  }, [opacity, reducedMotion, scale, translateY]);

  const entranceStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
  }));

  const isVaultAccent = accentColor === colors.vault;
  const mutedBg = isVaultAccent ? colors.vaultMuted : colors.accentMuted;
  const ringBorder = isVaultAccent ? colors.vaultBorder : colors.border;

  return (
    <Animated.View
      style={[
        styles.container,
        compact && styles.containerCompact,
        style,
        entranceStyle,
      ]}
    >
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: mutedBg, borderColor: ringBorder },
        ]}
      >
        <Ionicons name={icon} size={compact ? 26 : 32} color={accentColor} />
      </View>

      <Text style={styles.title}>{title}</Text>

      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}

      {actionLabel && onAction ? (
        <AnimatedPressable
          onPress={onAction}
          pressScale={0.96}
          haptic="light"
          style={[styles.button, { backgroundColor: accentColor }]}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <Text style={styles.buttonText}>{actionLabel}</Text>
        </AnimatedPressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxxl,
    paddingVertical: spacing.xxxl * 1.5,
  },
  containerCompact: {
    flex: 0,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  title: {
    ...typography.headline,
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  subtitle: {
    ...typography.subheadline,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 300,
  },
  button: {
    marginTop: spacing.xl,
    minHeight: 44,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    ...typography.subheadline,
    fontWeight: '600',
    color: colors.textOnAccent,
  },
});
