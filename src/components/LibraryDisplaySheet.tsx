import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getAllSources } from '../sources';
import {
  useLibraryStore,
  type LibraryDisplayMode,
  type LibraryFilterStatus,
  type LibraryGridColumns,
  type LibrarySortBy,
} from '../store';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import {
  AnimatedPressable,
  AnimatedSegmentedControl,
  AnimatedSheet,
  type SegmentedOption,
} from './motion';

export interface LibraryDisplaySheetProps {
  visible: boolean;
  onClose: () => void;
  accentColor?: string;
  accentBorderColor?: string;
}

const DISPLAY_MODE_OPTIONS: readonly SegmentedOption<LibraryDisplayMode>[] = [
  {
    value: 'grid',
    label: 'Grid',
    icon: 'grid-outline',
    activeIcon: 'grid',
  },
  {
    value: 'list',
    label: 'List',
    icon: 'list-outline',
    activeIcon: 'list',
  },
];

type ColumnKey = '2' | '3' | '4';

const GRID_COLUMN_OPTIONS: readonly SegmentedOption<ColumnKey>[] = [
  { value: '2', label: '2 Cols' },
  { value: '3', label: '3 Cols' },
  { value: '4', label: '4 Cols' },
];

type SortDir = 'desc' | 'asc';

const SORT_DIR_OPTIONS: readonly SegmentedOption<SortDir>[] = [
  {
    value: 'desc',
    label: 'Desc',
    icon: 'arrow-down-outline',
    activeIcon: 'arrow-down',
  },
  {
    value: 'asc',
    label: 'Asc',
    icon: 'arrow-up-outline',
    activeIcon: 'arrow-up',
  },
];

const SORT_BY_OPTIONS: readonly { value: LibrarySortBy; label: string }[] = [
  { value: 'lastRead', label: 'Last Read' },
  { value: 'alphabetical', label: 'Alphabetical' },
  { value: 'dateAdded', label: 'Date Added' },
  { value: 'unreadCount', label: 'Unread Count' },
];

const STATUS_OPTIONS: readonly { value: LibraryFilterStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
];

