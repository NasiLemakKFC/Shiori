import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPanel,
  AnimatedPressable,
  EmptyState,
} from '../../src/components';
import {
  getLibraryManga,
  getRecentUpdates,
  upsertChapters,
  type ChapterUpdateItem,
} from '../../src/db';
import { getSourceById } from '../../src/sources';
import { useLibraryStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';

interface UpdateSection {
  title: string;
  data: ChapterUpdateItem[];
}

const SYNC_BATCH_SIZE = 3;

function formatDaySection(timestamp: number): string {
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

function formatChapterLabel(item: ChapterUpdateItem): string {
  if (item.title && item.title.trim().length > 0) {
    return item.title;
  }
  return `Chapter ${item.chapterNumber}`;
}

export default function UpdatesScreen() {
  const insets = useSafeAreaInsets();
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const lockVault = useVaultStore((s) => s.lock);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);

  const [updates, setUpdates] = useState<ChapterUpdateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    done: number;
    total: number;
    currentTitle?: string;
  } | null>(null);
  const [syncErrorCount, setSyncErrorCount] = useState(0);

  const mountedRef = useRef(true);
  const syncTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      syncTokenRef.current += 1;
    };
  }, []);

  const accent = isUnlocked ? colors.vault : colors.accent;
  const accentMuted = isUnlocked ? colors.vaultMuted : colors.accentMuted;

  const loadLocalUpdates = useCallback(async (privateMode: boolean) => {
    try {
      const items = await getRecentUpdates(privateMode, 120);
      if (!mountedRef.current) return;
      // Guard against vault locking while query was in-flight
      if (privateMode && !useVaultStore.getState().isUnlocked) {
        setUpdates([]);
        return;
      }
      setUpdates(items);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadLocalUpdates(isUnlocked);
    }, [isUnlocked, loadLocalUpdates]),
  );

  useEffect(() => {
    // Immediately clear stale list on vault mode transition so private covers never flash
    setUpdates([]);
    setLoading(true);
    syncTokenRef.current += 1;
    setSyncing(false);
    setSyncProgress(null);
    void loadLocalUpdates(isUnlocked);
  }, [isUnlocked, loadLocalUpdates]);

  const handleSyncUpdates = useCallback(async () => {
    if (syncing) return;
    const token = ++syncTokenRef.current;
    const targetPrivate = isUnlocked;

    setSyncing(true);
    setSyncErrorCount(0);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    try {
      const library = await getLibraryManga(targetPrivate);
      if (
        !mountedRef.current ||
        syncTokenRef.current !== token ||
        (targetPrivate && !useVaultStore.getState().isUnlocked)
      ) {
        return;
      }

      if (library.length === 0) {
        await loadLocalUpdates(targetPrivate);
        return;
      }

      setSyncProgress({ done: 0, total: library.length });
      let completed = 0;
      let failures = 0;

      for (let i = 0; i < library.length; i += SYNC_BATCH_SIZE) {
        if (
          !mountedRef.current ||
          syncTokenRef.current !== token ||
          (targetPrivate && !useVaultStore.getState().isUnlocked)
        ) {
          return;
        }

        const batch = library.slice(i, i + SYNC_BATCH_SIZE);
        await Promise.allSettled(
          batch.map(async (manga) => {
            const source = getSourceById(manga.sourceId);
            if (!source) {
              failures += 1;
              return;
            }
            try {
              const chapters = await source.getChapters(manga.sourceMangaId);
              if (chapters.length > 0) {
                await upsertChapters(
                  manga.sourceId,
                  manga.sourceMangaId,
                  chapters,
                );
              }
            } catch {
              failures += 1;
            } finally {
              completed += 1;
              if (mountedRef.current && syncTokenRef.current === token) {
                setSyncProgress({
                  done: completed,
                  total: library.length,
                  currentTitle: manga.title,
                });
              }
            }
          }),
        );
      }

      if (mountedRef.current && syncTokenRef.current === token) {
        setSyncErrorCount(failures);
        await Promise.all([
          loadLocalUpdates(targetPrivate),
          loadLibrary(targetPrivate),
        ]);
        void Haptics.notificationAsync(
          failures > 0
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Success,
        );
      }
    } finally {
      if (mountedRef.current && syncTokenRef.current === token) {
        setSyncing(false);
        setSyncProgress(null);
      }
    }
  }, [isUnlocked, loadLibrary, loadLocalUpdates, syncing]);

  const sections = useMemo<UpdateSection[]>(() => {
    const grouped = new Map<string, ChapterUpdateItem[]>();
    for (const item of updates) {
      const ts = item.uploadedAt ?? item.fetchedAt;
      const key = formatDaySection(ts);
      const list = grouped.get(key);
      if (list) {
        list.push(item);
      } else {
        grouped.set(key, [item]);
      }
    }
    return Array.from(grouped.entries()).map(([title, data]) => ({
      title,
      data,
    }));
  }, [updates]);

  const handleOpenChapter = useCallback((item: ChapterUpdateItem) => {
    router.push({
      pathname: '/reader/[sourceId]/[mangaId]/[chapterId]',
      params: {
        sourceId: item.sourceId,
        mangaId: encodeURIComponent(item.sourceMangaId),
        chapterId: encodeURIComponent(item.id),
        initialPage: String(item.lastPageRead ?? 0),
      },
    });
  }, []);

  const handleOpenManga = useCallback((item: ChapterUpdateItem) => {
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: item.sourceId,
        mangaId: encodeURIComponent(item.sourceMangaId),
        title: item.mangaTitle,
        coverUrl: item.mangaCoverUrl,
        url: item.mangaUrl,
      },
    });
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: ChapterUpdateItem }) => {
      const source = getSourceById(item.sourceId);
      const headers = item.mangaCoverUrl
        ? source?.getImageHeaders(item.mangaCoverUrl)
        : undefined;
      const isRead = Boolean(item.isRead);

      return (
        <AnimatedPressable
          onPress={() => handleOpenChapter(item)}
          pressScale={0.985}
          haptic="selection"
          style={[
            styles.row,
            isUnlocked && { borderColor: colors.vaultBorder },
          ]}
        >
          {/* Cover Thumbnail (tapping opens manga detail) */}
          <AnimatedPressable
            onPress={(e) => {
              e.stopPropagation();
              handleOpenManga(item);
            }}
            pressScale={0.93}
            haptic="selection"
            style={styles.coverWrap}
            accessibilityLabel={`Open ${item.mangaTitle}`}
          >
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
          </AnimatedPressable>

          {/* Info */}
          <View style={styles.rowBody}>
            <Text
              style={[styles.mangaTitle, isRead && styles.textRead]}
              numberOfLines={1}
            >
              {item.mangaTitle}
            </Text>
            <View style={styles.chapterRow}>
              {!isRead ? (
                <View style={[styles.unreadDot, { backgroundColor: accent }]} />
              ) : null}
              <Text
                style={[styles.chapterTitle, isRead && styles.textRead]}
                numberOfLines={1}
              >
                {formatChapterLabel(item)}
              </Text>
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.metaText} numberOfLines={1}>
                {source?.name ?? item.sourceId}
                {item.dateText ? ` · ${item.dateText}` : ''}
                {!isRead && item.lastPageRead && item.lastPageRead > 0
                  ? ` · Page ${item.lastPageRead + 1}`
                  : ''}
              </Text>
            </View>
          </View>

          {/* Right status icon */}
          <View style={styles.rowRight}>
            {isRead ? (
              <Ionicons
                name="checkmark-circle"
                size={20}
                color={colors.textMuted}
              />
            ) : (
              <View style={[styles.readBtn, { backgroundColor: accentMuted }]}>
                <Ionicons name="play" size={13} color={accent} />
              </View>
            )}
          </View>
        </AnimatedPressable>
      );
    },
    [accent, accentMuted, handleOpenChapter, handleOpenManga, isUnlocked],
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View
        style={[
          styles.header,
          isUnlocked && { borderBottomColor: colors.vaultBorder },
        ]}
      >
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Updates</Text>
          {isUnlocked ? (
            <View style={styles.vaultPill}>
              <Ionicons name="lock-open" size={11} color={colors.vault} />
              <Text style={styles.vaultPillText}>Vault</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.headerActions}>
          <AnimatedPressable
            onPress={() => void handleSyncUpdates()}
            disabled={syncing}
            pressScale={0.92}
            hitSlop={layout.hitSlop}
            style={styles.iconBtn}
            accessibilityLabel="Check for chapter updates"
          >
            {syncing ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Ionicons name="refresh" size={19} color={colors.textPrimary} />
            )}
          </AnimatedPressable>

          {isUnlocked ? (
            <AnimatedPressable
              onPress={lockVault}
              pressScale={0.92}
              haptic="medium"
              hitSlop={layout.hitSlop}
              style={styles.lockBtn}
              accessibilityLabel="Lock Private Vault"
            >
              <Ionicons name="lock-closed-outline" size={17} color="#FFFFFF" />
            </AnimatedPressable>
          ) : null}
        </View>
      </View>

      {/* Live Sync Progress Banner */}
      {syncProgress ? (
        <View
          style={[
            styles.syncBanner,
            {
              backgroundColor: accentMuted,
              borderColor: isUnlocked ? colors.vaultBorder : colors.border,
            },
          ]}
        >
          <ActivityIndicator size="small" color={accent} />
          <View style={styles.syncBannerTextWrap}>
            <Text style={[styles.syncBannerTitle, { color: accent }]}>
              Checking updates ({syncProgress.done} / {syncProgress.total})
            </Text>
            {syncProgress.currentTitle ? (
              <Text style={styles.syncBannerSub} numberOfLines={1}>
                {syncProgress.currentTitle}
              </Text>
            ) : null}
          </View>
        </View>
      ) : syncErrorCount > 0 ? (
        <View style={styles.warningBanner}>
          <Ionicons
            name="alert-circle-outline"
            size={16}
            color={colors.warning}
          />
          <Text style={styles.warningBannerText}>
            {syncErrorCount} source{syncErrorCount > 1 ? 's' : ''} couldn’t be
            refreshed. Open Browse → WebView if Cloudflare is active.
          </Text>
        </View>
      ) : null}

      <AnimatedPanel
        transitionKey={isUnlocked ? 'vault' : 'normal'}
        style={styles.panelFlex}
      >
        <SectionList
          sections={sections}
          keyExtractor={(item) => `${item.mangaKey}::${item.id}`}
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
              refreshing={syncing}
              onRefresh={() => void handleSyncUpdates()}
              tintColor={accent}
            />
          }
          ListEmptyComponent={
            loading ? (
              <View style={styles.loaderWrap}>
                <ActivityIndicator size="large" color={accent} />
              </View>
            ) : (
              <EmptyState
                icon="sparkles-outline"
                accentColor={accent}
                title={
                  isUnlocked
                    ? 'No private chapter updates'
                    : 'No chapter updates yet'
                }
                subtitle={
                  isUnlocked
                    ? 'Pull to refresh to fetch the latest chapters for titles in your Private Vault.'
                    : 'Add manga to your library and pull down to check for new chapters.'
                }
                actionLabel="Check for Updates"
                onAction={() => void handleSyncUpdates()}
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
    gap: spacing.sm,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  vaultPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  vaultPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.vault,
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
  lockBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
  },
  syncBannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  syncBannerTitle: {
    ...typography.caption1,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  syncBannerSub: {
    ...typography.caption2,
    color: colors.textSecondary,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.warningMuted,
  },
  warningBannerText: {
    ...typography.caption1,
    color: colors.warning,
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
    width: 44,
    height: 62,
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
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
  },
  chapterTitle: {
    ...typography.footnote,
    color: colors.textSecondary,
    flex: 1,
  },
  textRead: {
    color: colors.textTertiary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaText: {
    ...typography.caption2,
    color: colors.textTertiary,
    fontWeight: '500',
  },
  rowRight: {
    paddingLeft: spacing.xs,
  },
  readBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
