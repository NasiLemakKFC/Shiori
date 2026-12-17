import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPanel,
  AnimatedPressable,
  EmptyState,
  MangaCard,
} from '../../src/components';
import { saveCookies } from '../../src/db';
import { CloudflareWebViewModal } from '../../src/features/cloudflare';
import {
  getAllSources,
  getSourceById,
  globalSearch,
  type GlobalSearchSourceResult,
  type MangaSource,
} from '../../src/sources';
import { useBrowsePrefsStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { SourceManga } from '../../src/types/manga';

const SOURCE_BADGE_META: Record<
  string,
  { monogram: string; tint: string; bg: string }
> = {
  asurascans: {
    monogram: 'AS',
    tint: '#A855F7',
    bg: 'rgba(168, 85, 247, 0.16)',
  },
  omegascans: {
    monogram: 'OS',
    tint: '#5B8DEF',
    bg: 'rgba(91, 141, 239, 0.16)',
  },
  mgeko: {
    monogram: 'MG',
    tint: '#22C55E',
    bg: 'rgba(34, 197, 94, 0.16)',
  },
  mangadistrict: {
    monogram: 'MD',
    tint: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.16)',
  },
  mangakakalot: {
    monogram: 'MK',
    tint: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.16)',
  },
  mangaforfree: {
    monogram: 'MF',
    tint: '#14B8A6',
    bg: 'rgba(20, 184, 166, 0.16)',
  },
};

function getSourceVisual(source: { id: string; name: string }) {
  const preset = SOURCE_BADGE_META[source.id];
  if (preset) return preset;
  const monogram = source.name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return {
    monogram: monogram || 'MS',
    tint: colors.accent,
    bg: colors.accentMuted,
  };
}

