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
  Alert,
  AppState,
  type AppStateStatus,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPanel,
  AnimatedPressable,
  AnimatedSegmentedControl,
  EmptyState,
  type SegmentedOption,
} from '../../src/components';
import { extractSourceMangaId } from '../../src/db';
import { getSourceById } from '../../src/sources';
import { useHistoryStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { HistoryEntry } from '../../src/types/manga';

interface HistorySection {
  title: string;
  data: HistoryEntry[];
}

type HistoryScope = 'private' | 'normal';

const SCOPE_OPTIONS: readonly SegmentedOption<HistoryScope>[] = [
  {
    value: 'private',
    label: 'Private',
    icon: 'lock-closed-outline',
    activeIcon: 'lock-closed',
  },
  {
    value: 'normal',
    label: 'Normal',
    icon: 'time-outline',
    activeIcon: 'time',
  },
];

function WarmSessionDot() {
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.45, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [pulse, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
  }));

  return <Animated.View style={[styles.warmSessionDot, animatedStyle]} />;
}

function formatDayGroup(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();

  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatChapterName(entry: HistoryEntry): string {
  if (entry.chapterTitle && entry.chapterTitle.trim().length > 0) {
    return entry.chapterTitle;
  }
  return `Chapter ${entry.chapterNumber}`;
}

export default function HistoryScreen() {
  const insets = useSafeAreaInsets();
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const hasActiveSession = useVaultStore((s) => s.hasActiveSession);
  const toggleVaultView = useVaultStore((s) => s.toggleVaultView);
  const lockVault = useVaultStore((s) => s.lock);

  const normalHistory = useHistoryStore((s) => s.normalHistory);
  const privateHistory = useHistoryStore((s) => s.privateHistory);
  const loading = useHistoryStore((s) => s.loading);
  const loadHistory = useHistoryStore((s) => s.loadHistory);
  const removeEntry = useHistoryStore((s) => s.removeEntry);
  const clearAll = useHistoryStore((s) => s.clearAll);

  // While unlocked, default to Private History, with optional sliding toggle to Normal
  const [peekNormalWhileUnlocked, setPeekNormalWhileUnlocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!isUnlocked) {
      setPeekNormalWhileUnlocked(false);
      setSearchOpen(false);
      setSearchQuery('');
    }
  }, [isUnlocked]);

  const viewingPrivate = isUnlocked && !peekNormalWhileUnlocked;
  const activeScope: HistoryScope = viewingPrivate ? 'private' : 'normal';
  const entries = viewingPrivate ? privateHistory : normalHistory;
  const accent = viewingPrivate ? colors.vault : colors.accent;
  const accentMuted = viewingPrivate ? colors.vaultMuted : colors.accentMuted;
  const isWarmSession = !isUnlocked && hasActiveSession;

  useFocusEffect(
    useCallback(() => {
      void loadHistory(viewingPrivate);
    }, [viewingPrivate, loadHistory]),
  );

  // Re-hydrate from SQLite whenever the app returns to the foreground
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'active') {
          void loadHistory(viewingPrivate);
        }
      },
    );
    return () => {
      subscription.remove();
    };
  }, [viewingPrivate, loadHistory]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => {
      const titleMatch = entry.mangaTitle.toLowerCase().includes(q);
      const chapterMatch = formatChapterName(entry).toLowerCase().includes(q);
      return titleMatch || chapterMatch;
    });
  }, [entries, searchQuery]);

  const sections = useMemo<HistorySection[]>(() => {
    const grouped = new Map<string, HistoryEntry[]>();
    for (const entry of filteredEntries) {
      const key = formatDayGroup(entry.readAt);
      const list = grouped.get(key);
      if (list) {
        list.push(entry);
      } else {
        grouped.set(key, [entry]);
      }
    }
    return Array.from(grouped.entries()).map(([title, data]) => ({
      title,
      data,
    }));
  }, [filteredEntries]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadHistory(viewingPrivate);
    } finally {
      setRefreshing(false);
    }
  }, [viewingPrivate, loadHistory]);

  const handlePrivacyEyePress = useCallback(() => {
    if (isUnlocked || hasActiveSession) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    toggleVaultView();
  }, [hasActiveSession, isUnlocked, toggleVaultView]);

  const handleResume = useCallback((entry: HistoryEntry) => {
    const sourceMangaId = extractSourceMangaId(entry.sourceId, entry.mangaId);
    router.push({
      pathname: '/reader/[sourceId]/[mangaId]/[chapterId]',
      params: {
        sourceId: entry.sourceId,
        mangaId: encodeURIComponent(sourceMangaId),
        chapterId: encodeURIComponent(entry.chapterId),
        initialPage: String(entry.pageIndex ?? 0),
      },
    });
  }, []);

  const handleOpenManga = useCallback((entry: HistoryEntry) => {
    const sourceMangaId = extractSourceMangaId(entry.sourceId, entry.mangaId);
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: entry.sourceId,
        mangaId: encodeURIComponent(sourceMangaId),
        title: entry.mangaTitle,
        coverUrl: entry.mangaCoverUrl,
        url: '',
      },
    });
  }, []);

  const handleDeleteEntry = useCallback(
    (entry: HistoryEntry) => {
      Alert.alert(
        'Remove from History',
        `Remove "${entry.mangaTitle}" (${formatChapterName(entry)}) from ${viewingPrivate ? 'Private History' : 'History'}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await removeEntry(entry.id, viewingPrivate);
                void Haptics.selectionAsync();
              })();
            },
          },
        ],
      );
    },
    [removeEntry, viewingPrivate],
  );

  const handleClearAll = useCallback(() => {
    if (entries.length === 0) return;
    Alert.alert(
      viewingPrivate ? 'Clear Private History' : 'Clear Reading History',
      viewingPrivate
        ? 'Delete all reading history in your Private Vault? Your normal reading history will not be affected.'
        : 'Delete all normal reading history? Your Private Vault history will remain untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await clearAll(viewingPrivate);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            })();
          },
        },
      ],
    );
  }, [clearAll, entries.length, viewingPrivate]);

  const renderItem = useCallback(
    ({ item }: { item: HistoryEntry }) => {
      const source = getSourceById(item.sourceId);
      const headers = item.mangaCoverUrl
        ? source?.getImageHeaders(item.mangaCoverUrl)
        : undefined;
      const pageLabel =
        item.totalPages > 0
          ? `Page ${item.pageIndex + 1} / ${item.totalPages}`
          : `Page ${item.pageIndex + 1}`;

      return (
        <AnimatedPressable
          onPress={() => handleOpenManga(item)}
          pressScale={0.985}
          haptic="selection"
          style={[
            styles.row,
            viewingPrivate && { borderColor: colors.vaultBorder },
          ]}
        >
          {/* Cover Thumbnail */}
          <View style={styles.coverWrap}>
            {item.mangaCoverUrl ? (
              <Image
                source={
                  headers
                    ? { uri: item.mangaCoverUrl, headers }
                    : { uri: item.mangaCoverUrl }
                }
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
              />
            ) : (
              <Ionicons
                name="book-outline"
                size={18}
                color={colors.textMuted}
              />
            )}
          </View>

          {/* Details */}
          <View style={styles.rowBody}>
            <Text style={styles.mangaTitle} numberOfLines={1}>
              {item.mangaTitle}
            </Text>
            <Text style={styles.chapterTitle} numberOfLines={1}>
              {formatChapterName(item)}
            </Text>
            <Text style={styles.metaText} numberOfLines={1}>
              {pageLabel} · {formatTime(item.readAt)}
              {source ? ` · ${source.name}` : ''}
            </Text>
          </View>

          {/* Actions: Resume + Delete */}
          <View style={styles.rowActions}>
            <AnimatedPressable
              onPress={(e) => {
                e.stopPropagation();
                handleResume(item);
              }}
              pressScale={0.93}
              haptic="light"
              style={[styles.resumeBtn, { backgroundColor: accentMuted }]}
              accessibilityLabel={`Resume ${item.mangaTitle}`}
            >
              <Ionicons name="play" size={12} color={accent} />
              <Text style={[styles.resumeText, { color: accent }]}>Resume</Text>
            </AnimatedPressable>

            <AnimatedPressable
              onPress={(e) => {
                e.stopPropagation();
                handleDeleteEntry(item);
              }}
              pressScale={0.88}
              haptic="selection"
              hitSlop={layout.hitSlop}
              style={styles.deleteIconBtn}
              accessibilityLabel={`Delete ${item.mangaTitle} history`}
            >
              <Ionicons
                name="trash-outline"
                size={16}
                color={colors.textTertiary}
              />
            </AnimatedPressable>
          </View>
        </AnimatedPressable>
      );
    },
    [
      accent,
      accentMuted,
      handleDeleteEntry,
      handleOpenManga,
      handleResume,
      viewingPrivate,
    ],
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Top Bar */}
      <View
        style={[
          styles.header,
          isUnlocked && { borderBottomColor: colors.vaultBorder },
        ]}
      >
        <View style={styles.headerLeft}>
          {viewingPrivate ? (
            <Ionicons name="lock-open" size={18} color={colors.vault} />
          ) : null}
          <Text style={styles.headerTitle}>
            {viewingPrivate ? 'Private History' : 'History'}
          </Text>
        </View>

        <View style={styles.headerActions}>
          {/* Toggleable inline search */}
          <AnimatedPressable
            onPress={() => {
              setSearchOpen((prev) => {
                if (prev) {
                  setSearchQuery('');
                } else {
                  setTimeout(() => searchInputRef.current?.focus(), 60);
                }
                return !prev;
              });
            }}
            pressScale={0.92}
            haptic="selection"
            hitSlop={layout.hitSlop}
            style={[
              styles.iconBtn,
              searchOpen && { backgroundColor: accentMuted },
            ]}
            accessibilityLabel={searchOpen ? 'Close history search' : 'Search history'}
          >
            <Ionicons
              name={searchOpen ? 'close' : 'search'}
              size={19}
              color={searchOpen ? accent : colors.textSecondary}
            />
          </AnimatedPressable>

          {entries.length > 0 ? (
            <AnimatedPressable
              onPress={handleClearAll}
              pressScale={0.92}
              haptic="selection"
              hitSlop={layout.hitSlop}
              style={styles.iconBtn}
              accessibilityLabel="Clear all history"
            >
              <Ionicons
                name="trash-outline"
                size={18}
                color={colors.textSecondary}
              />
            </AnimatedPressable>
          ) : null}

          {/* Consistent 3-state Privacy Eye + Hard Lock */}
          {isUnlocked ? (
            <>
              <AnimatedPressable
                onPress={handlePrivacyEyePress}
                pressScale={0.92}
                hitSlop={layout.hitSlop}
                style={styles.eyeBtnUnlocked}
                accessibilityLabel="Switch back to Normal view"
              >
                <Ionicons name="eye" size={20} color={colors.vault} />
              </AnimatedPressable>
              <AnimatedPressable
                onPress={lockVault}
                pressScale={0.92}
                haptic="medium"
                hitSlop={layout.hitSlop}
                style={styles.lockBtn}
                accessibilityLabel="Hard Lock Private Vault"
              >
                <Ionicons name="lock-closed-outline" size={17} color="#FFFFFF" />
              </AnimatedPressable>
            </>
          ) : isWarmSession ? (
            <AnimatedPressable
              onPress={handlePrivacyEyePress}
              onLongPress={lockVault}
              pressScale={0.92}
              longPressHaptic="medium"
              hitSlop={layout.hitSlop}
              style={styles.eyeBtnWarm}
              accessibilityLabel="Quick-switch back to Private Vault. Long press to hard lock."
            >
              <Ionicons name="eye-outline" size={20} color={colors.vault} />
              <WarmSessionDot />
            </AnimatedPressable>
          ) : (
            <AnimatedPressable
              onPress={handlePrivacyEyePress}
              pressScale={0.92}
              hitSlop={layout.hitSlop}
              style={styles.iconBtn}
              accessibilityLabel="Unlock Private Vault"
            >
              <Ionicons
                name="eye-off-outline"
                size={21}
                color={colors.textTertiary}
              />
            </AnimatedPressable>
          )}
        </View>
      </View>

      {/* Expandable Inline Search Bar */}
      {searchOpen ? (
        <View style={styles.searchWrap}>
          <View
            style={[
              styles.searchBar,
              viewingPrivate && { borderColor: colors.vaultBorder },
            ]}
          >
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              ref={searchInputRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                viewingPrivate
                  ? 'Search Private History...'
                  : 'Search history by title or chapter...'
              }
              placeholderTextColor={colors.textTertiary}
              style={styles.searchInput}
              returnKeyType="search"
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
            {searchQuery.length > 0 ? (
              <AnimatedPressable
                onPress={() => setSearchQuery('')}
                pressScale={0.9}
                haptic="selection"
                hitSlop={layout.hitSlop}
                accessibilityLabel="Clear history search"
              >
                <Ionicons
                  name="close-circle"
                  size={17}
                  color={colors.textTertiary}
                />
              </AnimatedPressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Vault Scope Control when Unlocked */}
      {isUnlocked ? (
        <View style={styles.vaultBanner}>
          <View style={styles.vaultBannerInfo}>
            <Ionicons
              name={viewingPrivate ? 'shield-checkmark' : 'eye-outline'}
              size={15}
              color={colors.vault}
            />
            <Text style={styles.vaultBannerText} numberOfLines={1}>
              {viewingPrivate
                ? 'Isolated Private Vault History'
                : 'Peeking at Normal History'}
            </Text>
          </View>

          <AnimatedSegmentedControl<HistoryScope>
            options={SCOPE_OPTIONS}
            value={activeScope}
            onChange={(nextScope) =>
              setPeekNormalWhileUnlocked(nextScope === 'normal')
            }
            accentColor={colors.vault}
            size="sm"
          />
        </View>
      ) : null}

      <AnimatedPanel transitionKey={activeScope} style={styles.panelFlex}>
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionHeaderText}>{section.title}</Text>
            </View>
          )}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: layout.tabBarHeight + insets.bottom + spacing.xl },
            sections.length === 0 && styles.emptyListContent,
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={accent}
            />
          }
          ListEmptyComponent={
            loading && entries.length === 0 ? (
              <View style={styles.loaderWrap}>
                <ActivityIndicator size="large" color={accent} />
              </View>
            ) : (
              <EmptyState
                icon={
                  searchQuery.trim().length > 0
                    ? 'search-outline'
                    : viewingPrivate
                      ? 'lock-closed-outline'
                      : 'time-outline'
                }
                accentColor={accent}
                title={
                  searchQuery.trim().length > 0
                    ? 'No matching history'
                    : viewingPrivate
                      ? 'No private reading history'
                      : 'No reading history yet'
                }
                subtitle={
                  searchQuery.trim().length > 0
                    ? `No ${viewingPrivate ? 'private ' : ''}history entries matched "${searchQuery.trim()}".`
                    : viewingPrivate
                      ? 'Chapters you read from Private Vault titles are recorded strictly here and stay hidden when locked.'
                      : 'Chapters you read will appear here so you can resume right where you left off.'
                }
                actionLabel={
                  searchQuery.trim().length > 0
                    ? 'Clear Search'
                    : viewingPrivate
                      ? undefined
                      : 'Browse Manga'
                }
                onAction={
                  searchQuery.trim().length > 0
                    ? () => setSearchQuery('')
                    : viewingPrivate
                      ? undefined
                      : () => router.navigate('/(tabs)/browse')
                }
              />
            )
          }
        />
      </AnimatedPanel>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  panelFlex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeBtnUnlocked: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: 1,
    borderColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.vault,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 8,
  },
  eyeBtnWarm: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  warmSessionDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.vault,
    shadowColor: colors.vault,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 4,
  },
  lockBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 40,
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
  vaultBanner: {
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.lg,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  vaultBannerInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  vaultBannerText: {
    ...typography.caption1,
    color: colors.textPrimary,
    fontWeight: '600',
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  emptyListContent: {
    flexGrow: 1,
  },
  loaderWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
  },
  sectionHeader: {
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  sectionHeaderText: {
    ...typography.caption1,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    color: colors.textTertiary,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.sm + 2,
    marginBottom: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  coverWrap: {
    width: 48,
    height: 68,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  mangaTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  chapterTitle: {
    ...typography.footnote,
    color: colors.textSecondary,
  },
  metaText: {
    ...typography.caption2,
    color: colors.textTertiary,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  rowActions: {
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  resumeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radii.pill,
  },
  resumeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  deleteIconBtn: {
    padding: 4,
  },
});
