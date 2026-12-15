import React, { useCallback } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import {
  AnimatedPressable,
  AnimatedSegmentedControl,
  AnimatedSheet,
  LAYOUT_SPRING,
  type SegmentedOption,
} from '../../components/motion';
import type { ReadingMode } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';

export type PreloadPageCount = 3 | 4 | 5;

type PreloadOptionKey = '3' | '4' | '5';

export interface ReaderSettingsSheetProps {
  visible: boolean;
  readingMode: ReadingMode;
  /** Optional indicator showing that this manga uses a per-series mode override */
  isPerMangaOverride?: boolean;
  preloadCount: number;
  autoNextChapter: boolean;
  showPageNumber: boolean;
  tapZonesEnabled: boolean;
  onClose: () => void;
  onChangeReadingMode: (mode: ReadingMode) => void;
  onChangePreloadCount: (count: PreloadPageCount) => void;
  onChangeAutoNextChapter: (enabled: boolean) => void;
  onChangeShowPageNumber: (enabled: boolean) => void;
  onChangeTapZonesEnabled: (enabled: boolean) => void;
}

const READING_MODE_OPTIONS: readonly SegmentedOption<ReadingMode>[] = [
  {
    value: 'webtoon',
    label: 'Webtoon',
    icon: 'swap-vertical',
  },
  {
    value: 'manga_rtl',
    label: 'Manga RTL',
    icon: 'book-outline',
    activeIcon: 'book',
  },
];

const PRELOAD_SEGMENT_OPTIONS: readonly SegmentedOption<PreloadOptionKey>[] = [
  { value: '3', label: '3 pages' },
  { value: '4', label: '4 pages' },
  { value: '5', label: '5 pages' },
];

export const ReaderSettingsSheet: React.FC<ReaderSettingsSheetProps> = ({
  visible,
  readingMode,
  isPerMangaOverride = true,
  preloadCount,
  autoNextChapter,
  showPageNumber,
  tapZonesEnabled,
  onClose,
  onChangeReadingMode,
  onChangePreloadCount,
  onChangeAutoNextChapter,
  onChangeShowPageNumber,
  onChangeTapZonesEnabled,
}) => {
  const normalizedPreload: PreloadPageCount =
    preloadCount <= 3 ? 3 : preloadCount >= 5 ? 5 : 4;
  const preloadKey: PreloadOptionKey = String(
    normalizedPreload,
  ) as PreloadOptionKey;

  const handleSelectMode = useCallback(
    (mode: ReadingMode) => {
      if (mode === readingMode) {
        return;
      }
      onChangeReadingMode(mode);
    },
    [readingMode, onChangeReadingMode],
  );

  const handleSelectPreload = useCallback(
    (key: PreloadOptionKey) => {
      const nextCount = Number(key) as PreloadPageCount;
      if (nextCount === normalizedPreload) {
        return;
      }
      onChangePreloadCount(nextCount);
    },
    [normalizedPreload, onChangePreloadCount],
  );

  const handleToggleAutoNext = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeAutoNextChapter(value);
    },
    [onChangeAutoNextChapter],
  );

  const handleTogglePageNumber = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeShowPageNumber(value);
    },
    [onChangeShowPageNumber],
  );

  const handleToggleTapZones = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeTapZonesEnabled(value);
    },
    [onChangeTapZonesEnabled],
  );

  const tapZonesDescription =
    readingMode === 'webtoon'
      ? 'Top & bottom scroll 75%, center toggles controls'
      : 'Left advances page, right goes back, center toggles controls';

  return (
    <AnimatedSheet visible={visible} onClose={onClose} maxHeight="86%">
      <View style={styles.sheetContent}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.headerTitle}>Reader Settings</Text>
            {isPerMangaOverride ? (
              <Text style={styles.headerSubtitle}>
                Reading mode saves per series
              </Text>
            ) : null}
          </View>
          <AnimatedPressable
            onPress={onClose}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.closeButton}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Ionicons name="close" size={19} color={colors.textSecondary} />
          </AnimatedPressable>
        </View>

        {/* Reading Mode Segmented Control */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>READING MODE</Text>
          <AnimatedSegmentedControl<ReadingMode>
            options={READING_MODE_OPTIONS}
            value={readingMode}
            onChange={handleSelectMode}
            accentColor={colors.accent}
            size="md"
          />
        </View>

        {/* Preload Pages Ahead Segmented Control */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionLabelInline}>PRELOAD PAGES AHEAD</Text>
            <Text style={styles.sectionHint}>
              {normalizedPreload} pages buffered
            </Text>
          </View>
          <AnimatedSegmentedControl<PreloadOptionKey>
            options={PRELOAD_SEGMENT_OPTIONS}
            value={preloadKey}
            onChange={handleSelectPreload}
            accentColor={colors.accent}
            size="sm"
          />
        </View>

        {/* Toggle Switches */}
        <Animated.View layout={LAYOUT_SPRING} style={styles.switchesCard}>
          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text style={styles.switchTitle}>
                Auto-transition next chapter
              </Text>
              <Text style={styles.switchSubtitle}>
                Seamlessly advance when reaching chapter end
              </Text>
            </View>
            <Switch
              value={autoNextChapter}
              onValueChange={handleToggleAutoNext}
              trackColor={{
                false: colors.border,
                true: colors.accent,
              }}
              thumbColor={colors.textPrimary}
              ios_backgroundColor={colors.border}
            />
          </View>

          <View style={styles.hairlineDivider} />

          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text style={styles.switchTitle}>Show page number</Text>
              <Text style={styles.switchSubtitle}>
                Floating counter while controls are hidden
              </Text>
            </View>
            <Switch
              value={showPageNumber}
              onValueChange={handleTogglePageNumber}
              trackColor={{
                false: colors.border,
                true: colors.accent,
              }}
              thumbColor={colors.textPrimary}
              ios_backgroundColor={colors.border}
            />
          </View>

          <View style={styles.hairlineDivider} />

          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text style={styles.switchTitle}>Tap zones</Text>
              <Text style={styles.switchSubtitle}>{tapZonesDescription}</Text>
            </View>
            <Switch
              value={tapZonesEnabled}
              onValueChange={handleToggleTapZones}
              trackColor={{
                false: colors.border,
                true: colors.accent,
              }}
              thumbColor={colors.textPrimary}
              ios_backgroundColor={colors.border}
            />
          </View>
        </Animated.View>
      </View>
    </AnimatedSheet>
  );
};

const styles = StyleSheet.create({
  sheetContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    paddingBottom: spacing.md + 2,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: colors.textTertiary,
    marginTop: 2,
  },
  closeButton: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  sectionLabelInline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.textTertiary,
  },
  sectionHint: {
    fontSize: 12,
    color: colors.accent,
    fontWeight: '500',
  },
  switchesCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md + 2,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  switchTextWrap: {
    flex: 1,
  },
  switchTitle: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  switchSubtitle: {
    fontSize: 12,
    color: colors.textTertiary,
    marginTop: 2,
  },
  hairlineDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
  },
});
