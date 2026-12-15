import React, { useCallback } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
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
import type { ReaderTintPreset } from './ReaderOverlay';
import type { CropBorderMode } from './WebtoonReader';

export type PreloadPageCount = 3 | 4 | 5;

type PreloadOptionKey = '3' | '4' | '5';
type DimPresetKey = '0' | '20' | '40' | '60';

const MIN_AUTO_SCROLL_SPEED = 1;
const MAX_AUTO_SCROLL_SPEED = 10;

export interface ReaderSettingsSheetProps {
  visible: boolean;
  readingMode: ReadingMode;
  /** Optional indicator showing that this manga uses a per-series mode override */
  isPerMangaOverride?: boolean;
  preloadCount: number;
  autoNextChapter: boolean;
  showPageNumber: boolean;
  tapZonesEnabled: boolean;
  /** Continuous multi-chapter webtoon streaming (defaults to true) */
  continuousScroll?: boolean;
  /** Extra-dim AMOLED overlay opacity 0..0.75 (defaults to 0) */
  dimLevel?: number;
  /** Pure-JS color tint overlay preset (defaults to 'none') */
  tintPreset?: ReaderTintPreset;
  /** Webtoon auto-scroll enabled (defaults to false) */
  autoScrollEnabled?: boolean;
  /** Webtoon auto-scroll speed 1..10 (defaults to 3) */
  autoScrollSpeed?: number;
  /** Border crop & seamless webtoon stitch mode (defaults to 'seamless') */
  cropBorders?: CropBorderMode;
  onClose: () => void;
  onChangeReadingMode: (mode: ReadingMode) => void;
  onChangePreloadCount: (count: PreloadPageCount) => void;
  onChangeAutoNextChapter: (enabled: boolean) => void;
  onChangeShowPageNumber: (enabled: boolean) => void;
  onChangeTapZonesEnabled: (enabled: boolean) => void;
  onChangeContinuousScroll?: (enabled: boolean) => void;
  onChangeDimLevel?: (level: number) => void;
  onChangeTintPreset?: (preset: ReaderTintPreset) => void;
  onChangeAutoScrollEnabled?: (enabled: boolean) => void;
  onChangeAutoScrollSpeed?: (speed: number) => void;
  onChangeCropBorders?: (mode: CropBorderMode) => void;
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

const DIM_PRESET_OPTIONS: readonly SegmentedOption<DimPresetKey>[] = [
  { value: '0', label: '0%' },
  { value: '20', label: '20%' },
  { value: '40', label: '40%' },
  { value: '60', label: '60%' },
];

const TINT_PRESET_OPTIONS: readonly SegmentedOption<ReaderTintPreset>[] = [
  { value: 'none', label: 'Off' },
  { value: 'warm', label: 'Warm' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'blue_filter', label: 'Blue' },
];

const CROP_BORDER_OPTIONS: readonly SegmentedOption<CropBorderMode>[] = [
  { value: 'off', label: 'Off' },
  { value: 'seamless', label: 'Seamless' },
  { value: 'strong', label: 'Strong' },
];

function dimLevelToPresetKey(dimLevel: number): DimPresetKey {
  const pct = Math.round(Math.max(0, Math.min(0.75, dimLevel)) * 100);
  if (pct < 10) return '0';
  if (pct < 30) return '20';
  if (pct < 50) return '40';
  return '60';
}

export const ReaderSettingsSheet: React.FC<ReaderSettingsSheetProps> = ({
  visible,
  readingMode,
  isPerMangaOverride = true,
  preloadCount,
  autoNextChapter,
  showPageNumber,
  tapZonesEnabled,
  continuousScroll = true,
  dimLevel = 0,
  tintPreset = 'none',
  autoScrollEnabled = false,
  autoScrollSpeed = 3,
  cropBorders = 'seamless',
  onClose,
  onChangeReadingMode,
  onChangePreloadCount,
  onChangeAutoNextChapter,
  onChangeShowPageNumber,
  onChangeTapZonesEnabled,
  onChangeContinuousScroll,
  onChangeDimLevel,
  onChangeTintPreset,
  onChangeAutoScrollEnabled,
  onChangeAutoScrollSpeed,
  onChangeCropBorders,
}) => {
  const normalizedPreload: PreloadPageCount =
    preloadCount <= 3 ? 3 : preloadCount >= 5 ? 5 : 4;
  const preloadKey: PreloadOptionKey = String(
    normalizedPreload,
  ) as PreloadOptionKey;

  const dimKey = dimLevelToPresetKey(dimLevel);
  const dimPercentDisplay = Math.round(
    Math.max(0, Math.min(0.75, dimLevel)) * 100,
  );
  const clampedSpeed = Math.max(
    MIN_AUTO_SCROLL_SPEED,
    Math.min(MAX_AUTO_SCROLL_SPEED, Math.round(autoScrollSpeed)),
  );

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

  const handleSelectDimPreset = useCallback(
    (key: DimPresetKey) => {
      const nextLevel = Number(key) / 100;
      onChangeDimLevel?.(nextLevel);
    },
    [onChangeDimLevel],
  );

  const handleSelectTintPreset = useCallback(
    (preset: ReaderTintPreset) => {
      if (preset === tintPreset) {
        return;
      }
      onChangeTintPreset?.(preset);
    },
    [tintPreset, onChangeTintPreset],
  );

  const handleSelectCropBorders = useCallback(
    (mode: CropBorderMode) => {
      if (mode === cropBorders) {
        return;
      }
      onChangeCropBorders?.(mode);
    },
    [cropBorders, onChangeCropBorders],
  );

  const handleToggleContinuousScroll = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeContinuousScroll?.(value);
    },
    [onChangeContinuousScroll],
  );

  const handleToggleAutoScroll = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeAutoScrollEnabled?.(value);
    },
    [onChangeAutoScrollEnabled],
  );

  const handleDecreaseSpeed = useCallback(() => {
    const next = Math.max(MIN_AUTO_SCROLL_SPEED, clampedSpeed - 1);
    if (next !== clampedSpeed) {
      void Haptics.selectionAsync();
      onChangeAutoScrollSpeed?.(next);
    }
  }, [clampedSpeed, onChangeAutoScrollSpeed]);

  const handleIncreaseSpeed = useCallback(() => {
    const next = Math.min(MAX_AUTO_SCROLL_SPEED, clampedSpeed + 1);
    if (next !== clampedSpeed) {
      void Haptics.selectionAsync();
      onChangeAutoScrollSpeed?.(next);
    }
  }, [clampedSpeed, onChangeAutoScrollSpeed]);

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
    <AnimatedSheet visible={visible} onClose={onClose} maxHeight="88%">
      <View style={styles.sheetOuter}>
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

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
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

          {/* Crop Borders Segmented Control */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionLabelInline}>CROP BORDERS</Text>
              <Text style={styles.sectionHint}>
                {cropBorders === 'off'
                  ? 'Off'
                  : cropBorders === 'strong'
                    ? 'Edge + side trim'
                    : 'No page lines'}
              </Text>
            </View>
            <AnimatedSegmentedControl<CropBorderMode>
              options={CROP_BORDER_OPTIONS}
              value={cropBorders}
              onChange={handleSelectCropBorders}
              accentColor={colors.accent}
              size="sm"
            />
            <Text style={styles.sectionDescription}>
              Seamless hides page-end lines; Strong trims side &amp; edge scan
              borders.
            </Text>
          </View>

          {/* Extra Dim Presets (AMOLED Night Reading) */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionLabelInline}>EXTRA DIM</Text>
              <Text style={styles.sectionHint}>
                {dimPercentDisplay === 0
                  ? 'Off'
                  : `${dimPercentDisplay}% dimmer`}
              </Text>
            </View>
            <AnimatedSegmentedControl<DimPresetKey>
              options={DIM_PRESET_OPTIONS}
              value={dimKey}
              onChange={handleSelectDimPreset}
              accentColor={colors.accent}
              size="sm"
            />
          </View>

          {/* Color Tint Presets */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>COLOR TINT</Text>
            <AnimatedSegmentedControl<ReaderTintPreset>
              options={TINT_PRESET_OPTIONS}
              value={tintPreset}
              onChange={handleSelectTintPreset}
              accentColor={colors.accent}
              size="sm"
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
                <Text style={styles.switchTitle}>Continuous Webtoon Scroll</Text>
                <Text style={styles.switchSubtitle}>
                  Stream chapters seamlessly with 75% auto-preload
                </Text>
              </View>
              <Switch
                value={continuousScroll}
                onValueChange={handleToggleContinuousScroll}
                trackColor={{
                  false: colors.border,
                  true: colors.accent,
                }}
                thumbColor={colors.textPrimary}
                ios_backgroundColor={colors.border}
              />
            </View>

            <View style={styles.hairlineDivider} />

            {readingMode === 'webtoon' ? (
              <>
                <View style={styles.switchRow}>
                  <View style={styles.switchTextWrap}>
                    <Text style={styles.switchTitle}>Webtoon Auto-Scroll</Text>
                    <Text style={styles.switchSubtitle}>
                      Hands-free vertical scrolling (pauses on touch)
                    </Text>
                  </View>
                  <Switch
                    value={autoScrollEnabled}
                    onValueChange={handleToggleAutoScroll}
                    trackColor={{
                      false: colors.border,
                      true: colors.accent,
                    }}
                    thumbColor={colors.textPrimary}
                    ios_backgroundColor={colors.border}
                  />
                </View>

                <View style={styles.speedRow}>
                  <Text style={styles.speedLabel}>Auto-Scroll Speed</Text>
                  <View style={styles.speedStepper}>
                    <AnimatedPressable
                      onPress={handleDecreaseSpeed}
                      disabled={clampedSpeed <= MIN_AUTO_SCROLL_SPEED}
                      pressScale={0.9}
                      haptic="selection"
                      style={[
                        styles.speedButton,
                        clampedSpeed <= MIN_AUTO_SCROLL_SPEED &&
                          styles.speedButtonDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Decrease auto-scroll speed"
                    >
                      <Ionicons
                        name="remove"
                        size={16}
                        color={colors.textPrimary}
                      />
                    </AnimatedPressable>
                    <Text style={styles.speedValue}>{clampedSpeed}x</Text>
                    <AnimatedPressable
                      onPress={handleIncreaseSpeed}
                      disabled={clampedSpeed >= MAX_AUTO_SCROLL_SPEED}
                      pressScale={0.9}
                      haptic="selection"
                      style={[
                        styles.speedButton,
                        clampedSpeed >= MAX_AUTO_SCROLL_SPEED &&
                          styles.speedButtonDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Increase auto-scroll speed"
                    >
                      <Ionicons
                        name="add"
                        size={16}
                        color={colors.textPrimary}
                      />
                    </AnimatedPressable>
                  </View>
                </View>

                <View style={styles.hairlineDivider} />
              </>
            ) : null}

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
        </ScrollView>
      </View>
    </AnimatedSheet>
  );
};

const styles = StyleSheet.create({
  sheetOuter: {
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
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
  sectionDescription: {
    fontSize: 12,
    color: colors.textTertiary,
    marginTop: spacing.xs + 2,
    lineHeight: 16,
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
  speedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.md,
  },
  speedLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  speedStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  speedButton: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedButtonDisabled: {
    opacity: 0.35,
  },
  speedValue: {
    minWidth: 28,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  hairlineDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
  },
});
