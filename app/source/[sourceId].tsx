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
  Pressable,
  RefreshControl,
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
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { saveCookies } from '../../src/db';
import { CloudflareWebViewModal } from '../../src/features/cloudflare';
import { CloudflareRequiredError, getSourceById } from '../../src/sources';
import { colors, layout, radii, spacing } from '../../src/theme/tokens';
import type { MangaListResult, SourceManga } from '../../src/types/manga';

type CatalogTab = 'popular' | 'latest';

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
      <Pressable
        onPress={() => onPress(item)}
        style={({ pressed }) => [
          styles.card,
          { width: cardWidth, height: coverHeight },
          pressed && styles.cardPressed,
        ]}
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
      </Pressable>
    );
  }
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
    return Math.floor((screenWidth - GRID_PADDING * 2 - totalGaps) / GRID_COLUMNS);
  }, [screenWidth]);

  const imageHeaders = useMemo(
    () => (source ? source.getImageHeaders() : {}),
    [source]
  );

  const [activeTab, setActiveTab] = useState<CatalogTab>('popular');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');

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

  const fetchCatalogPage = useCallback(
    async (
      targetPage: number,
      mode: 'initial' | 'refresh' | 'more',
      overrideTab?: CatalogTab,
      overrideQuery?: string
    ) => {
      if (!source) {
        setLoading(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      const tab = overrideTab ?? activeTab;
      const query = (overrideQuery ?? submittedQuery).trim();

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
        if (query.length > 0) {
          result = await source.search(query, targetPage);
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
            void fetchCatalogPage(targetPage, mode, tab, query);
          };
          setErrorMessage(
            `Cloudflare verification required for ${source.name}.`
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
    [source, activeTab, submittedQuery]
  );

  // Initial load & reload on tab or submitted query change
  useEffect(() => {
    setItems([]);
    setPage(1);
    setHasNextPage(false);
    void fetchCatalogPage(1, 'initial', activeTab, submittedQuery);
  }, [source, activeTab, submittedQuery, fetchCatalogPage]);

  const handleSelectTab = useCallback(
    (nextTab: CatalogTab) => {
      if (nextTab === activeTab && submittedQuery.length === 0) {
        return;
      }
      void Haptics.selectionAsync();
      setSubmittedQuery('');
      setSearchDraft('');
      setSearchOpen(false);
      setActiveTab(nextTab);
    },
    [activeTab, submittedQuery]
  );

  const handleToggleSearch = useCallback(() => {
    void Haptics.selectionAsync();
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
    void Haptics.selectionAsync();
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
    [source]
  );

  const handleOpenManga = useCallback(
    (item: SourceManga) => {
      if (!source) return;
      void Haptics.selectionAsync();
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
    [source]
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
    [cardWidth, imageHeaders, handleOpenManga]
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
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.primaryButtonText}>Go Back</Text>
          </Pressable>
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
            <Pressable
              onPress={() => router.back()}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.iconButton,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons
                name="chevron-back"
                size={24}
                color={colors.textPrimary}
              />
            </Pressable>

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
                  <Pressable
                    onPress={handleClearSearch}
                    hitSlop={layout.hitSlop}
                    accessibilityLabel="Clear search"
                  >
                    <Ionicons
                      name="close-circle"
                      size={17}
                      color={colors.textTertiary}
                    />
                  </Pressable>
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

            <Pressable
              onPress={handleToggleSearch}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.iconButton,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={searchOpen ? 'Close search' : 'Search source'}
            >
              <Ionicons
                name={searchOpen ? 'close' : 'search'}
                size={21}
                color={colors.textPrimary}
              />
            </Pressable>

            <Pressable
              onPress={handleOpenWebView}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.iconButton,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open site in WebView"
            >
              <Ionicons
                name="globe-outline"
                size={21}
                color={colors.accent}
              />
            </Pressable>
          </View>

          {/* Segmented Control or Active Search Banner */}
          {submittedQuery.length > 0 ? (
            <View style={styles.activeQueryBar}>
              <Text style={styles.activeQueryText} numberOfLines={1}>
                Results for “{submittedQuery}”
              </Text>
              <Pressable onPress={handleClearSearch} hitSlop={layout.hitSlop}>
                <Text style={styles.clearLink}>Clear</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.segmentContainer}>
              <View style={styles.segmentTrack}>
                <Pressable
                  onPress={() => handleSelectTab('popular')}
                  style={[
                    styles.segmentButton,
                    activeTab === 'popular' && styles.segmentButtonActive,
                  ]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 'popular' }}
                >
                  <Ionicons
                    name="flame-outline"
                    size={15}
                    color={
                      activeTab === 'popular'
                        ? colors.textPrimary
                        : colors.textSecondary
                    }
                  />
                  <Text
                    style={[
                      styles.segmentText,
                      activeTab === 'popular' && styles.segmentTextActive,
                    ]}
                  >
                    Popular
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => handleSelectTab('latest')}
                  style={[
                    styles.segmentButton,
                    activeTab === 'latest' && styles.segmentButtonActive,
                  ]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === 'latest' }}
                >
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color={
                      activeTab === 'latest'
                        ? colors.textPrimary
                        : colors.textSecondary
                    }
                  />
                  <Text
                    style={[
                      styles.segmentText,
                      activeTab === 'latest' && styles.segmentTextActive,
                    ]}
                  >
                    Latest
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </BlurView>
      </View>

      {/* Catalog Grid / States */}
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
            <Pressable
              onPress={() => void fetchCatalogPage(1, 'initial')}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="refresh" size={16} color={colors.textPrimary} />
              <Text style={styles.primaryButtonText}>Retry</Text>
            </Pressable>
            <Pressable
              onPress={handleOpenWebView}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={16}
                color={colors.accent}
              />
              <Text style={styles.secondaryButtonText}>WebView</Text>
            </Pressable>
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
                  : `Nothing returned by ${source.name} yet.`}
              </Text>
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
  },
  pressed: {
    opacity: 0.65,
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
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radii.md,
    padding: 3,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  segmentButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: radii.sm + 2,
  },
  segmentButtonActive: {
    backgroundColor: colors.accent,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  segmentTextActive: {
    color: colors.textPrimary,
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
    borderColor: colors.borderSubtle,
  },
  cardPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.98 }],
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
