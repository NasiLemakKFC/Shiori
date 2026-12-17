import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors, layout, radii, spacing } from '../theme/tokens';
import { SPRING_SNAPPY, TIMING_FAST } from './motion';

export interface MangaOverflowMenuProps {
  visible: boolean;
  onClose: () => void;
  /** Top offset (in px) where the popover should anchor below the header button. */
  anchorTop: number;
  inLibrary: boolean;
  hasNotes: boolean;
  accentColor?: string;
  onSelect: () => void;
  onShare: () => void;
  onEditCategory: () => void;
  onNotes: () => void;
  onMigrate: () => void;
  onRefresh: () => void;
  onResetProgress: () => void;
  onToggleLibrary: () => void;
  onOpenWebView: () => void;
}

interface MenuItemConfig {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  destructive?: boolean;
  showDot?: boolean;
  dividerBefore?: boolean;
  onPress: () => void;
}

export function MangaOverflowMenu({
  visible,
  onClose,
  anchorTop,
  inLibrary,
  hasNotes,
  accentColor = colors.accent,
  onSelect,
  onShare,
  onEditCategory,
  onNotes,
  onMigrate,
  onRefresh,
  onResetProgress,
  onToggleLibrary,
  onOpenWebView,
}: MangaOverflowMenuProps) {
  const reducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const progress = useSharedValue(visible ? 1 : 0);

  const handleFinishClose = useCallback(() => {
    if (!visibleRef.current) {
      setMounted(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = reducedMotion
        ? withTiming(1, TIMING_FAST)
        : withSpring(1, SPRING_SNAPPY);
    } else if (mounted) {
      progress.value = withTiming(0, { duration: 140 }, (finished) => {
        if (finished) {
          scheduleOnRN(handleFinishClose);
        }
      });
    }
  }, [visible, mounted, reducedMotion, progress, handleFinishClose]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const popoverStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: progress.value };
    }
    const scale = interpolate(progress.value, [0, 1], [0.9, 1]);
    const translateY = interpolate(progress.value, [0, 1], [-10, 0]);
    const translateX = interpolate(progress.value, [0, 1], [10, 0]);
    return {
      opacity: interpolate(progress.value, [0, 0.35, 1], [0, 1, 1]),
      transform: [{ translateX }, { translateY }, { scale }],
    };
  }, [reducedMotion]);

  const handleTrigger = useCallback(
    (action: () => void, destructive = false) => {
      void (destructive
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        : Haptics.selectionAsync());
      onClose();
      // Defer action slightly so the popover dismisses cleanly before native alerts/modals
      setTimeout(() => {
        action();
      }, 150);
    },
    [onClose],
  );

  if (!mounted) {
    return null;
  }

  const items: MenuItemConfig[] = [
    {
      key: 'select',
      label: 'Select',
      icon: 'checkmark-circle-outline',
      onPress: onSelect,
    },
    {
      key: 'share',
      label: 'Share',
      icon: 'share-outline',
      onPress: onShare,
    },
    {
      key: 'edit-category',
      label: 'Edit Category',
      icon: 'pricetag-outline',
      onPress: onEditCategory,
    },
    {
      key: 'notes',
      label: 'Notes',
      icon: 'document-text-outline',
      showDot: hasNotes,
      onPress: onNotes,
    },
    {
      key: 'migrate',
      label: 'Migrate',
      icon: 'swap-horizontal-outline',
      onPress: onMigrate,
    },
    {
      key: 'refresh',
      label: 'Refresh',
      icon: 'refresh-outline',
      dividerBefore: true,
      onPress: onRefresh,
    },
    {
      key: 'reset-progress',
      label: 'Reset reading progress',
      icon: 'arrow-undo-outline',
      onPress: onResetProgress,
    },
    {
      key: 'library',
      label: inLibrary ? 'Remove from library' : 'Add to library',
      icon: inLibrary ? 'trash-outline' : 'bookmark-outline',
      destructive: inLibrary,
      onPress: onToggleLibrary,
    },
    {
      key: 'webview',
      label: 'Open in Web View',
      icon: 'globe-outline',
      dividerBefore: true,
      onPress: onOpenWebView,
    },
  ];

  return (
    <Modal
      visible={mounted}
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.scrim, backdropStyle]}
        />
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
        />

        <Animated.View
          style={[
            styles.popover,
            { top: anchorTop },
            popoverStyle,
          ]}
        >
          <BlurView
            intensity={85}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.popoverTint} />

          <View style={styles.list}>
            {items.map((item, idx) => (
              <React.Fragment key={item.key}>
                {item.dividerBefore ? (
                  <View style={styles.groupDivider} />
                ) : idx > 0 ? (
                  <View style={styles.itemDivider} />
                ) : null}

                <Pressable
                  onPress={() => handleTrigger(item.onPress, item.destructive)}
                  style={({ pressed }) => [
                    styles.row,
                    pressed && styles.rowPressed,
                  ]}
                  accessibilityRole="menuitem"
                  accessibilityLabel={item.label}
                >
                  <Ionicons
                    name={item.icon}
                    size={19}
                    color={
                      item.destructive ? colors.danger : colors.textPrimary
                    }
                    style={styles.icon}
                  />
                  <Text
                    style={[
                      styles.label,
                      item.destructive && styles.labelDestructive,
                    ]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                  {item.showDot ? (
                    <View
                      style={[
                        styles.noteDot,
                        { backgroundColor: accentColor },
                      ]}
                    />
                  ) : null}
                </Pressable>
              </React.Fragment>
            ))}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrim: {
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
  },
  popover: {
    position: 'absolute',
    right: spacing.md,
    width: 248,
    borderRadius: radii.xl,
    overflow: 'hidden',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(28, 28, 34, 0.78)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.55,
    shadowRadius: 24,
    elevation: 18,
  },
  popoverTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(28, 28, 34, 0.72)',
  },
  list: {
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  rowPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  icon: {
    width: 22,
    textAlign: 'center',
  },
  label: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
    letterSpacing: -0.1,
  },
  labelDestructive: {
    color: colors.danger,
  },
  noteDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  itemDivider: {
    height: layout.hairline,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    marginLeft: 50,
  },
  groupDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginVertical: 2,
  },
});
