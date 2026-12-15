import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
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
import * as Haptics from 'expo-haptics';
import { colors, layout, radii, spacing } from '../../theme/tokens';
import { SPRING_SMOOTH, TIMING_FAST } from './presets';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  activeIcon?: React.ComponentProps<typeof Ionicons>['name'];
  badge?: string | number;
}

export interface AnimatedSegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Pill highlight color. Defaults to Komikku Blue (`colors.accent`). */
  accentColor?: string;
  /** Compact (38pt) or standard touch-friendly (44pt). Defaults to 'md'. */
  size?: 'sm' | 'md';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

const TRACK_PADDING = 3;

export function AnimatedSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accentColor = colors.accent,
  size = 'md',
  disabled = false,
  style,
}: AnimatedSegmentedControlProps<T>) {
  const reducedMotion = useReducedMotion();
  const [trackWidth, setTrackWidth] = useState(0);
  const hasMeasuredRef = useRef(false);

  const count = Math.max(options.length, 1);
  const rawIndex = options.findIndex((opt) => opt.value === value);
  const activeIndex = rawIndex >= 0 ? rawIndex : 0;

  const innerWidth = Math.max(0, trackWidth - TRACK_PADDING * 2);
  const segmentWidth = innerWidth / count;

  const translateX = useSharedValue(0);

  useEffect(() => {
    if (segmentWidth <= 0) return;
    const target = activeIndex * segmentWidth;
    if (!hasMeasuredRef.current || reducedMotion) {
      hasMeasuredRef.current = true;
      translateX.value = reducedMotion ? withTiming(target, TIMING_FAST) : target;
    } else {
      translateX.value = withSpring(target, SPRING_SMOOTH);
    }
  }, [activeIndex, reducedMotion, segmentWidth, translateX]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    setTrackWidth((prev) => (Math.abs(prev - nextWidth) > 0.5 ? nextWidth : prev));
  }, []);

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const isCompact = size === 'sm';

  return (
    <View
      onLayout={handleLayout}
      style={[
        styles.track,
        isCompact ? styles.trackSm : styles.trackMd,
        disabled && styles.trackDisabled,
        style,
      ]}
      accessibilityRole="tablist"
    >
      {/* Fluid sliding active pill */}
      {segmentWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.activePill,
            isCompact ? styles.activePillSm : styles.activePillMd,
            {
              width: segmentWidth,
              backgroundColor: accentColor,
            },
            pillAnimatedStyle,
          ]}
        >
          {/* Subtle top specular hairline for premium iOS depth */}
          <View style={styles.pillHighlight} />
        </Animated.View>
      ) : null}

      {options.map((option) => {
        const isActive = option.value === value;
        const iconName = isActive
          ? (option.activeIcon ?? option.icon)
          : option.icon;

        return (
          <Pressable
            key={option.value}
            disabled={disabled}
            onPress={() => {
              if (disabled || option.value === value) return;
              void Haptics.selectionAsync();
              onChange(option.value);
            }}
            style={styles.segment}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive, disabled }}
            accessibilityLabel={option.label}
          >
            {iconName ? (
              <Ionicons
                name={iconName}
                size={isCompact ? 14 : 15}
                color={isActive ? colors.textOnAccent : colors.textSecondary}
                style={styles.icon}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                isCompact ? styles.labelSm : styles.labelMd,
                isActive ? styles.labelActive : styles.labelInactive,
              ]}
            >
              {option.label}
            </Text>
            {option.badge !== undefined ? (
              <View
                style={[
                  styles.badge,
                  isActive ? styles.badgeActive : styles.badgeInactive,
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    isActive ? styles.badgeTextActive : styles.badgeTextInactive,
                  ]}
                >
                  {String(option.badge)}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: TRACK_PADDING,
    position: 'relative',
    overflow: 'hidden',
  },
  trackMd: {
    height: 44,
    borderRadius: radii.md + 2,
  },
  trackSm: {
    height: 38,
    borderRadius: radii.md,
  },
  trackDisabled: {
    opacity: 0.5,
  },
  activePill: {
    position: 'absolute',
    top: TRACK_PADDING,
    bottom: TRACK_PADDING,
    left: TRACK_PADDING,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 3,
  },
  activePillMd: {
    borderRadius: radii.md - 1,
  },
  activePillSm: {
    borderRadius: radii.sm + 1,
  },
  pillHighlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: layout.hairline,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  segment: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    zIndex: 1,
  },
  icon: {
    marginRight: spacing.xs + 1,
  },
  label: {
    letterSpacing: -0.1,
  },
  labelMd: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  labelSm: {
    fontSize: 12.5,
    lineHeight: 16,
  },
  labelActive: {
    fontWeight: '600',
    color: colors.textOnAccent,
  },
  labelInactive: {
    fontWeight: '500',
    color: colors.textSecondary,
  },
  badge: {
    marginLeft: spacing.xs + 1,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  badgeInactive: {
    backgroundColor: colors.card,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  badgeTextActive: {
    color: colors.textOnAccent,
  },
  badgeTextInactive: {
    color: colors.textSecondary,
  },
});