function cleanHostname(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

interface CloudflareTarget {
  sourceId: string;
  sourceName: string;
  url: string;
  retrySearchAfterCapture?: boolean;
}

export default function BrowseScreen() {
  const insets = useSafeAreaInsets();
  const isUnlocked = useVaultStore((s) => s.isUnlocked);

  const recentSearches = useBrowsePrefsStore((s) => s.recentSearches);
  const pinnedSourceIds = useBrowsePrefsStore((s) => s.pinnedSourceIds);
  const sourceOrder = useBrowsePrefsStore((s) => s.sourceOrder);
  const hydrateBrowsePrefs = useBrowsePrefsStore((s) => s.hydrate);
  const addRecentSearch = useBrowsePrefsStore((s) => s.addRecentSearch);
  const removeRecentSearch = useBrowsePrefsStore((s) => s.removeRecentSearch);
  const clearRecentSearches = useBrowsePrefsStore((s) => s.clearRecentSearches);
  const togglePinSource = useBrowsePrefsStore((s) => s.togglePinSource);
  const moveSource = useBrowsePrefsStore((s) => s.moveSource);

  const allSources = useMemo(() => getAllSources(), []);
  const sources = useMemo(() => {
    const pinnedSet = new Set(pinnedSourceIds);
    const orderMap = new Map<string, number>();
    sourceOrder.forEach((id, idx) => orderMap.set(id, idx));

    return [...allSources].sort((a, b) => {
      const aPinned = pinnedSet.has(a.id) ? 0 : 1;
      const bPinned = pinnedSet.has(b.id) ? 0 : 1;
      if (aPinned !== bPinned) return aPinned - bPinned;

      const aIdx = orderMap.get(a.id);
      const bIdx = orderMap.get(b.id);
      if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
      if (aIdx !== undefined) return -1;
      if (bIdx !== undefined) return 1;
      return allSources.indexOf(a) - allSources.indexOf(b);
    });
  }, [allSources, pinnedSourceIds, sourceOrder]);

  const orderedSourceIds = useMemo(
    () => sources.map((s) => s.id),
    [sources],
  );
  const pinnedSet = useMemo(() => new Set(pinnedSourceIds), [pinnedSourceIds]);

  const accent = isUnlocked ? colors.vault : colors.accent;

  useEffect(() => {
    void hydrateBrowsePrefs();
  }, [hydrateBrowsePrefs]);

  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<
    GlobalSearchSourceResult[]
  >([]);
  const [cloudflareTarget, setCloudflareTarget] =
    useState<CloudflareTarget | null>(null);

  const searchRequestIdRef = useRef(0);

  const runGlobalSearch = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    const requestId = ++searchRequestIdRef.current;

    if (!trimmed) {
      setSubmittedQuery('');
      setSearchResults([]);
      setSearching(false);
      return;
    }

    setSubmittedQuery(trimmed);
    setSearching(true);
    try {
      const results = await globalSearch(trimmed, 1);
      if (searchRequestIdRef.current === requestId) {
        setSearchResults(results);
      }
    } finally {
      if (searchRequestIdRef.current === requestId) {
        setSearching(false);
      }
    }
  }, []);

  // Debounced live global search when user types >= 2 characters
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      searchRequestIdRef.current += 1;
      setSubmittedQuery('');
      setSearchResults([]);
      setSearching(false);
      return;
    }
    if (trimmed.length < 2) {
      return;
    }
    const timer = setTimeout(() => {
      void runGlobalSearch(trimmed);
    }, 450);
    return () => clearTimeout(timer);
  }, [query, runGlobalSearch]);

  const handleOpenSource = useCallback((sourceId: string) => {
    router.push({
      pathname: '/source/[sourceId]',
      params: { sourceId },
    });
  }, []);

  const handleOpenManga = useCallback((item: SourceManga) => {
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: item.sourceId,
        mangaId: encodeURIComponent(item.id),
        title: item.title,
        coverUrl: item.coverUrl,
        url: item.url,
      },
    });
  }, []);

  const handleOpenWebView = useCallback(
    (
      source: Pick<MangaSource, 'id' | 'name' | 'baseUrl'>,
      url?: string,
      retrySearchAfterCapture?: boolean,
    ) => {
      setCloudflareTarget({
        sourceId: source.id,
        sourceName: source.name,
        url: url ?? source.baseUrl,
        retrySearchAfterCapture,
      });
    },
    [],
  );

  const handleCookiesCaptured = useCallback(
    (cookieString: string, userAgent?: string) => {
      const target = cloudflareTarget;
      if (!target) return;
      setCloudflareTarget(null);

      void (async () => {
        try {
          if (cookieString.trim().length > 0) {
            await saveCookies(target.sourceId, cookieString, userAgent);
          }
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          );
          if (target.retrySearchAfterCapture && submittedQuery.trim()) {
            await runGlobalSearch(submittedQuery);
          }
        } catch (err) {
          Alert.alert(
            'Could not save session cookies',
            err instanceof Error ? err.message : 'Please try again.',
          );
        }
      })();
    },
    [cloudflareTarget, runGlobalSearch, submittedQuery],
  );

  const isSearching = query.trim().length > 0;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Browse</Text>
        <View style={styles.sourceCountPill}>
          <Text style={styles.sourceCountText}>{sources.length} sources</Text>
        </View>
      </View>

      {/* Global Search Input */}
      <View style={styles.searchSection}>
        <View
          style={[
            styles.searchBar,
            isSearching && {
              borderColor: isUnlocked ? colors.vaultBorder : colors.borderFocused,
            },
          ]}
        >
          <Ionicons name="search" size={18} color={colors.textTertiary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={`Global search across all ${allSources.length} sources...`}
            placeholderTextColor={colors.textTertiary}
            style={styles.searchInput}
            returnKeyType="search"
            autoCorrect={false}
            onSubmitEditing={() => {
              const trimmed = query.trim();
              if (trimmed.length > 0) {
                void addRecentSearch(trimmed);
              }
              void runGlobalSearch(query);
            }}
          />
          {searching ? (
            <ActivityIndicator size="small" color={accent} />
          ) : query.length > 0 ? (
            <AnimatedPressable
              onPress={() => {
                setQuery('');
                setSubmittedQuery('');
                setSearchResults([]);
              }}
              pressScale={0.9}
              haptic="selection"
              hitSlop={layout.hitSlop}
              accessibilityLabel="Clear search"
            >
              <Ionicons
                name="close-circle"
                size={18}
                color={colors.textTertiary}
              />
            </AnimatedPressable>
          ) : null}
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: layout.tabBarHeight + insets.bottom + spacing.xxl },
        ]}
      >
        <AnimatedPanel transitionKey={isSearching ? 'search' : 'sources'}>
          {isSearching ? (
            /* Global Search Results */
            <View style={styles.resultsContainer}>
              {searching && searchResults.length === 0 ? (
                <View style={styles.searchingState}>
                  <ActivityIndicator size="large" color={accent} />
                  <Text style={styles.searchingText}>
                    Searching Asura Scans, Omega Scans, Mgeko, Manga District, MangaKakalot & MangaForFree...
                  </Text>
                </View>
              ) : searchResults.length === 0 ? (
                <EmptyState
                  compact
                  icon="search-outline"
                  accentColor={accent}
                  title="Search all sources"
                  subtitle={`Type at least 2 characters or press Search to query all ${allSources.length} sources in parallel.`}
                />
              ) : (
                searchResults.map((result) => {
                  const source = getSourceById(result.sourceId);
                  const visual = getSourceVisual({
                    id: result.sourceId,
                    name: result.sourceName,
                  });

                  return (
                    <View key={result.sourceId} style={styles.sourceResultBlock}>
                      <View style={styles.sourceResultHeader}>
                        <View style={styles.sourceResultTitleRow}>
                          <View
                            style={[
                              styles.miniMonogram,
                              { backgroundColor: visual.bg },
                            ]}
                          >
                            <Text
                              style={[
                                styles.miniMonogramText,
                                { color: visual.tint },
                              ]}
                            >
                              {visual.monogram}
                            </Text>
                          </View>
                          <Text style={styles.sourceResultName}>
                            {result.sourceName}
                          </Text>
                          <View style={styles.resultCountChip}>
                            <Text style={styles.resultCountText}>
                              {result.items.length}
                            </Text>
                          </View>
                        </View>

                        {result.requiresCloudflare && source ? (
                          <AnimatedPressable
                            onPress={() =>
                              handleOpenWebView(
                                source,
                                result.challengeUrl ?? source.baseUrl,
                                true,
                              )
                            }
                            pressScale={0.94}
                            haptic="light"
                            style={styles.cfRetryBtn}
                          >
                            <Ionicons
                              name="shield-outline"
                              size={13}
                              color={colors.warning}
                            />
                            <Text style={styles.cfRetryText}>
                              Solve Cloudflare
                            </Text>
                          </AnimatedPressable>
                        ) : (
                          <AnimatedPressable
                            onPress={() => handleOpenSource(result.sourceId)}
                            pressScale={0.94}
                            haptic="selection"
                            hitSlop={layout.hitSlop}
                            style={styles.seeAllBtn}
                          >
                            <Text style={[styles.seeAllText, { color: accent }]}>
                              See all
                            </Text>
                            <Ionicons
                              name="chevron-forward"
                              size={14}
                              color={accent}
                            />
                          </AnimatedPressable>
                        )}
                      </View>

                      {result.requiresCloudflare ? (
                        <AnimatedPressable
                          onPress={() => {
                            if (source) {
                              handleOpenWebView(
                                source,
                                result.challengeUrl ?? source.baseUrl,
                                true,
                              );
                            }
                          }}
                          pressScale={0.98}
                          haptic="light"
                          style={styles.errorCard}
                        >
                          <Ionicons
                            name="globe-outline"
                            size={18}
                            color={colors.warning}
                          />
                          <Text style={styles.errorCardText}>
                            Cloudflare check required. Tap to verify in WebView
                            and retry search.
                          </Text>
                        </AnimatedPressable>
                      ) : result.error ? (
                        <View style={styles.errorCard}>
                          <Ionicons
                            name="alert-circle-outline"
                            size={18}
                            color={colors.textTertiary}
                          />
                          <Text style={styles.errorCardText} numberOfLines={2}>
                            {result.error}
                          </Text>
                          <AnimatedPressable
                            onPress={() => void runGlobalSearch(submittedQuery)}
                            pressScale={0.94}
                            haptic="selection"
                            style={styles.retrySmallBtn}
                          >
                            <Text style={styles.retrySmallText}>Retry</Text>
                          </AnimatedPressable>
                        </View>
                      ) : result.items.length === 0 ? (
                        <View style={styles.noMatchRow}>
                          <Text style={styles.noMatchText}>
                            No results on {result.sourceName} for “
                            {submittedQuery}”.
                          </Text>
                        </View>
                      ) : (
                        <FlatList
                          data={result.items}
                          keyExtractor={(item) => `${item.sourceId}::${item.id}`}
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.carouselContent}
                          ItemSeparatorComponent={() => (
                            <View style={styles.carouselGap} />
                          )}
                          renderItem={({ item }) => (
                            <MangaCard
                              title={item.title}
                              coverUrl={item.coverUrl}
                              sourceId={item.sourceId}
                              width={118}
                              onPress={() => handleOpenManga(item)}
                            />
                          )}
                        />
                      )}
                    </View>
                  );
                })
              )}
            </View>
          ) : (
            /* Installed Sources List + Recent Searches */
            <View style={styles.sourcesSection}>
              {recentSearches.length > 0 ? (
                <View style={styles.recentSection}>
                  <View style={styles.recentHeader}>
                    <Text style={styles.sectionLabel}>RECENT SEARCHES</Text>
                    <AnimatedPressable
                      onPress={() => void clearRecentSearches()}
                      pressScale={0.94}
                      haptic="selection"
                      hitSlop={layout.hitSlop}
                    >
                      <Text style={[styles.clearRecentText, { color: accent }]}>
                        Clear
                      </Text>
                    </AnimatedPressable>
                  </View>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.recentChipsContent}
                  >
                    {recentSearches.map((term) => (
                      <View key={term} style={styles.recentChip}>
                        <AnimatedPressable
                          onPress={() => {
                            setQuery(term);
                            void addRecentSearch(term);
                            void runGlobalSearch(term);
                          }}
                          pressScale={0.95}
                          haptic="selection"
                          style={styles.recentChipTap}
                        >
                          <Ionicons
                            name="time-outline"
                            size={13}
                            color={colors.textTertiary}
                          />
                          <Text style={styles.recentChipText} numberOfLines={1}>
                            {term}
                          </Text>
                        </AnimatedPressable>
                        <AnimatedPressable
                          onPress={() => void removeRecentSearch(term)}
                          pressScale={0.88}
                          haptic="selection"
                          hitSlop={layout.hitSlop}
                          style={styles.recentChipRemove}
                          accessibilityLabel={`Remove recent search ${term}`}
                        >
                          <Ionicons
                            name="close"
                            size={13}
                            color={colors.textTertiary}
                          />
                        </AnimatedPressable>
                      </View>
                    ))}
                  </ScrollView>
                </View>
              ) : null}

              <Text style={styles.sectionLabel}>INSTALLED SOURCES</Text>

              <View style={styles.groupedCard}>
                {sources.map((source, index) => {
                  const visual = getSourceVisual(source);
                  const isLast = index === sources.length - 1;
                  const isFirst = index === 0;
                  const isPinned = pinnedSet.has(source.id);

                  return (
                    <View key={source.id}>
                      <AnimatedPressable
                        onPress={() => handleOpenSource(source.id)}
                        pressScale={0.985}
                        haptic="selection"
                        style={styles.sourceRow}
                      >
                        <View
                          style={[
                            styles.monogramBadge,
                            { backgroundColor: visual.bg },
                          ]}
                        >
                          <Text
                            style={[styles.monogramText, { color: visual.tint }]}
                          >
                            {visual.monogram}
                          </Text>
                        </View>

                        <View style={styles.sourceMeta}>
                          <View style={styles.sourceNameRow}>
                            <Text style={styles.sourceName} numberOfLines={1}>
                              {source.name}
                            </Text>
                            {source.isNsfw ? (
                              <View style={styles.nsfwPill}>
                                <Text style={styles.nsfwPillText}>18+</Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.sourceUrl} numberOfLines={1}>
                            {cleanHostname(source.baseUrl)} ·{' '}
                            {source.lang.toUpperCase()}
                          </Text>
                        </View>

                        <View style={styles.sourceControls}>
                          <AnimatedPressable
                            onPress={(e) => {
                              e.stopPropagation();
                              void togglePinSource(source.id);
                            }}
                            pressScale={0.88}
                            haptic="selection"
                            hitSlop={layout.hitSlop}
                            style={[
                              styles.sourceIconBtn,
                              isPinned && {
                                backgroundColor: isUnlocked
                                  ? colors.vaultMuted
                                  : colors.accentMuted,
                                borderColor: isUnlocked
                                  ? colors.vaultBorder
                                  : colors.accent,
                              },
                            ]}
                            accessibilityLabel={
                              isPinned
                                ? `Unpin ${source.name}`
                                : `Pin ${source.name}`
                            }
                          >
                            <Ionicons
                              name={isPinned ? 'pin' : 'pin-outline'}
                              size={14}
                              color={isPinned ? accent : colors.textTertiary}
                            />
                          </AnimatedPressable>

                          <View style={styles.reorderStack}>
                            <AnimatedPressable
                              onPress={(e) => {
                                e.stopPropagation();
                                void moveSource(
                                  source.id,
                                  'up',
                                  orderedSourceIds,
                                );
                              }}
                              disabled={isFirst}
                              pressScale={0.88}
                              haptic="selection"
                              style={[
                                styles.reorderBtn,
                                isFirst && styles.reorderBtnDisabled,
                              ]}
                              accessibilityLabel={`Move ${source.name} up`}
                            >
                              <Ionicons
                                name="chevron-up"
                                size={13}
                                color={colors.textTertiary}
                              />
                            </AnimatedPressable>
                            <AnimatedPressable
                              onPress={(e) => {
                                e.stopPropagation();
                                void moveSource(
                                  source.id,
                                  'down',
                                  orderedSourceIds,
                                );
                              }}
                              disabled={isLast}
                              pressScale={0.88}
                              haptic="selection"
                              style={[
                                styles.reorderBtn,
                                isLast && styles.reorderBtnDisabled,
                              ]}
                              accessibilityLabel={`Move ${source.name} down`}
                            >
                              <Ionicons
                                name="chevron-down"
                                size={13}
                                color={colors.textTertiary}
                              />
                            </AnimatedPressable>
                          </View>

                          <AnimatedPressable
                            onPress={(e) => {
                              e.stopPropagation();
                              handleOpenWebView(source);
                            }}
                            pressScale={0.93}
                            haptic="light"
                            hitSlop={layout.hitSlop}
                            style={styles.webViewIconBtn}
                            accessibilityLabel={`Open ${source.name} in WebView`}
                          >
                            <Ionicons
                              name="globe-outline"
                              size={15}
                              color={colors.textSecondary}
                            />
                          </AnimatedPressable>
                        </View>
                      </AnimatedPressable>

                      {!isLast ? <View style={styles.rowSeparator} /> : null}
                    </View>
                  );
                })}
              </View>

              <View style={styles.tipCard}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={18}
                  color={colors.textSecondary}
                />
                <Text style={styles.tipText}>
                  Use the <Text style={styles.tipBold}>WebView</Text> button on
                  any source to clear Cloudflare challenges and save session
                  cookies automatically.
                </Text>
              </View>
            </View>
          )}
        </AnimatedPanel>
      </ScrollView>

      {/* Built-in Cloudflare WebView Modal */}
      {cloudflareTarget ? (
        <CloudflareWebViewModal
          visible={true}
          sourceId={cloudflareTarget.sourceId}
          sourceName={cloudflareTarget.sourceName}
          url={cloudflareTarget.url}
          onCookiesCaptured={handleCookiesCaptured}
          onClose={() => setCloudflareTarget(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  sourceCountPill: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  sourceCountText: {
    ...typography.caption2,
    color: colors.textSecondary,
  },
  searchSection: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: 0,
  },
  scrollContent: {
    flexGrow: 1,
  },
  sourcesSection: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  recentSection: {
    marginBottom: spacing.lg,
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  clearRecentText: {
    fontSize: 12,
    fontWeight: '600',
  },
  recentChipsContent: {
    gap: spacing.sm,
    paddingRight: spacing.xs,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingLeft: spacing.sm + 2,
    paddingRight: spacing.xs + 2,
    height: 32,
    maxWidth: 190,
  },
  recentChipTap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: spacing.xs,
    flexShrink: 1,
  },
  recentChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textPrimary,
    flexShrink: 1,
  },
  recentChipRemove: {
    width: 20,
    height: 20,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourceIconBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderStack: {
    gap: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderBtn: {
    width: 22,
    height: 15,
    borderRadius: radii.xs,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderBtnDisabled: {
    opacity: 0.3,
  },
  webViewIconBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLabel: {
    ...typography.caption2,
    color: colors.textTertiary,
    letterSpacing: 0.7,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  groupedCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  monogramBadge: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monogramText: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  sourceMeta: {
    flex: 1,
    gap: 2,
  },
  sourceNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  sourceName: {
    ...typography.headline,
    fontSize: 16,
    color: colors.textPrimary,
  },
  nsfwPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.xs,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  nsfwPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.vault,
  },
  sourceUrl: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  webViewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  webViewPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  rowSeparator: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: 72,
  },
  tipCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  tipText: {
    ...typography.footnote,
    color: colors.textTertiary,
    flex: 1,
    lineHeight: 19,
  },
  tipBold: {
    color: colors.textSecondary,
    fontWeight: '600',
  },
  resultsContainer: {
    gap: spacing.xl,
    paddingTop: spacing.xs,
  },
  searchingState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
    paddingHorizontal: spacing.xxl,
    gap: spacing.md,
  },
  searchingText: {
    ...typography.footnote,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  sourceResultBlock: {
    gap: spacing.sm,
  },
  sourceResultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  sourceResultTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  miniMonogram: {
    width: 26,
    height: 26,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniMonogramText: {
    fontSize: 11,
    fontWeight: '800',
  },
  sourceResultName: {
    ...typography.headline,
    fontSize: 16,
    color: colors.textPrimary,
  },
  resultCountChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
  },
  resultCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  seeAllText: {
    fontSize: 13,
    fontWeight: '600',
  },
  cfRetryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.warningMuted,
  },
  cfRetryText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.warning,
  },
  carouselContent: {
    paddingHorizontal: spacing.lg,
  },
  carouselGap: {
    width: spacing.sm + 2,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  errorCardText: {
    ...typography.footnote,
    color: colors.textSecondary,
    flex: 1,
  },
  retrySmallBtn: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
  },
  retrySmallText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  noMatchRow: {
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  noMatchText: {
    ...typography.footnote,
    color: colors.textTertiary,
  },
});
