import React, { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPRING_SNAPPY, TIMING_SMOOTH } from '../../src/components';
import { useVaultStore } from '../../src/store';
import { colors, layout } from '../../src/theme/tokens';

function resolveIconColor(color: unknown): string {
  return typeof color === 'string' ? color : '#8E8E93';
}

interface AnimatedTabIconProps {
  name: React.ComponentProps<typeof Ionicons>['name'];
  size: number;
  color: unknown;
  focused: boolean;
}

function AnimatedTabIcon({ name, size, color, focused }: AnimatedTabIconProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const translateY = useSharedValue(0);
  const prevFocusedRef = useRef(focused);

  useEffect(() => {
    const justFocused = focused && !prevFocusedRef.current;
    prevFocusedRef.current = focused;

    if (reducedMotion) {
      scale.value = 1;
      translateY.value = 0;
      return;
    }

    if (justFocused) {
      scale.value = withSequence(
        withSpring(1.18, { damping: 14, stiffness: 420, mass: 0.65 }),
        withSpring(1.04, SPRING_SNAPPY),
      );
      translateY.value = withSpring(-1.5, SPRING_SNAPPY);
    } else if (focused) {
      scale.value = withSpring(1.04, SPRING_SNAPPY);
      translateY.value = withSpring(-1.5, SPRING_SNAPPY);
    } else {
      scale.value = withSpring(1, SPRING_SNAPPY);
      translateY.value = withSpring(0, SPRING_SNAPPY);
    }
  }, [focused, reducedMotion, scale, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.iconWrap, animatedStyle]}>
      <Ionicons name={name} size={size} color={resolveIconColor(color)} />
    </Animated.View>
  );
}

function AnimatedTabBarBackground({ isUnlocked }: { isUnlocked: boolean }) {
  const progress = useSharedValue(isUnlocked ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(isUnlocked ? 1 : 0, {
      duration: 280,
      easing: TIMING_SMOOTH.easing,
    });
  }, [isUnlocked, progress]);

  const tintStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      ['rgba(10, 10, 12, 0.80)', 'rgba(20, 10, 30, 0.82)'],
    ),
  }));

  const topLineStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      ['rgba(91, 141, 239, 0.24)', 'rgba(168, 85, 247, 0.52)'],
    ),
  }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <BlurView intensity={85} tint="dark" style={StyleSheet.absoluteFill} />
      <Animated.View style={[StyleSheet.absoluteFill, tintStyle]} />
      <Animated.View style={[styles.topAccentLine, topLineStyle]} />
    </View>
  );
}

export default function TabsLayout() {
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const insets = useSafeAreaInsets();

  const activeTint = isUnlocked ? colors.vault : colors.accent;
  const tabHeight = 56 + Math.max(insets.bottom, Platform.OS === 'ios' ? 20 : 8);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: activeTint,
        tabBarInactiveTintColor: '#8E8E93',
        tabBarLabelStyle: styles.tabLabel,
        tabBarStyle: {
          position: 'absolute',
          backgroundColor: 'transparent',
          borderTopWidth: 0,
          height: tabHeight,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, Platform.OS === 'ios' ? 20 : 8),
          elevation: 0,
        },
        tabBarBackground: () => (
          <AnimatedTabBarBackground isUnlocked={isUnlocked} />
        ),
        sceneStyle: {
          backgroundColor: colors.canvas,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: isUnlocked ? 'Vault' : 'Library',
          tabBarIcon: ({ color, size, focused }) => (
            <AnimatedTabIcon
              name={
                isUnlocked
                  ? focused
                    ? 'lock-open'
                    : 'lock-open-outline'
                  : focused
                    ? 'library'
                    : 'library-outline'
              }
              size={size}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="updates"
        options={{
          title: 'Updates',
          tabBarIcon: ({ color, size, focused }) => (
            <AnimatedTabIcon
              name={focused ? 'sparkles' : 'sparkles-outline'}
              size={size}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'History',
          tabBarIcon: ({ color, size, focused }) => (
            <AnimatedTabIcon
              name={focused ? 'time' : 'time-outline'}
              size={size}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="browse"
        options={{
          title: 'Browse',
          tabBarIcon: ({ color, size, focused }) => (
            <AnimatedTabIcon
              name={focused ? 'compass' : 'compass-outline'}
              size={size}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarIcon: ({ color, size, focused }) => (
            <AnimatedTabIcon
              name={
                focused
                  ? 'ellipsis-horizontal-circle'
                  : 'ellipsis-horizontal-circle-outline'
              }
              size={size}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  topAccentLine: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: layout.hairline,
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
});
