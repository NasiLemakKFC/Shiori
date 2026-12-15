import React, {
  type ComponentRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  type ListRenderItemInfo,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AnimatedPanel,
  AnimatedPressable,
  AnimatedSegmentedControl,
  countActiveSourceFilters,
  SourceFilterSheet,
  type SegmentedOption,
} from '../../src/components';
import { saveCookies } from '../../src/db';
import { CloudflareWebViewModal } from '../../src/features/cloudflare';
import { CloudflareRequiredError, getSourceById } from '../../src/sources';
import { colors, layout, radii, spacing } from '../../src/theme/tokens';
import type {
  MangaListResult,
  SourceFilterConfig,
  SourceFilterOptions,
  SourceManga,
} from '../../src/types/manga';

type CatalogTab = 'popular' | 'latest';

const CATALOG_TAB_OPTIONS: readonly SegmentedOption<CatalogTab>[] = [
  {
    value: 'popular',
    label: 'Popular',
    icon: 'flame-outline',
    activeIcon: 'flame',
  },
  {
    value: 'latest',
    label: 'Latest',
    icon: 'time-outline',
    activeIcon: 'time',
  },
];

const GRID_COLUMNS = 3;
const GRID_GAP = 10;
const GRID_PADDING = 14;

function readParam(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

interface CatalogCardProps {
  item: SourceManga;
  cardWidth: number;
  imageHeaders: Record<string, string>;
  onPress: (item: SourceManga) => void;
}

const CatalogCard = React.memo<CatalogCardProps>(
  ({ item, cardWidth, imageHeaders, onPress }) => {
    const coverHeight = Math.round(cardWidth / layout.coverAspectRatio);

    return (
      <AnimatedPressable
        onPress={() => onPress(item)}
        pressScale={0.96}
        pressOpacity={0.9}
        haptic="selection"
        style={[styles.card, { width: cardWidth, height: coverHeight }]}
        accessibilityRole="button"
        accessibilityLabel={item.title}
      >
        {item.coverUrl ? (
          <Image
            source={{ uri: item.coverUrl, headers: imageHeaders }}
            style={styles.cardImage}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={item.coverUrl}
            transition={140}
          />
        ) : (
          <View style={styles.coverFallback}>
            <Ionicons
              name="book-outline"
              size={24}
              color={colors.textTertiary}
            />
          </View>
        )}

        <View style={styles.cardScrim}>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {item.title}
          </Text>
        </View>
      </AnimatedPressable>
    );
  },
);

CatalogCard.displayName = 'CatalogCard';

export default function SourceCatalogScreen() {
  const params = useLocalSearchParams<{ sourceId?: string | string[] }>();
  const sourceId = readParam(params.sourceId);
  const source = useMemo(() => getSourceById(sourceId), [sourceId]);

  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const cardWidth = useMemo(() => {
    const totalGaps = GRID_GAP * (GRID_COLUMNS - 1);
    return Math.floor(
      (screenWidth - GRID_PADDING * 2 - totalGaps) / GRID_COLUMNS,
    );
  }, [screenWidth]);

  const imageHeaders = useMemo(
    () => (source ? source.getImageHeaders() : {}),
    [source],
  );

  const [activeTab, setActiveTab] = useState<CatalogTab>('popular');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');

  const [filterConfig, setFilterConfig] = useState<SourceFilterConfig | null>(
    null,
  );
  const [loadingFilterConfig, setLoadingFilterConfig] = useState(false);
  const [activeFilters, setActiveFilters] = useState<SourceFilterOptions>({});
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);

  const [items, setItems] = useState<SourceManga[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [cfModalVisible, setCfModalVisible] = useState(false);
  const [cfChallengeUrl, setCfChallengeUrl] = useState('');
  const pendingRetryRef = useRef<(() => void) | null>(null);
  const requestSeqRef = useRef(0);
  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const activeFilterCount = useMemo(
    () => countActiveSourceFilters(activeFilters, filterConfig?.defaultSort),
    [activeFilters, filterConfig?.defaultSort],
  );
  const hasActiveFilters = activeFilterCount > 0;
  const filtersKey = useMemo(() => JSON.stringify(activeFilters), [activeFilters]);

  // Load source filter config on mount / source change
  useEffect(() => {
    let cancelled = false;
    setActiveFilters({});
    setFilterConfig(null);

    if (!source?.getFilterConfig) {
      setLoadingFilterConfig(false);
      return;
    }

    setLoadingFilterConfig(true);
    void source
      .getFilterConfig()
      .then((cfg) => {
        if (!cancelled) {
          setFilterConfig(cfg);
        }
      })
      .catch(() => {
        // Non-fatal: filter sheet will show unavailable fallback
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFilterConfig(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [source]);

  const activeFilterPills = useMemo(() => {
    if (!hasActiveFilters) return [];
    const pills: { key: string; label: string; excluded?: boolean }[] = [];

    if (activeFilters.sort && activeFilters.sort !== filterConfig?.defaultSort) {
      const sortLabel =
        filterConfig?.sorts.find((s) => s.value === activeFilters.sort)?.label ??
        activeFilters.sort;
      pills.push({ key: `sort:${activeFilters.sort}`, label: `Sort: ${sortLabel}` });
    }
    if (activeFilters.order === 'asc') {
      pills.push({ key: 'order:asc', label: 'Asc' });
    }
    if (activeFilters.status) {
      const statusLabel =
        filterConfig?.statuses.find((s) => s.value === activeFilters.status)
          ?.label ?? activeFilters.status;
      pills.push({ key: `status:${activeFilters.status}`, label: statusLabel });
    }
    if (activeFilters.type) {
      const typeLabel =
        filterConfig?.types.find((t) => t.value === activeFilters.type)?.label ??
        activeFilters.type;
      pills.push({ key: `type:${activeFilters.type}`, label: typeLabel });
    }
    for (const g of activeFilters.genres ?? []) {
      const label =
        filterConfig?.genres.find((item) => item.value === g)?.label ?? g;
      pills.push({ key: `inc:${g}`, label });
    }
    for (const g of activeFilters.excludeGenres ?? []) {
      const label =
        filterConfig?.genres.find((item) => item.value === g)?.label ?? g;
      pills.push({ key: `exc:${g}`, label: `− ${label}`, excluded: true });
    }
    return pills;
  }, [activeFilters, filterConfig, hasActiveFilters]);

  const fetchCatalogPage = useCallback(
    async (
      targetPage: number,
      mode: 'initial' | 'refresh' | 'more',
      overrideTab?: CatalogTab,
      overrideQuery?: string,
      overrideFilters?: SourceFilterOptions,
    ) => {
      if (!source) {
        setLoading(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      const tab = overrideTab ?? activeTab;
      const query = (overrideQuery ?? submittedQuery).trim();
      const filters = overrideFilters ?? activeFilters;
      const filtersEnabled =
        countActiveSourceFilters(filters, filterConfig?.defaultSort) > 0;

      if (mode === 'initial') {
        setLoading(true);
        setErrorMessage(null);
      } else if (mode === 'refresh') {
        setRefreshing(true);
        setErrorMessage(null);
      } else {
        setLoadingMore(true);
      }

      try {
        let result: MangaListResult;
        if (query.length > 0 || filtersEnabled) {
          result = await source.search(
            query,
            targetPage,
            filtersEnabled ? filters : undefined,
          );
        } else if (tab === 'popular') {
          result = await source.getPopular(targetPage);
        } else {
          result = await source.getLatest(targetPage);
        }

        if (seq !== requestSeqRef.current) {
          return;
        }

        setItems((prev) => {
          if (targetPage === 1) {
            return result.items;
          }
          const seen = new Set(prev.map((m) => m.id));
          const merged = [...prev];
          for (const entry of result.items) {
            if (!seen.has(entry.id)) {
              seen.add(entry.id);
              merged.push(entry);
            }
          }
          return merged;
        });
        setPage(result.page);
        setHasNextPage(result.hasNextPage);
        setErrorMessage(null);
      } catch (err) {
        if (seq !== requestSeqRef.current) {
          return;
        }

        if (err instanceof CloudflareRequiredError) {
          setCfChallengeUrl(err.challengeUrl || source.baseUrl);
          setCfModalVisible(true);
          pendingRetryRef.current = () => {
            void fetchCatalogPage(targetPage, mode, tab, query, filters);
          };
          setErrorMessage(
            `Cloudflare verification required for ${source.name}.`,
          );
        } else {
          const message =
            err instanceof Error
              ? err.message
              : `Failed to load ${source.name}.`;
          setErrorMessage(message);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [source, activeTab, submittedQuery, activeFilters, filterConfig?.defaultSort],
  );

  // Initial load & reload on tab, submitted query, or active filters change
  useEffect(() => {
    setItems([]);
    setPage(1);
    setHasNextPage(false);
    void fetchCatalogPage(1, 'initial', activeTab, submittedQuery, activeFilters);
  }, [source, activeTab, submittedQuery, filtersKey, fetchCatalogPage]);

  const handleApplyFilters = useCallback((nextFilters: SourceFilterOptions) => {
    setActiveFilters(nextFilters);
  }, []);

  const handleResetFilters = useCallback(() => {
    setActiveFilters({});
  }, []);

  const handleSelectTab = useCallback(
    (nextTab: CatalogTab) => {
      if (nextTab === activeTab && submittedQuery.length === 0) {
        return;
      }
      setSubmittedQuery('');
      setSearchDraft('');
      setSearchOpen(false);
      setActiveTab(nextTab);
    },
    [activeTab, submittedQuery],
  );

  const handleToggleSearch = useCallback(() => {
    if (searchOpen) {
      setSearchOpen(false);
      if (submittedQuery.length > 0 || searchDraft.length > 0) {
        setSearchDraft('');
        setSubmittedQuery('');
      }
    } else {
      setSearchOpen(true);
      setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [searchOpen, submittedQuery, searchDraft]);

  const handleSubmitSearch = useCallback(() => {
    const trimmed = searchDraft.trim();
    setSubmittedQuery(trimmed);
  }, [searchDraft]);

  const handleClearSearch = useCallback(() => {
    setSearchDraft('');
    setSubmittedQuery('');
  }, []);

  const handleRefresh = useCallback(() => {
    void fetchCatalogPage(1, 'refresh');
  }, [fetchCatalogPage]);

  const handleEndReached = useCallback(() => {
    if (!hasNextPage || loading || refreshing || loadingMore || errorMessage) {
      return;
    }
    void fetchCatalogPage(page + 1, 'more');
  }, [
    hasNextPage,
    loading,
    refreshing,
    loadingMore,
    errorMessage,
    fetchCatalogPage,
    page,
  ]);

  const handleOpenWebView = useCallback(() => {
    if (!source) return;
    setCfChallengeUrl(source.baseUrl);
    pendingRetryRef.current = () => {
      void fetchCatalogPage(1, 'refresh');
    };
    setCfModalVisible(true);
  }, [source, fetchCatalogPage]);

  const handleCookiesCaptured = useCallback(
    async (cookieString: string, userAgent?: string) => {
      setCfModalVisible(false);
      if (source && cookieString.trim().length > 0) {
        await saveCookies(source.id, cookieString, userAgent);
      }
      const retry = pendingRetryRef.current;
      pendingRetryRef.current = null;
      if (retry) {
        retry();
      }
    },
    [source],
  );

  const handleOpenManga = useCallback(
    (item: SourceManga) => {
      if (!source) return;
      router.push({
        pathname: '/manga/[sourceId]/[mangaId]',
        params: {
          sourceId: source.id,
          mangaId: encodeURIComponent(item.id),
          title: item.title,
          coverUrl: item.coverUrl,
          url: item.url,
        },
      });
    },
    [source],
  );

  const keyExtractor = useCallback((item: SourceManga) => item.id, []);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<SourceManga>) => (
      <CatalogCard
        item={item}
        cardWidth={cardWidth}
        imageHeaders={imageHeaders}
        onPress={handleOpenManga}
      />
    ),
    [cardWidth, imageHeaders, handleOpenManga],
  );

  const renderFooter = useCallback(() => {
    if (!loadingMore) {
      return <View style={{ height: insets.bottom + spacing.xl }} />;
    }
    return (
      <View
        style={[
          styles.footerLoader,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
      >
        <ActivityIndicator size="small" color={colors.accent} />
      </View>
    );
  }, [loadingMore, insets.bottom]);

  if (!source) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <View style={[styles.centerState, { paddingTop: insets.top }]}>
          <Ionicons
            name="cloud-offline-outline"
            size={42}
            color={colors.textTertiary}
          />
          <Text style={styles.emptyTitle}>Source not found</Text>
          <Text style={styles.emptySubtitle}>
            No installed source matches “{sourceId}”.
          </Text>
          <AnimatedPressable
            onPress={() => router.back()}
            pressScale={0.95}
            haptic="selection"
            style={styles.primaryButton}
          >
            <Text style={styles.primaryButtonText}>Go Back</Text>
          </AnimatedPressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {/* Top iOS AMOLED Blur Header */}
      <View style={styles.headerWrapper}>
        <BlurView intensity={70} tint="dark" style={styles.headerBlur}>
          <View
            style={[
              styles.headerRow,
              { paddingTop: insets.top + spacing.xs },
            ]}
          >
            <AnimatedPressable
              onPress={() => router.back()}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons
                name="chevron-back"
                size={24}
                color={colors.textPrimary}
              />
            </AnimatedPressable>

            {searchOpen ? (
              <View style={styles.searchFieldWrap}>
                <Ionicons
                  name="search"
                  size={16}
                  color={colors.textTertiary}
                />
                <TextInput
                  ref={searchInputRef}
                  value={searchDraft}
                  onChangeText={setSearchDraft}
                  onSubmitEditing={handleSubmitSearch}
                  placeholder={`Search ${source.name}...`}
                  placeholderTextColor={colors.textTertiary}
                  returnKeyType="search"
                  autoCorrect={false}
                  autoCapitalize="none"
                  style={styles.searchInput}
                />
                {searchDraft.length > 0 ? (
                  <AnimatedPressable
                    onPress={handleClearSearch}
                    hitSlop={layout.hitSlop}
                    pressScale={0.88}
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                  >
                    <Ionicons
                      name="close-circle"
                      size={17}
                      color={colors.textTertiary}
                    />
                  </AnimatedPressable>
                ) : null}
              </View>
            ) : (
              <View style={styles.titleBlock}>
                <Text style={styles.headerTitle} numberOfLines={1}>
                  {source.name}
                </Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {source.baseUrl.replace(/^https?:\/\//, '')}
                </Text>
              </View>
            )}

            <AnimatedPressable
              onPress={handleToggleSearch}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel={searchOpen ? 'Close search' : 'Search source'}
            >
              <Ionicons
                name={searchOpen ? 'close' : 'search'}
                size={21}
                color={colors.textPrimary}
              />
            </AnimatedPressable>

            {source.getFilterConfig ? (
              <AnimatedPressable
                onPress={() => setFilterSheetVisible(true)}
                hitSlop={layout.hitSlop}
                pressScale={0.9}
                haptic="selection"
                style={[
                  styles.iconButton,
                  hasActiveFilters && styles.iconButtonActive,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Filter source catalog"
              >
                <Ionicons
                  name="options-outline"
                  size={21}
                  color={hasActiveFilters ? colors.accent : colors.textPrimary}
                />
                {activeFilterCount > 0 ? (
                  <View style={styles.filterBadge}>
                    <Text style={styles.filterBadgeText}>
                      {activeFilterCount > 9 ? '9+' : activeFilterCount}
                    </Text>
                  </View>
                ) : null}
              </AnimatedPressable>
            ) : null}

            <AnimatedPressable
              onPress={handleOpenWebView}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Open site in WebView"
            >
              <Ionicons
                name="globe-outline"
                size={21}
                color={colors.accent}
              />
            </AnimatedPressable>
          </View>

          {/* Animated Segmented Control or Active Search / Filter Summary */}
          {submittedQuery.length > 0 ? (
            <View style={styles.activeQueryBar}>
              <Text style={styles.activeQueryText} numberOfLines={1}>
                Results for “{submittedQuery}”
              </Text>
              <AnimatedPressable
                onPress={handleClearSearch}
                hitSlop={layout.hitSlop}
                pressScale={0.92}
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="Clear search query"
              >
                <Text style={styles.clearLink}>Clear</Text>
              </AnimatedPressable>
            </View>
          ) : !hasActiveFilters ? (
            <View style={styles.segmentContainer}>
              <AnimatedSegmentedControl<CatalogTab>
                options={CATALOG_TAB_OPTIONS}
                value={activeTab}
                onChange={handleSelectTab}
                accentColor={colors.accent}
                size="sm"
              />
            </View>
          ) : null}

          {hasActiveFilters ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterStripContent}
            >
              <AnimatedPressable
                onPress={handleResetFilters}
                pressScale={0.94}
                haptic="selection"
                style={styles.clearFiltersChip}
                accessibilityRole="button"
                accessibilityLabel="Clear all filters"
              >
                <Ionicons name="close-circle" size={14} color={colors.accent} />
                <Text style={styles.clearFiltersText}>Clear filters</Text>
              </AnimatedPressable>

              {activeFilterPills.map((pill) => (
                <AnimatedPressable
                  key={pill.key}
                  onPress={() => setFilterSheetVisible(true)}
                  pressScale={0.95}
                  haptic="selection"
                  style={[
                    styles.activeFilterPill,
                    pill.excluded && styles.activeFilterPillExcluded,
                  ]}
                >
                  <Text
                    style={[
                      styles.activeFilterPillText,
                      pill.excluded && styles.activeFilterPillTextExcluded,
                    ]}
                    numberOfLines={1}
                  >
                    {pill.label}
                  </Text>
                </AnimatedPressable>
              ))}
            </ScrollView>
          ) : null}
        </BlurView>
      </View>

      {/* Smoothly Transitioning Catalog Grid / States */}
      <AnimatedPanel
        transitionKey={`${activeTab}:${submittedQuery}:${filtersKey}`}
        style={styles.panelContainer}
      >
        {loading && items.length === 0 ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.loadingText}>Loading {source.name}...</Text>
          </View>
        ) : errorMessage && items.length === 0 ? (
          <View style={styles.centerState}>
            <Ionicons
              name="alert-circle-outline"
              size={42}
              color={colors.danger}
            />
            <Text style={styles.emptyTitle}>Couldn’t load catalog</Text>
            <Text style={styles.emptySubtitle}>{errorMessage}</Text>
            <View style={styles.errorActions}>
              <AnimatedPressable
                onPress={() => void fetchCatalogPage(1, 'initial')}
                pressScale={0.95}
                haptic="light"
                style={styles.primaryButton}
              >
                <Ionicons
                  name="refresh"
                  size={16}
                  color={colors.textPrimary}
                />
                <Text style={styles.primaryButtonText}>Retry</Text>
              </AnimatedPressable>
              <AnimatedPressable
                onPress={handleOpenWebView}
                pressScale={0.95}
                haptic="selection"
                style={styles.secondaryButton}
              >
                <Ionicons
                  name="shield-checkmark-outline"
                  size={16}
                  color={colors.accent}
                />
                <Text style={styles.secondaryButtonText}>WebView</Text>
              </AnimatedPressable>
            </View>
          </View>
        ) : (
          <FlatList
            data={items}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            numColumns={GRID_COLUMNS}
            columnWrapperStyle={styles.columnWrapper}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.4}
            ListFooterComponent={renderFooter}
            ListEmptyComponent={
              <View style={styles.centerState}>
                <Ionicons
                  name="search-outline"
                  size={40}
                  color={colors.textTertiary}
                />
                <Text style={styles.emptyTitle}>No series found</Text>
                <Text style={styles.emptySubtitle}>
                  {submittedQuery
                    ? `No matches for “${submittedQuery}” on ${source.name}.`
                    : hasActiveFilters
                      ? `No series match your active filters on ${source.name}.`
                      : `Nothing returned by ${source.name} yet.`}
                </Text>
                {hasActiveFilters ? (
                  <AnimatedPressable
                    onPress={handleResetFilters}
                    pressScale={0.95}
                    haptic="selection"
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>
                      Clear filters
                    </Text>
                  </AnimatedPressable>
                ) : null}
              </View>
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor={colors.accent}
              />
            }
          />
        )}
      </AnimatedPanel>

      {/* Scan Filter Bottom Sheet */}
      <SourceFilterSheet
        visible={filterSheetVisible}
        sourceName={source.name}
        config={filterConfig}
        loadingConfig={loadingFilterConfig}
        value={activeFilters}
        onApply={handleApplyFilters}
        onReset={handleResetFilters}
        onClose={() => setFilterSheetVisible(false)}
      />

      {/* Built-in Cloudflare WebView Modal */}
      <CloudflareWebViewModal
        visible={cfModalVisible}
        sourceId={source.id}
        sourceName={source.name}
        url={cfChallengeUrl || source.baseUrl}
        onCookiesCaptured={(cookies, ua) => {
          void handleCookiesCaptured(cookies, ua);
        }}
        onClose={() => {
          setCfModalVisible(false);
          pendingRetryRef.current = null;
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  panelContainer: {
    flex: 1,
  },
  headerWrapper: {
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
    overflow: 'hidden',
  },
  headerBlur: {
    backgroundColor: '#0D0D0FCC',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  iconButtonActive: {
    backgroundColor: colors.accentMuted,
  },
  filterBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  filterBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: colors.textOnAccent,
    fontVariant: ['tabular-nums'],
  },
  filterStripContent: {
    paddingHorizontal: GRID_PADDING,
    paddingBottom: spacing.sm + 2,
    gap: spacing.xs + 2,
    alignItems: 'center',
  },
  clearFiltersChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    borderWidth: layout.hairline,
    borderColor: colors.accent,
  },
  clearFiltersText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
  },
  activeFilterPill: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  activeFilterPillExcluded: {
    backgroundColor: colors.dangerMuted,
    borderColor: colors.danger,
  },
  activeFilterPillText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  activeFilterPillTextExcluded: {
    color: colors.danger,
    textDecorationLine: 'line-through',
  },
  titleBlock: {
    flex: 1,
    paddingHorizontal: spacing.xs,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  headerSubtitle: {
    fontSize: 11,
    color: colors.textTertiary,
    marginTop: 1,
  },
  searchFieldWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.input,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    height: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  segmentContainer: {
    paddingHorizontal: GRID_PADDING,
    paddingBottom: spacing.sm + 2,
  },
  activeQueryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: GRID_PADDING,
    paddingBottom: spacing.sm + 2,
  },
  activeQueryText: {
    flex: 1,
    fontSize: 13,
    color: colors.textSecondary,
    marginRight: spacing.md,
  },
  clearLink: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  gridContent: {
    paddingHorizontal: GRID_PADDING,
    paddingTop: spacing.md,
  },
  columnWrapper: {
    gap: GRID_GAP,
    marginBottom: GRID_GAP,
  },
  card: {
    borderRadius: radii.sm + 2,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.09)',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  cardScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.74)',
    paddingHorizontal: 7,
    paddingVertical: 6,
  },
  cardTitle: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  footerLoader: {
    paddingTop: spacing.lg,
    alignItems: 'center',
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    paddingVertical: spacing.xxxl,
    gap: spacing.sm,
  },
  loadingText: {
    fontSize: 14,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: 10,
    borderRadius: radii.pill,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accentMuted,
    borderWidth: layout.hairline,
    borderColor: 'rgba(91, 141, 239, 0.45)',
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderRadius: radii.pill,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
  },
});
