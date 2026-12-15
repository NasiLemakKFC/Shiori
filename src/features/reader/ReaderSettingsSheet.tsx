import React, { useCallback } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadingMode } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';

export type PreloadPageCount = 3 | 4 | 5;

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

const PRELOAD_OPTIONS: readonly PreloadPageCount[] = [3, 4, 5];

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
  const insets = useSafeAreaInsets();
  const normalizedPreload: PreloadPageCount =
    preloadCount <= 3 ? 3 : preloadCount >= 5 ? 5 : 4;

  const handleSelectMode = useCallback(
    (mode: ReadingMode) => {
      if (mode === readingMode) {
        return;
      }
      void Haptics.selectionAsync();
      onChangeReadingMode(mode);
    },
    [readingMode, onChangeReadingMode]
  );

  const handleSelectPreload = useCallback(
    (count: PreloadPageCount) => {
      if (count === normalizedPreload) {
        return;
      }
      void Haptics.selectionAsync();
      onChangePreloadCount(count);
    },
    [normalizedPreload, onChangePreloadCount]
  );

  const handleToggleAutoNext = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeAutoNextChapter(value);
    },
    [onChangeAutoNextChapter]
  );

  const handleTogglePageNumber = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeShowPageNumber(value);
    },
    [onChangeShowPageNumber]
  );

  const handleToggleTapZones = useCallback(
    (value: boolean) => {
      void Haptics.selectionAsync();
      onChangeTapZonesEnabled(value);
    },
    [onChangeTapZonesEnabled]
  );

  const tapZonesDescription =
    readingMode === 'webtoon'
      ? 'Top & bottom scroll 75%, center toggles controls'
      : 'Left advances page, right goes back, center toggles controls';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.modalRoot}>
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessibilityLabel="Close reader settings"
        />

        <View style={styles.sheetContainer}>
          <BlurView intensity={75} tint="dark" style={styles.blurSurface}>
            <View
              style={[
                styles.sheetContent,
                { paddingBottom: Math.max(insets.bottom, spacing.lg) + spacing.sm },
              ]}
            >
              {/* Grabber */}
              <View style={styles.grabberRow}>
                <View style={styles.grabber} />
              </View>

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
                <Pressable
                  onPress={onClose}
                  hitSlop={layout.hitSlop}
                  style={({ pressed }) => [
                    styles.closeButton,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Done"
                >
                  <Ionicons name="close" size={20} color={colors.textSecondary} />
                </Pressable>
              </View>

              {/* Reading Mode Segmented Control */}
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>READING MODE</Text>
                <View style={styles.segmentTrack}>
                  <Pressable
                    onPress={() => handleSelectMode('webtoon')}
                    style={[
                      styles.segmentItem,
                      readingMode === 'webtoon' && styles.segmentItemActive,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: readingMode === 'webtoon' }}
                  >
                    <Ionicons
                      name="swap-vertical"
                      size={16}
                      color={
                        readingMode === 'webtoon'
                          ? colors.textPrimary
                          : colors.textSecondary
                      }
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        readingMode === 'webtoon' && styles.segmentTextActive,
                      ]}
                    >
                      Webtoon
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => handleSelectMode('manga_rtl')}
                    style={[
                      styles.segmentItem,
                      readingMode === 'manga_rtl' && styles.segmentItemActive,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: readingMode === 'manga_rtl' }}
                  >
                    <Ionicons
                      name="book-outline"
                      size={16}
                      color={
                        readingMode === 'manga_rtl'
                          ? colors.textPrimary
                          : colors.textSecondary
                      }
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        readingMode === 'manga_rtl' && styles.segmentTextActive,
                      ]}
                    >
                      Manga RTL
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Preload Pages Ahead */}
              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionLabel}>PRELOAD PAGES AHEAD</Text>
                  <Text style={styles.sectionHint}>
                    {normalizedPreload} pages buffered
                  </Text>
                </View>
                <View style={styles.preloadRow}>
                  {PRELOAD_OPTIONS.map((count) => {
                    const isSelected = normalizedPreload === count;
                    return (
                      <Pressable
                        key={count}
                        onPress={() => handleSelectPreload(count)}
                        style={[
                          styles.preloadPill,
                          isSelected && styles.preloadPillActive,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[
                            styles.preloadPillText,
                            isSelected && styles.preloadPillTextActive,
                          ]}
                        >
                          {count} pages
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Toggle Switches */}
              <View style={styles.switchesCard}>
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
                    <Text style={styles.switchSubtitle}>
                      {tapZonesDescription}
                    </Text>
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
              </View>
            </View>
          </BlurView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  sheetContainer: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    overflow: 'hidden',
    borderTopWidth: layout.hairline,
    borderColor: colors.border,
  },
  blurSurface: {
    backgroundColor: 'rgba(13, 13, 15, 0.88)',
  },
  sheetContent: {
    paddingHorizontal: spacing.lg,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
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
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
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
  sectionHint: {
    fontSize: 12,
    color: colors.accent,
    fontWeight: '500',
    marginBottom: spacing.sm,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radii.md,
    padding: 3,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    paddingVertical: 10,
    borderRadius: radii.sm + 2,
  },
  segmentItemActive: {
    backgroundColor: colors.accent,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  segmentTextActive: {
    color: colors.textPrimary,
  },
  preloadRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  preloadPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preloadPillActive: {
    backgroundColor: colors.accentMuted,
    borderColor: colors.accent,
  },
  preloadPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  preloadPillTextActive: {
    color: colors.accent,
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
