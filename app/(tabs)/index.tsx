import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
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
  AnimatedSheet,
  CategoryModal,
  EmptyState,
  LibraryDisplaySheet,
  MangaCard,
} from '../../src/components';
import { getResumeChapter } from '../../src/db';
import { getSourceById } from '../../src/sources';
import { useDownloadStore, useLibraryStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { LibraryManga } from '../../src/types/manga';

const GRID_PADDING = spacing.md;
const GRID_GAP = spacing.sm + 2;
const SHEET_DISMISS_HANDOFF_MS = 240;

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

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const hasActiveSession = useVaultStore((s) => s.hasActiveSession);
  const toggleVaultView = useVaultStore((s) => s.toggleVaultView);
  const lockVault = useVaultStore((s) => s.lock);

  const normalManga = useLibraryStore((s) => s.normalManga);
  const privateManga = useLibraryStore((s) => s.privateManga);
  const normalCategories = useLibraryStore((s) => s.normalCategories);
  const privateCategories = useLibraryStore((s) => s.privateCategories);
  const activeCategoryId = useLibraryStore((s) => s.activeCategoryId);
  const privateActiveCategoryId = useLibraryStore(
    (s) => s.privateActiveCategoryId,
  );
  const loading = useLibraryStore((s) => s.loading);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const setActiveCategory = useLibraryStore((s) => s.setActiveCategory);
  const moveToVault = useLibraryStore((s) => s.moveToVault);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const displaySettings = useLibraryStore((s) => s.displaySettings);
  const hydrateDisplaySettings = useLibraryStore(
    (s) => s.hydrateDisplaySettings,
  );
  const resetLibraryFilters = useLibraryStore((s) => s.resetLibraryFilters);

  const downloadRecords = useDownloadStore((s) => s.recordsByChapterKey);
  const getDownloadedCountForManga = useDownloadStore(
    (s) => s.getDownloadedCountForManga,
  );
  const getActiveQueue = useDownloadStore((s) => s.getActiveQueue);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [displaySheetVisible, setDisplaySheetVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionManga, setActionManga] = useState<LibraryManga | null>(null);
  const [sheetSnapshot, setSheetSnapshot] = useState<LibraryManga | null>(null);
  const [categoryModalMode, setCategoryModalMode] = useState<
    'manage' | 'assign' | null
  >(null);
  const [assignTargetManga, setAssignTargetManga] =
    useState<LibraryManga | null>(null);
  const sheetTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearSheetTransitionTimer = useCallback(() => {
    if (sheetTransitionTimerRef.current !== null) {
      clearTimeout(sheetTransitionTimerRef.current);
      sheetTransitionTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSheetTransitionTimer, [clearSheetTransitionTimer]);

  // Strict privacy isolation: never mix normal and private arrays
  const currentManga = isUnlocked ? privateManga : normalManga;
  const currentCategories = isUnlocked ? privateCategories : normalCategories;
  const currentCategoryId = isUnlocked
    ? privateActiveCategoryId
    : activeCategoryId;
  const accent = isUnlocked ? colors.vault : colors.accent;
  const accentMuted = isUnlocked ? colors.vaultMuted : colors.accentMuted;
  const isWarmSession = !isUnlocked && hasActiveSession;

  const isListMode = displaySettings.displayMode === 'list';
  const activeColumns = isListMode ? 1 : displaySettings.gridColumns;
  const hasDisplayFilters =
    displaySettings.filterUnreadOnly ||
    displaySettings.filterDownloadedOnly ||
    displaySettings.filterStatus !== 'all' ||
    displaySettings.filterSourceId !== null;

  const activeDownloadQueue = useMemo(
    () => getActiveQueue(isUnlocked),
    [downloadRecords, getActiveQueue, isUnlocked],
  );
  const activeQueueCount = useMemo(
    () =>
      activeDownloadQueue.filter(
        (item) => item.status === 'downloading' || item.status === 'queued',
      ).length,
    [activeDownloadQueue],
  );

  const cardWidth = useMemo(() => {
    const cols = displaySettings.gridColumns;
    const usable = width - GRID_PADDING * 2 - GRID_GAP * (cols - 1);
    return Math.floor(usable / cols);
  }, [width, displaySettings.gridColumns]);

  // Hydrate persisted library display settings on mount
  useEffect(() => {
    void hydrateDisplaySettings();
  }, [hydrateDisplaySettings]);

  // Reload whenever screen focuses or vault unlock state changes
  useFocusEffect(
    useCallback(() => {
      void loadLibrary(isUnlocked);
    }, [isUnlocked, loadLibrary]),
  );

  useEffect(() => {
    void loadLibrary(isUnlocked);
    // Close any open manga/category modals and cancel deferred handoffs when vault hides/locks
    if (!isUnlocked) {
      clearSheetTransitionTimer();
      setActionManga((prev) => (prev?.isPrivate ? null : prev));
      setSheetSnapshot((prev) => (prev?.isPrivate ? null : prev));
      setAssignTargetManga((prev) => (prev?.isPrivate ? null : prev));
      setCategoryModalMode(null);
    }
  }, [clearSheetTransitionTimer, isUnlocked, loadLibrary]);

  const filteredManga = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = currentManga.filter((item) => {
      if (
        currentCategoryId !== null &&
        !item.categoryIds.includes(currentCategoryId)
      ) {
        return false;
      }
      if (query.length > 0 && !item.title.toLowerCase().includes(query)) {
        return false;
      }
      if (displaySettings.filterUnreadOnly && item.unreadCount <= 0) {
        return false;
      }
      if (
        displaySettings.filterDownloadedOnly &&
        getDownloadedCountForManga(item.sourceId, item.sourceMangaId) <= 0
      ) {
        return false;
      }
      if (
        displaySettings.filterStatus !== 'all' &&
        item.status !== displaySettings.filterStatus
      ) {
        return false;
      }
      if (
        displaySettings.filterSourceId !== null &&
        item.sourceId !== displaySettings.filterSourceId
      ) {
        return false;
      }
      return true;
    });

    const dir = displaySettings.sortAsc ? 1 : -1;
    filtered.sort((a, b) => {
      switch (displaySettings.sortBy) {
        case 'alphabetical':
          return a.title.localeCompare(b.title) * dir;
        case 'dateAdded':
          return ((a.dateAdded ?? 0) - (b.dateAdded ?? 0)) * dir;
        case 'unreadCount': {
          const diff = a.unreadCount - b.unreadCount;
          return diff !== 0 ? diff * dir : a.title.localeCompare(b.title);
        }
        case 'lastRead':
        default: {
          const aTime = a.lastReadAt ?? a.dateAdded ?? 0;
          const bTime = b.lastReadAt ?? b.dateAdded ?? 0;
          const diff = aTime - bTime;
          return diff !== 0 ? diff * dir : a.title.localeCompare(b.title);
        }
      }
    });

    return filtered;
  }, [
    currentManga,
    currentCategoryId,
    searchQuery,
    displaySettings.filterUnreadOnly,
    displaySettings.filterDownloadedOnly,
    displaySettings.filterStatus,
    displaySettings.filterSourceId,
    displaySettings.sortBy,
    displaySettings.sortAsc,
    downloadRecords,
    getDownloadedCountForManga,
  ]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadLibrary(isUnlocked);
    } finally {
      setRefreshing(false);
    }
  }, [isUnlocked, loadLibrary]);

  const handlePrivacyEyePress = useCallback(() => {
    if (isUnlocked) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setSearchOpen(false);
      setSearchQuery('');
    } else if (hasActiveSession) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    toggleVaultView();
  }, [hasActiveSession, isUnlocked, toggleVaultView]);

  const handleHardLock = useCallback(() => {
    lockVault();
    setSearchOpen(false);
    setSearchQuery('');
  }, [lockVault]);

  const handleOpenManga = useCallback((manga: LibraryManga) => {
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: manga.sourceId,
        mangaId: encodeURIComponent(manga.sourceMangaId),
        title: manga.title,
        coverUrl: manga.coverUrl,
        url: manga.url,
      },
    });
  }, []);

  const handleQuickResume = useCallback(
    async (manga: LibraryManga) => {
      try {
        const chapter = await getResumeChapter(
          manga.sourceId,
          manga.sourceMangaId,
        );
        if (chapter) {
          router.push({
            pathname: '/reader/[sourceId]/[mangaId]/[chapterId]',
            params: {
              sourceId: manga.sourceId,
              mangaId: encodeURIComponent(manga.sourceMangaId),
              chapterId: encodeURIComponent(chapter.id),
              initialPage: String(chapter.lastPageRead ?? 0),
            },
          });
          return;
        }
      } catch {
        // Fallback to manga detail if chapter lookup fails
      }
      handleOpenManga(manga);
    },
    [handleOpenManga],
  );

  const handleLongPressManga = useCallback(
    (manga: LibraryManga) => {
      clearSheetTransitionTimer();
      setActionManga(manga);
      setSheetSnapshot(manga);
    },
    [clearSheetTransitionTimer],
  );

  const handleMoveToVault = useCallback(async () => {
    if (!actionManga) return;
    const target = actionManga;
    const nextPrivate = !target.isPrivate;
    setActionManga(null);

    try {
      await moveToVault(target.sourceId, target.sourceMangaId, nextPrivate);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert(
        'Action Failed',
        err instanceof Error ? err.message : 'Unable to move manga.',
      );
    }
  }, [actionManga, moveToVault]);

  const handleOpenAssignCategories = useCallback(() => {
    if (!actionManga) return;
    const target = actionManga;
    setActionManga(null);
    clearSheetTransitionTimer();
    sheetTransitionTimerRef.current = setTimeout(() => {
      sheetTransitionTimerRef.current = null;
      if (target.isPrivate && !useVaultStore.getState().isUnlocked) {
        return;
      }
      setAssignTargetManga(target);
      setCategoryModalMode('assign');
    }, SHEET_DISMISS_HANDOFF_MS);
  }, [actionManga, clearSheetTransitionTimer]);

  const handleRemoveFromLibrary = useCallback(() => {
    if (!actionManga) return;
    const target = actionManga;
    setActionManga(null);
    clearSheetTransitionTimer();
    sheetTransitionTimerRef.current = setTimeout(() => {
      sheetTransitionTimerRef.current = null;
      if (target.isPrivate && !useVaultStore.getState().isUnlocked) {
        return;
      }
      Alert.alert(
        'Remove from Library',
        `Remove "${target.title}" from your ${target.isPrivate ? 'Private Vault' : 'Library'}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await toggleFavorite(
                  {
                    id: target.id,
                    sourceId: target.sourceId,
                    sourceMangaId: target.sourceMangaId,
                    url: target.url,
                    title: target.title,
                    coverUrl: target.coverUrl,
                  },
                  target.isPrivate,
                );
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              })();
            },
          },
        ],
      );
    }, SHEET_DISMISS_HANDOFF_MS);
  }, [actionManga, clearSheetTransitionTimer, toggleFavorite]);

  const renderMangaItem = useCallback(
    ({ item }: { item: LibraryManga }) => {
      const source = getSourceById(item.sourceId);
      const downloadedCount = getDownloadedCountForManga(
        item.sourceId,
        item.sourceMangaId,
      );

      if (isListMode) {
        const headers = item.coverUrl
          ? source?.getImageHeaders(item.coverUrl)
          : undefined;
        return (
          <AnimatedPressable
            onPress={() => handleOpenManga(item)}
            onLongPress={() => handleLongPressManga(item)}
            delayLongPress={260}
            pressScale={0.985}
            haptic="selection"
            longPressHaptic="medium"
            style={[
              styles.listRow,
              item.isPrivate && styles.listRowPrivate,
            ]}
          >
            <View style={styles.listThumb}>
              {item.coverUrl ? (
                <Image
                  source={
                    headers
                      ? { uri: item.coverUrl, headers }
                      : { uri: item.coverUrl }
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

            <View style={styles.listBody}>
              <Text style={styles.listTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <View style={styles.listMetaRow}>
                {displaySettings.showSourceBadge ? (
                  <Text style={styles.listMetaText} numberOfLines={1}>
                    {source?.name ?? item.sourceId}
                  </Text>
                ) : null}
                {item.status && item.status !== 'unknown' ? (
                  <Text style={styles.listMetaText} numberOfLines={1}>
                    {displaySettings.showSourceBadge ? ' · ' : ''}
                    {item.status.charAt(0).toUpperCase() + item.status.slice(1)}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.listTrailing}>
              {displaySettings.showDownloadedBadge && downloadedCount > 0 ? (
                <View style={styles.listDownloadedBadge}>
                  <Text style={styles.listDownloadedText}>
                    {downloadedCount > 999 ? '999+' : downloadedCount}
                  </Text>
                </View>
              ) : null}

              {item.unreadCount > 0 ? (
                <View
                  style={[
                    styles.listUnreadBadge,
                    { backgroundColor: item.isPrivate ? colors.vault : colors.unreadBadgeBg },
                  ]}
                >
                  <Text style={styles.listUnreadText}>
                    {item.unreadCount > 999 ? '999+' : item.unreadCount}
                  </Text>
                </View>
              ) : null}

              {item.isPrivate && isUnlocked ? (
                <Ionicons name="lock-closed" size={14} color={colors.vault} />
              ) : null}

              {displaySettings.showQuickResume ? (
                <AnimatedPressable
                  onPress={(e) => {
                    e.stopPropagation();
                    void handleQuickResume(item);
                  }}
                  pressScale={0.9}
                  haptic="light"
                  hitSlop={layout.hitSlop}
                  style={[
                    styles.listPlayBtn,
                    { backgroundColor: accentMuted },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Quick resume ${item.title}`}
                >
                  <Ionicons
                    name="play"
                    size={13}
                    color={accent}
                    style={{ marginLeft: 1.5 }}
                  />
                </AnimatedPressable>
              ) : null}
            </View>
          </AnimatedPressable>
        );
      }

      return (
        <MangaCard
          title={item.title}
          coverUrl={item.coverUrl}
          sourceId={item.sourceId}
          sourceName={source?.name}
          unreadCount={item.unreadCount}
          downloadedCount={downloadedCount}
          showDownloadedBadge={displaySettings.showDownloadedBadge}
          isPrivate={item.isPrivate}
          showPrivateBadge={isUnlocked}
          showSourceBadge={displaySettings.showSourceBadge}
          showQuickResume={displaySettings.showQuickResume}
          onQuickResume={() => void handleQuickResume(item)}
          width={cardWidth}
          onPress={() => handleOpenManga(item)}
          onLongPress={() => handleLongPressManga(item)}
        />
      );
    },
    [
      accent,
      accentMuted,
      cardWidth,
      displaySettings.showDownloadedBadge,
      displaySettings.showQuickResume,
      displaySettings.showSourceBadge,
      downloadRecords,
      getDownloadedCountForManga,
      handleLongPressManga,
      handleOpenManga,
      handleQuickResume,
      isListMode,
      isUnlocked,
    ],
  );

  const displayedActionManga = actionManga ?? sheetSnapshot;

  const actionCoverHeaders = useMemo(() => {
    if (!displayedActionManga?.coverUrl) return undefined;
    return getSourceById(displayedActionManga.sourceId)?.getImageHeaders(
      displayedActionManga.coverUrl,
    );
  }, [displayedActionManga]);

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
          {isUnlocked ? (
            <View style={styles.vaultTitleBadge}>
              <Ionicons name="lock-open" size={18} color={colors.vault} />
              <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
                Private Vault
              </Text>
            </View>
          ) : (
            <Text style={styles.headerTitle}>Library</Text>
          )}
          <View
            style={[
              styles.countBadge,
              { backgroundColor: accentMuted },
            ]}
          >
            <Text style={[styles.countBadgeText, { color: accent }]}>
              {filteredManga.length}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          {/* Downloads & Queue button */}
          <AnimatedPressable
            onPress={() => router.push('/downloads')}
            pressScale={0.93}
            haptic="selection"
            hitSlop={layout.hitSlop}
            style={[
              styles.iconBtn,
              activeQueueCount > 0 && { backgroundColor: accentMuted },
            ]}
            accessibilityLabel="Open downloads"
          >
            <Ionicons
              name="cloud-download-outline"
              size={19}
              color={activeQueueCount > 0 ? accent : colors.textSecondary}
            />
            {activeQueueCount > 0 ? (
              <View
                style={[
                  styles.downloadActiveBadge,
                  { backgroundColor: accent },
                ]}
              >
                <Text style={styles.downloadActiveBadgeText}>
                  {activeQueueCount > 9 ? '9+' : activeQueueCount}
                </Text>
              </View>
            ) : null}
          </AnimatedPressable>

          {/* Display & Filter sheet button */}
          <AnimatedPressable
            onPress={() => setDisplaySheetVisible(true)}
            pressScale={0.93}
            haptic="selection"
            hitSlop={layout.hitSlop}
            style={[
              styles.iconBtn,
              hasDisplayFilters && { backgroundColor: accentMuted },
            ]}
            accessibilityLabel="Display and filter library"
          >
            <Ionicons
              name="filter-outline"
              size={19}
              color={hasDisplayFilters ? accent : colors.textSecondary}
            />
            {hasDisplayFilters ? (
              <View
                style={[styles.filterActiveDot, { backgroundColor: accent }]}
              />
            ) : null}
          </AnimatedPressable>

          {/* Inline search toggle */}
          <AnimatedPressable
            onPress={() => {
              setSearchOpen((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            pressScale={0.93}
            haptic="selection"
            hitSlop={layout.hitSlop}
            style={[
              styles.iconBtn,
              searchOpen && { backgroundColor: accentMuted },
            ]}
            accessibilityLabel="Search library"
          >
            <Ionicons
              name={searchOpen ? 'close' : 'search'}
              size={20}
              color={searchOpen ? accent : colors.textSecondary}
            />
          </AnimatedPressable>

          {/* Signature Privacy Eye Icon (3-state Quick-Switch + Hard Lock) */}
          {isUnlocked ? (
            <>
              <AnimatedPressable
                onPress={handlePrivacyEyePress}
                pressScale={0.92}
                hitSlop={layout.hitSlop}
                style={styles.eyeBtnUnlocked}
                accessibilityLabel="Switch back to Normal Library"
              >
                <Ionicons name="eye" size={20} color={colors.vault} />
              </AnimatedPressable>
              <AnimatedPressable
                onPress={handleHardLock}
                pressScale={0.92}
                haptic="medium"
                hitSlop={layout.hitSlop}
                style={styles.lockNowBtn}
                accessibilityLabel="Hard Lock Private Vault"
              >
                <Ionicons name="lock-closed-outline" size={17} color="#FFFFFF" />
              </AnimatedPressable>
            </>
          ) : isWarmSession ? (
            <AnimatedPressable
              onPress={handlePrivacyEyePress}
              onLongPress={handleHardLock}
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
              isUnlocked && { borderColor: colors.vaultBorder },
            ]}
          >
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                isUnlocked ? 'Filter Private Vault...' : 'Filter Library...'
              }
              placeholderTextColor={colors.textTertiary}
              style={styles.searchInput}
              autoFocus
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            {searchQuery.length > 0 ? (
              <AnimatedPressable
                onPress={() => setSearchQuery('')}
                pressScale={0.9}
                haptic="selection"
                hitSlop={layout.hitSlop}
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

      {/* Smoothly Transitioning Library Body (Category Strip + Manga Grid) */}
      <AnimatedPanel
        transitionKey={isUnlocked ? 'vault' : 'normal'}
        style={styles.panelFlex}
      >
        {/* Horizontal Category Pills */}
        <View style={styles.categoriesWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoriesContent}
          >
            <AnimatedPressable
              onPress={() => setActiveCategory(null, isUnlocked)}
              pressScale={0.95}
              haptic="selection"
              style={[
                styles.categoryPill,
                currentCategoryId === null && {
                  backgroundColor: accent,
                  borderColor: accent,
                },
              ]}
            >
              <Text
                style={[
                  styles.categoryPillText,
                  currentCategoryId === null && styles.categoryPillTextActive,
                ]}
              >
                All
              </Text>
            </AnimatedPressable>

            {currentCategories.map((cat) => {
              const active = currentCategoryId === cat.id;
              return (
                <AnimatedPressable
                  key={cat.id}
                  onPress={() => setActiveCategory(cat.id, isUnlocked)}
                  onLongPress={() => {
                    setAssignTargetManga(null);
                    setCategoryModalMode('manage');
                  }}
                  pressScale={0.95}
                  haptic="selection"
                  longPressHaptic="light"
                  style={[
                    styles.categoryPill,
                    active && {
                      backgroundColor: accent,
                      borderColor: accent,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryPillText,
                      active && styles.categoryPillTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {cat.name}
                  </Text>
                </AnimatedPressable>
              );
            })}

            <AnimatedPressable
              onPress={() => {
                setAssignTargetManga(null);
                setCategoryModalMode('manage');
              }}
              pressScale={0.95}
              haptic="selection"
              style={[
                styles.categoryAddPill,
                isUnlocked && { borderColor: colors.vaultBorder },
              ]}
              accessibilityLabel="Manage categories"
            >
              <Ionicons name="add" size={16} color={accent} />
            </AnimatedPressable>
          </ScrollView>
        </View>

        {/* Dynamic Grid / List Library */}
        <FlatList
          key={`${displaySettings.displayMode}:${displaySettings.gridColumns}`}
          data={filteredManga}
          keyExtractor={(item) => item.id}
          numColumns={activeColumns}
          renderItem={renderMangaItem}
          columnWrapperStyle={isListMode ? undefined : styles.gridRow}
          contentContainerStyle={[
            isListMode ? styles.listContent : styles.gridContent,
            { paddingBottom: layout.tabBarHeight + insets.bottom + spacing.xl },
            filteredManga.length === 0 && styles.gridEmptyContent,
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing || (loading && currentManga.length > 0)}
              onRefresh={() => void handleRefresh()}
              tintColor={accent}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={isUnlocked ? 'lock-closed-outline' : 'library-outline'}
              accentColor={accent}
              title={
                searchQuery.trim().length > 0 || hasDisplayFilters
                  ? 'No matching series'
                  : isUnlocked
                    ? 'Private Vault is empty'
                    : 'Your library is empty'
              }
              subtitle={
                searchQuery.trim().length > 0
                  ? `No titles matched "${searchQuery.trim()}".`
                  : hasDisplayFilters
                    ? 'No titles match your active library filters.'
                    : isUnlocked
                      ? 'Long-press any manga in your library or toggle Private Vault on a manga page to hide it securely here.'
                      : 'Discover manga from Asura Scans, Omega Scans, Mgeko, Manga District, MangaKakalot, and MangaForFree in Browse.'
              }
              actionLabel={
                searchQuery.trim().length > 0 || hasDisplayFilters
                  ? 'Clear Filters'
                  : 'Explore Sources'
              }
              onAction={() => {
                if (searchQuery.trim().length > 0 || hasDisplayFilters) {
                  setSearchQuery('');
                  void resetLibraryFilters();
                } else {
                  router.navigate('/(tabs)/browse');
                }
              }}
            />
          }
        />
      </AnimatedPanel>

      {/* Reanimated 4 iOS AMOLED Long-Press Action Sheet */}
      <AnimatedSheet
        visible={actionManga !== null}
        onClose={() => setActionManga(null)}
        accentBorderColor={
          displayedActionManga?.isPrivate ? colors.vaultBorder : undefined
        }
        contentStyle={styles.actionSheetContent}
      >
        {displayedActionManga ? (
          <View style={styles.sheetInner}>
            <View style={styles.sheetMangaHeader}>
              <View style={styles.sheetThumb}>
                {displayedActionManga.coverUrl ? (
                  <Image
                    source={
                      actionCoverHeaders
                        ? {
                            uri: displayedActionManga.coverUrl,
                            headers: actionCoverHeaders,
                          }
                        : { uri: displayedActionManga.coverUrl }
                    }
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ) : (
                  <Ionicons
                    name="book-outline"
                    size={20}
                    color={colors.textTertiary}
                  />
                )}
              </View>
              <View style={styles.sheetMangaMeta}>
                <Text style={styles.sheetMangaTitle} numberOfLines={2}>
                  {displayedActionManga.title}
                </Text>
                <Text style={styles.sheetMangaSub}>
                  {getSourceById(displayedActionManga.sourceId)?.name ??
                    displayedActionManga.sourceId}
                  {displayedActionManga.unreadCount > 0
                    ? ` · ${displayedActionManga.unreadCount} unread`
                    : ''}
                </Text>
              </View>
            </View>

            <View style={styles.sheetDivider} />

            <AnimatedPressable
              onPress={() => void handleMoveToVault()}
              pressScale={0.98}
              haptic="selection"
              style={styles.sheetActionRow}
            >
              <View
                style={[
                  styles.sheetActionIcon,
                  { backgroundColor: colors.vaultMuted },
                ]}
              >
                <Ionicons
                  name={
                    displayedActionManga.isPrivate
                      ? 'lock-open-outline'
                      : 'eye-off-outline'
                  }
                  size={19}
                  color={colors.vault}
                />
              </View>
              <View style={styles.sheetActionTextWrap}>
                <Text style={styles.sheetActionTitle}>
                  {displayedActionManga.isPrivate
                    ? 'Move to Normal Library'
                    : 'Move to Private Vault'}
                </Text>
                <Text style={styles.sheetActionSub}>
                  {displayedActionManga.isPrivate
                    ? 'Makes this series & its history visible normally'
                    : 'Hides series & history behind Face ID / PIN'}
                </Text>
              </View>
            </AnimatedPressable>

            <AnimatedPressable
              onPress={handleOpenAssignCategories}
              pressScale={0.98}
              haptic="selection"
              style={styles.sheetActionRow}
            >
              <View
                style={[
                  styles.sheetActionIcon,
                  { backgroundColor: accentMuted },
                ]}
              >
                <Ionicons name="pricetags-outline" size={19} color={accent} />
              </View>
              <View style={styles.sheetActionTextWrap}>
                <Text style={styles.sheetActionTitle}>Assign Categories</Text>
                <Text style={styles.sheetActionSub}>
                  Organize inside{' '}
                  {displayedActionManga.isPrivate ? 'Private Vault' : 'Library'}
                </Text>
              </View>
            </AnimatedPressable>

            <AnimatedPressable
              onPress={handleRemoveFromLibrary}
              pressScale={0.98}
              haptic="light"
              style={styles.sheetActionRow}
            >
              <View
                style={[
                  styles.sheetActionIcon,
                  { backgroundColor: colors.dangerMuted },
                ]}
              >
                <Ionicons
                  name="trash-outline"
                  size={19}
                  color={colors.danger}
                />
              </View>
              <View style={styles.sheetActionTextWrap}>
                <Text
                  style={[styles.sheetActionTitle, { color: colors.danger }]}
                >
                  Remove from Library
                </Text>
                <Text style={styles.sheetActionSub}>
                  Removes saved bookmark from your library
                </Text>
              </View>
            </AnimatedPressable>

            <AnimatedPressable
              onPress={() => setActionManga(null)}
              pressScale={0.97}
              haptic="selection"
              style={styles.sheetCancelBtn}
            >
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </AnimatedPressable>
          </View>
        ) : null}
      </AnimatedSheet>

      {/* Komikku Display / Sort / Filter Bottom Sheet */}
      <LibraryDisplaySheet
        visible={displaySheetVisible}
        onClose={() => setDisplaySheetVisible(false)}
        accentColor={accent}
        accentBorderColor={isUnlocked ? colors.vaultBorder : undefined}
      />

      {/* Category Create / Rename / Delete / Assign Modal */}
      <CategoryModal
        visible={categoryModalMode !== null}
        mode={categoryModalMode ?? 'manage'}
        isPrivate={
          categoryModalMode === 'assign' && assignTargetManga
            ? assignTargetManga.isPrivate
            : isUnlocked
        }
        manga={assignTargetManga}
        onClose={() => {
          setCategoryModalMode(null);
          setAssignTargetManga(null);
        }}
      />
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
    gap: spacing.sm,
  },
  vaultTitleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  countBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
    position: 'relative',
  },
  filterActiveDot: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  downloadActiveBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3.5,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.canvas,
  },
  downloadActiveBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: colors.textOnAccent,
    fontVariant: ['tabular-nums'],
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
  lockNowBtn: {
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
  categoriesWrap: {
    paddingVertical: spacing.sm,
  },
  categoriesContent: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
    alignItems: 'center',
  },
  categoryPill: {
    paddingHorizontal: spacing.md + 2,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 160,
  },
  categoryPillText: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
  },
  categoryAddPill: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridContent: {
    paddingHorizontal: GRID_PADDING,
    paddingTop: spacing.xs,
    gap: GRID_GAP,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    gap: spacing.sm,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  listRowPrivate: {
    borderColor: colors.vaultBorder,
  },
  listThumb: {
    width: 46,
    height: 64,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listBody: {
    flex: 1,
    gap: 4,
  },
  listTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  listMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  listMetaText: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  listTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  listUnreadBadge: {
    minWidth: 24,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listUnreadText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  listDownloadedBadge: {
    minWidth: 24,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.downloadedBadgeBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listDownloadedText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.downloadedBadgeText,
    fontVariant: ['tabular-nums'],
  },
  listPlayBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridEmptyContent: {
    flexGrow: 1,
  },
  gridRow: {
    gap: GRID_GAP,
  },
  actionSheetContent: {
    paddingHorizontal: spacing.lg,
  },
  sheetInner: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
  sheetMangaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  sheetThumb: {
    width: 44,
    height: 64,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetMangaMeta: {
    flex: 1,
    gap: spacing.xxs,
  },
  sheetMangaTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  sheetMangaSub: {
    ...typography.footnote,
    color: colors.textSecondary,
  },
  sheetDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
    marginBottom: spacing.sm,
  },
  sheetActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.md,
  },
  sheetActionIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActionTextWrap: {
    flex: 1,
    gap: 2,
  },
  sheetActionTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  sheetActionSub: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  sheetCancelBtn: {
    marginTop: spacing.sm,
    height: 46,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelText: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
