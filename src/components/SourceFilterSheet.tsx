import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import type { SourceFilterConfig, SourceFilterOptions } from '../types/manga';
import {
  AnimatedPressable,
  AnimatedSegmentedControl,
  AnimatedSheet,
  type SegmentedOption,
} from './motion';

export interface SourceFilterSheetProps {
  visible: boolean;
  sourceName: string;
  config: SourceFilterConfig | null;
  loadingConfig?: boolean;
  value: SourceFilterOptions;
  onApply: (filters: SourceFilterOptions) => void;
  onReset: () => void;
  onClose: () => void;
}

type SortOrder = 'desc' | 'asc';

const ORDER_OPTIONS: readonly SegmentedOption<SortOrder>[] = [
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

export function countActiveSourceFilters(
  filters: SourceFilterOptions,
  defaultSort?: string,
): number {
  let count = 0;
  if (filters.status) count += 1;
  if (filters.type) count += 1;
  if (filters.genres?.length) count += filters.genres.length;
  if (filters.excludeGenres?.length) count += filters.excludeGenres.length;
  if (filters.sort && filters.sort !== defaultSort) count += 1;
  if (filters.order === 'asc') count += 1;
  return count;
}

export function SourceFilterSheet({
  visible,
  sourceName,
  config,
  loadingConfig = false,
  value,
  onApply,
  onReset,
  onClose,
}: SourceFilterSheetProps) {
  const [draft, setDraft] = useState<SourceFilterOptions>(value);
  const [genreQuery, setGenreQuery] = useState('');

  // Sync draft when sheet opens
  useEffect(() => {
    if (visible) {
      setDraft({
        sort: value.sort,
        order: value.order,
        status: value.status,
        type: value.type,
        genres: value.genres ? [...value.genres] : [],
        excludeGenres: value.excludeGenres ? [...value.excludeGenres] : [],
      });
      setGenreQuery('');
    }
  }, [visible, value]);

  const effectiveSort = draft.sort ?? config?.defaultSort ?? config?.sorts[0]?.value;
  const effectiveOrder: SortOrder = draft.order ?? 'desc';
  const includedGenres = draft.genres ?? [];
  const excludedGenres = draft.excludeGenres ?? [];

  const activeCount = useMemo(
    () => countActiveSourceFilters(draft, config?.defaultSort),
    [draft, config?.defaultSort],
  );

  const filteredGenres = useMemo(() => {
    if (!config?.genres) return [];
    const q = genreQuery.trim().toLowerCase();
    if (!q) return config.genres;
    return config.genres.filter((g) => g.label.toLowerCase().includes(q));
  }, [config?.genres, genreQuery]);

  const handleToggleGenre = useCallback(
    (genreValue: string) => {
      const supportsExclude = Boolean(config?.supportsExcludeGenres);
      setDraft((prev) => {
        const inc = new Set(prev.genres ?? []);
        const exc = new Set(prev.excludeGenres ?? []);

        if (inc.has(genreValue)) {
          inc.delete(genreValue);
          if (supportsExclude) {
            exc.add(genreValue);
          }
        } else if (exc.has(genreValue)) {
          exc.delete(genreValue);
        } else {
          inc.add(genreValue);
        }

        return {
          ...prev,
          genres: Array.from(inc),
          excludeGenres: Array.from(exc),
        };
      });
    },
    [config?.supportsExcludeGenres],
  );

  const handleResetPress = useCallback(() => {
    setDraft({});
    setGenreQuery('');
    onReset();
    onClose();
  }, [onReset, onClose]);

  const handleApplyPress = useCallback(() => {
    const cleaned: SourceFilterOptions = {};
    if (draft.sort && draft.sort !== config?.defaultSort) {
      cleaned.sort = draft.sort;
    } else if (draft.sort && countActiveSourceFilters(draft, config?.defaultSort) > 0) {
      cleaned.sort = draft.sort;
    }
    if (config?.supportsOrder && draft.order) {
      cleaned.order = draft.order;
    }
    if (draft.status) {
      cleaned.status = draft.status;
    }
    if (draft.type) {
      cleaned.type = draft.type;
    }
    if (draft.genres && draft.genres.length > 0) {
      cleaned.genres = draft.genres;
    }
    if (
      config?.supportsExcludeGenres &&
      draft.excludeGenres &&
      draft.excludeGenres.length > 0
    ) {
      cleaned.excludeGenres = draft.excludeGenres;
    }

    onApply(cleaned);
    onClose();
  }, [config?.defaultSort, config?.supportsExcludeGenres, config?.supportsOrder, draft, onApply, onClose]);

  const selectedGenreTotal = includedGenres.length + excludedGenres.length;

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      maxHeight="86%"
      contentStyle={styles.sheetContainer}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>Filters</Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {sourceName}
          </Text>
        </View>
        <AnimatedPressable
          onPress={onClose}
          pressScale={0.9}
          haptic="selection"
          hitSlop={layout.hitSlop}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close filters"
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </AnimatedPressable>
      </View>

      <View style={styles.divider} />

      {/* Body */}
      {loadingConfig && !config ? (
        <View style={styles.loadingState}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.loadingText}>
            Loading filters for {sourceName}...
          </Text>
        </View>
      ) : !config ? (
        <View style={styles.loadingState}>
          <Ionicons
            name="options-outline"
            size={34}
            color={colors.textTertiary}
          />
          <Text style={styles.loadingText}>
            Filters are unavailable for {sourceName}.
          </Text>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollContent}
        >
          {/* Sort + Order */}
          {config.sorts.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>SORT BY</Text>
              <View style={styles.chipWrap}>
                {config.sorts.map((opt) => {
                  const selected = effectiveSort === opt.value;
                  return (
                    <AnimatedPressable
                      key={opt.value}
                      onPress={() =>
                        setDraft((prev) => ({ ...prev, sort: opt.value }))
                      }
                      pressScale={0.95}
                      haptic="selection"
                      style={[
                        styles.chip,
                        selected && styles.chipSelected,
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

              {config.supportsOrder ? (
                <View style={styles.orderWrap}>
                  <AnimatedSegmentedControl<SortOrder>
                    options={ORDER_OPTIONS}
                    value={effectiveOrder}
                    onChange={(nextOrder) =>
                      setDraft((prev) => ({ ...prev, order: nextOrder }))
                    }
                    accentColor={colors.accent}
                    size="sm"
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Status */}
          {config.statuses.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>STATUS</Text>
              <View style={styles.chipWrap}>
                <AnimatedPressable
                  onPress={() =>
                    setDraft((prev) => ({ ...prev, status: undefined }))
                  }
                  pressScale={0.95}
                  haptic="selection"
                  style={[styles.chip, !draft.status && styles.chipSelected]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      !draft.status && styles.chipTextSelected,
                    ]}
                  >
                    All
                  </Text>
                </AnimatedPressable>

                {config.statuses.map((opt) => {
                  const selected = draft.status === opt.value;
                  return (
                    <AnimatedPressable
                      key={opt.value}
                      onPress={() =>
                        setDraft((prev) => ({
                          ...prev,
                          status: selected ? undefined : opt.value,
                        }))
                      }
                      pressScale={0.95}
                      haptic="selection"
                      style={[styles.chip, selected && styles.chipSelected]}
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
          ) : null}

          {/* Type */}
          {config.types.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>TYPE</Text>
              <View style={styles.chipWrap}>
                <AnimatedPressable
                  onPress={() =>
                    setDraft((prev) => ({ ...prev, type: undefined }))
                  }
                  pressScale={0.95}
                  haptic="selection"
                  style={[styles.chip, !draft.type && styles.chipSelected]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      !draft.type && styles.chipTextSelected,
                    ]}
                  >
                    All
                  </Text>
                </AnimatedPressable>

                {config.types.map((opt) => {
                  const selected = draft.type === opt.value;
                  return (
                    <AnimatedPressable
                      key={opt.value}
                      onPress={() =>
                        setDraft((prev) => ({
                          ...prev,
                          type: selected ? undefined : opt.value,
                        }))
                      }
                      pressScale={0.95}
                      haptic="selection"
                      style={[styles.chip, selected && styles.chipSelected]}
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
          ) : null}

          {/* Genres / Tags */}
          {config.genres.length > 0 ? (
            <View style={styles.section}>
              <View style={styles.genreHeaderRow}>
                <View style={styles.genreTitleGroup}>
                  <Text style={styles.sectionLabel}>GENRES & TAGS</Text>
                  {selectedGenreTotal > 0 ? (
                    <View style={styles.miniCountPill}>
                      <Text style={styles.miniCountText}>
                        {selectedGenreTotal}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {selectedGenreTotal > 0 ? (
                  <AnimatedPressable
                    onPress={() =>
                      setDraft((prev) => ({
                        ...prev,
                        genres: [],
                        excludeGenres: [],
                      }))
                    }
                    pressScale={0.94}
                    haptic="selection"
                    hitSlop={layout.hitSlop}
                  >
                    <Text style={styles.clearGenresText}>Clear genres</Text>
                  </AnimatedPressable>
                ) : null}
              </View>

              {config.supportsExcludeGenres ? (
                <View style={styles.legendRow}>
                  <View style={styles.legendItem}>
                    <View
                      style={[
                        styles.legendDot,
                        { backgroundColor: colors.accent },
                      ]}
                    />
                    <Text style={styles.legendText}>1× Include</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View
                      style={[
                        styles.legendDot,
                        { backgroundColor: colors.danger },
                      ]}
                    />
                    <Text style={styles.legendText}>2× Exclude</Text>
                  </View>
                </View>
              ) : null}

              {config.genres.length > 10 ? (
                <View style={styles.genreSearchWrap}>
                  <Ionicons
                    name="search"
                    size={15}
                    color={colors.textTertiary}
                  />
                  <TextInput
                    value={genreQuery}
                    onChangeText={setGenreQuery}
                    placeholder={`Filter ${config.genres.length} genres...`}
                    placeholderTextColor={colors.textTertiary}
                    style={styles.genreSearchInput}
                    autoCorrect={false}
                    autoCapitalize="none"
                  />
                  {genreQuery.length > 0 ? (
                    <AnimatedPressable
                      onPress={() => setGenreQuery('')}
                      pressScale={0.9}
                      haptic="selection"
                      hitSlop={layout.hitSlop}
                    >
                      <Ionicons
                        name="close-circle"
                        size={16}
                        color={colors.textTertiary}
                      />
                    </AnimatedPressable>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.chipWrap}>
                {filteredGenres.map((genre) => {
                  const isIncluded = includedGenres.includes(genre.value);
                  const isExcluded = excludedGenres.includes(genre.value);

                  return (
                    <AnimatedPressable
                      key={genre.value}
                      onPress={() => handleToggleGenre(genre.value)}
                      pressScale={0.95}
                      haptic="selection"
                      style={[
                        styles.chip,
                        isIncluded && styles.chipIncluded,
                        isExcluded && styles.chipExcluded,
                      ]}
                    >
                      {isIncluded ? (
                        <Ionicons
                          name="checkmark"
                          size={13}
                          color={colors.accent}
                          style={styles.chipIcon}
                        />
                      ) : isExcluded ? (
                        <Ionicons
                          name="close"
                          size={13}
                          color={colors.danger}
                          style={styles.chipIcon}
                        />
                      ) : null}
                      <Text
                        style={[
                          styles.chipText,
                          isIncluded && styles.chipTextIncluded,
                          isExcluded && styles.chipTextExcluded,
                        ]}
                      >
                        {genre.label}
                      </Text>
                    </AnimatedPressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}

      {/* Sticky Footer */}
      <View style={styles.footer}>
        <AnimatedPressable
          onPress={handleResetPress}
          pressScale={0.96}
          haptic="selection"
          style={styles.resetBtn}
          accessibilityRole="button"
          accessibilityLabel="Reset filters"
        >
          <Text style={styles.resetBtnText}>Reset</Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={handleApplyPress}
          pressScale={0.97}
          haptic="light"
          style={styles.applyBtn}
          accessibilityRole="button"
          accessibilityLabel="Apply filters"
        >
          <Text style={styles.applyBtnText}>Apply Filters</Text>
          {activeCount > 0 ? (
            <View style={styles.applyBadge}>
              <Text style={styles.applyBadgeText}>{activeCount}</Text>
            </View>
          ) : null}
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
  headerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    ...typography.title3,
    color: colors.textPrimary,
  },
  headerSubtitle: {
    ...typography.caption1,
    color: colors.textTertiary,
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
  loadingState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  loadingText: {
    ...typography.footnote,
    color: colors.textSecondary,
    textAlign: 'center',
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
  orderWrap: {
    marginTop: spacing.xs,
  },
  genreHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  genreTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  miniCountPill: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniCountText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  clearGenresText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  legendText: {
    fontSize: 11.5,
    color: colors.textTertiary,
    fontWeight: '500',
  },
  genreSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  genreSearchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14,
    paddingVertical: 0,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipIncluded: {
    backgroundColor: colors.accentMuted,
    borderColor: colors.accent,
  },
  chipExcluded: {
    backgroundColor: colors.dangerMuted,
    borderColor: colors.danger,
  },
  chipIcon: {
    marginRight: 4,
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
  chipTextIncluded: {
    color: colors.accent,
    fontWeight: '600',
  },
  chipTextExcluded: {
    color: colors.danger,
    fontWeight: '600',
    textDecorationLine: 'line-through',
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
  resetBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  applyBtn: {
    flex: 1,
    height: 46,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  applyBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
  applyBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textOnAccent,
    fontVariant: ['tabular-nums'],
  },
});