export function LibraryDisplaySheet({
  visible,
  onClose,
  accentColor = colors.accent,
  accentBorderColor,
}: LibraryDisplaySheetProps) {
  const displaySettings = useLibraryStore((s) => s.displaySettings);
  const updateDisplaySettings = useLibraryStore((s) => s.updateDisplaySettings);
  const resetLibraryFilters = useLibraryStore((s) => s.resetLibraryFilters);

  const sources = useMemo(() => getAllSources(), []);

  const hasActiveFilters =
    displaySettings.filterUnreadOnly ||
    displaySettings.filterDownloadedOnly ||
    displaySettings.filterStatus !== 'all' ||
    displaySettings.filterSourceId !== null;

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={accentBorderColor}
      maxHeight="86%"
      contentStyle={styles.sheetContainer}
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Display & Filter</Text>
        <AnimatedPressable
          onPress={onClose}
          pressScale={0.9}
          haptic="selection"
          hitSlop={layout.hitSlop}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close display settings"
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </AnimatedPressable>
      </View>

      <View style={styles.divider} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Display Mode */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>DISPLAY MODE</Text>
          <AnimatedSegmentedControl<LibraryDisplayMode>
            options={DISPLAY_MODE_OPTIONS}
            value={displaySettings.displayMode}
            onChange={(displayMode) => void updateDisplaySettings({ displayMode })}
            accentColor={accentColor}
            size="sm"
          />

          <View style={styles.subControl}>
            <Text style={styles.subLabel}>Grid Columns</Text>
            <AnimatedSegmentedControl<ColumnKey>
              options={GRID_COLUMN_OPTIONS}
              value={String(displaySettings.gridColumns) as ColumnKey}
              onChange={(val) =>
                void updateDisplaySettings({
                  gridColumns: Number(val) as LibraryGridColumns,
                })
              }
              accentColor={accentColor}
              size="sm"
              disabled={displaySettings.displayMode === 'list'}
            />
          </View>
        </View>

        {/* Sort */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>SORT BY</Text>
          <View style={styles.chipWrap}>
            {SORT_BY_OPTIONS.map((opt) => {
              const selected = displaySettings.sortBy === opt.value;
              return (
                <AnimatedPressable
                  key={opt.value}
                  onPress={() =>
                    void updateDisplaySettings({ sortBy: opt.value })
                  }
                  pressScale={0.95}
                  haptic="selection"
                  style={[
                    styles.chip,
                    selected && {
                      backgroundColor: accentColor,
                      borderColor: accentColor,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      selected && styles.chipTextSelected,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </AnimatedPressable>
              );
            })}
          </View>

          <View style={styles.subControl}>
            <AnimatedSegmentedControl<SortDir>
              options={SORT_DIR_OPTIONS}
              value={displaySettings.sortAsc ? 'asc' : 'desc'}
              onChange={(dir) =>
                void updateDisplaySettings({ sortAsc: dir === 'asc' })
              }
              accentColor={accentColor}
              size="sm"
            />
          </View>
        </View>

        {/* Filter */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>FILTER</Text>

          <View style={styles.switchCard}>
            <View style={styles.switchRow}>
              <View style={styles.switchLabelWrap}>
                <Text style={styles.switchTitle}>Unread Only</Text>
                <Text style={styles.switchSub}>
                  Hide series with no unread chapters
                </Text>
              </View>
              <Switch
                value={displaySettings.filterUnreadOnly}
                onValueChange={(filterUnreadOnly) =>
                  void updateDisplaySettings({ filterUnreadOnly })
                }
                trackColor={{ false: colors.border, true: accentColor }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={colors.border}
              />
            </View>

            <View style={styles.switchDivider} />

            <View style={styles.switchRow}>
              <View style={styles.switchLabelWrap}>
                <Text style={styles.switchTitle}>Downloaded Only</Text>
                <Text style={styles.switchSub}>
                  Show only series with offline chapters
                </Text>
              </View>
              <Switch
                value={displaySettings.filterDownloadedOnly}
                onValueChange={(filterDownloadedOnly) =>
                  void updateDisplaySettings({ filterDownloadedOnly })
                }
                trackColor={{ false: colors.border, true: accentColor }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={colors.border}
              />
            </View>
          </View>

          <View style={styles.subControl}>
            <Text style={styles.subLabel}>Status</Text>
            <View style={styles.chipWrap}>
              {STATUS_OPTIONS.map((opt) => {
                const selected = displaySettings.filterStatus === opt.value;
                return (
                  <AnimatedPressable
                    key={opt.value}
                    onPress={() =>
                      void updateDisplaySettings({ filterStatus: opt.value })
                    }
                    pressScale={0.95}
                    haptic="selection"
                    style={[
                      styles.chip,
                      selected && {
                        backgroundColor: accentColor,
                        borderColor: accentColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </AnimatedPressable>
                );
              })}
            </View>
          </View>

          <View style={styles.subControl}>
            <Text style={styles.subLabel}>Source</Text>
            <View style={styles.chipWrap}>
              <AnimatedPressable
                onPress={() =>
                  void updateDisplaySettings({ filterSourceId: null })
                }
                pressScale={0.95}
                haptic="selection"
                style={[
                  styles.chip,
                  displaySettings.filterSourceId === null && {
                    backgroundColor: accentColor,
                    borderColor: accentColor,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    displaySettings.filterSourceId === null &&
                      styles.chipTextSelected,
                  ]}
                >
                  All
                </Text>
              </AnimatedPressable>

              {sources.map((src) => {
                const selected = displaySettings.filterSourceId === src.id;
                return (
                  <AnimatedPressable
                    key={src.id}
                    onPress={() =>
                      void updateDisplaySettings({
                        filterSourceId: selected ? null : src.id,
                      })
                    }
                    pressScale={0.95}
                    haptic="selection"
                    style={[
                      styles.chip,
                      selected && {
                        backgroundColor: accentColor,
                        borderColor: accentColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                    >
                      {src.name}
                    </Text>
                  </AnimatedPressable>
                );
              })}
            </View>
          </View>
        </View>

        {/* Card Badges */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>CARD BADGES</Text>
          <View style={styles.switchCard}>
            <View style={styles.switchRow}>
              <View style={styles.switchLabelWrap}>
                <Text style={styles.switchTitle}>Show Source Badge</Text>
                <Text style={styles.switchSub}>
                  Display compact source monogram on covers
                </Text>
              </View>
              <Switch
                value={displaySettings.showSourceBadge}
                onValueChange={(showSourceBadge) =>
                  void updateDisplaySettings({ showSourceBadge })
                }
                trackColor={{ false: colors.border, true: accentColor }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={colors.border}
              />
            </View>

            <View style={styles.switchDivider} />

            <View style={styles.switchRow}>
              <View style={styles.switchLabelWrap}>
                <Text style={styles.switchTitle}>Show Downloaded Badge</Text>
                <Text style={styles.switchSub}>
                  Display green offline chapter count on covers
                </Text>
              </View>
              <Switch
                value={displaySettings.showDownloadedBadge}
                onValueChange={(showDownloadedBadge) =>
                  void updateDisplaySettings({ showDownloadedBadge })
                }
                trackColor={{ false: colors.border, true: accentColor }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={colors.border}
              />
            </View>

            <View style={styles.switchDivider} />

            <View style={styles.switchRow}>
              <View style={styles.switchLabelWrap}>
                <Text style={styles.switchTitle}>
                  Show Quick-Resume Play Button
                </Text>
                <Text style={styles.switchSub}>
                  Jump straight into the next chapter from Library
                </Text>
              </View>
              <Switch
                value={displaySettings.showQuickResume}
                onValueChange={(showQuickResume) =>
                  void updateDisplaySettings({ showQuickResume })
                }
                trackColor={{ false: colors.border, true: accentColor }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={colors.border}
              />
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Footer */}
      <View style={styles.footer}>
        <AnimatedPressable
          onPress={() => void resetLibraryFilters()}
          pressScale={0.96}
          haptic="selection"
          disabled={!hasActiveFilters}
          style={[
            styles.resetBtn,
            !hasActiveFilters && styles.resetBtnDisabled,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Reset library filters"
        >
          <Text
            style={[
              styles.resetBtnText,
              !hasActiveFilters && styles.resetBtnTextDisabled,
            ]}
          >
            Reset Filters
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={onClose}
          pressScale={0.97}
          haptic="selection"
          style={[styles.doneBtn, { backgroundColor: accentColor }]}
          accessibilityRole="button"
          accessibilityLabel="Done"
        >
          <Text style={styles.doneBtnText}>Done</Text>
        </AnimatedPressable>
      </View>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    paddingHorizontal: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    ...typography.title3,
    color: colors.textPrimary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.xl,
  },
  section: {
    gap: spacing.sm + 2,
  },
  sectionLabel: {
    ...typography.caption2,
    color: colors.textTertiary,
    letterSpacing: 0.7,
  },
  subControl: {
    gap: spacing.xs + 2,
    marginTop: spacing.xs,
  },
  subLabel: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  chipTextSelected: {
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  switchCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  switchLabelWrap: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  switchSub: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  switchDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
  },
  resetBtn: {
    height: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnDisabled: {
    opacity: 0.45,
  },
  resetBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  resetBtnTextDisabled: {
    color: colors.textTertiary,
  },
  doneBtn: {
    flex: 1,
    height: 46,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
});
