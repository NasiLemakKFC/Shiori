import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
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
import { EmptyState } from '../../src/components';
import { extractSourceMangaId } from '../../src/db';
import { getSourceById } from '../../src/sources';
import { useHistoryStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { HistoryEntry } from '../../src/types/manga';

interface HistorySection {
  title: string;
  data: HistoryEntry[];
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
  const lockVault = useVaultStore((s) => s.lock);

  const normalHistory = useHistoryStore((s) => s.normalHistory);
  const privateHistory = useHistoryStore((s) => s.privateHistory);
  const loading = useHistoryStore((s) => s.loading);
  const loadHistory = useHistoryStore((s) => s.loadHistory);
  const removeEntry = useHistoryStore((s) => s.removeEntry);
  const clearAll = useHistoryStore((s) => s.clearAll);

  // While unlocked, default to Private History, with optional peek toggle to Normal
  const [peekNormalWhileUnlocked, setPeekNormalWhileUnlocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!isUnlocked) {
      setPeekNormalWhileUnlocked(false);
    }
  }, [isUnlocked]);

  const viewingPrivate = isUnlocked && !peekNormalWhileUnlocked;
  const entries = viewingPrivate ? privateHistory : normalHistory;
  const accent = viewingPrivate ? colors.vault : colors.accent;
  const accentMuted = viewingPrivate ? colors.vaultMuted : colors.accentMuted;

  useFocusEffect(
    useCallback(() => {
      void loadHistory(viewingPrivate);
    }, [viewingPrivate, loadHistory]),
  );

  useEffect(() => {
    void loadHistory(viewingPrivate);
  }, [viewingPrivate, loadHistory]);

  const sections = useMemo<HistorySection[]>(() => {
    const grouped = new Map<string, HistoryEntry[]>();
    for (const entry of entries) {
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
  }, [entries]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadHistory(viewingPrivate);
    } finally {
      setRefreshing(false);
    }
  }, [viewingPrivate, loadHistory]);

  const handleResume = useCallback((entry: HistoryEntry) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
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
    void Haptics.selectionAsync();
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
        <Pressable
          onPress={() => handleOpenManga(item)}
          style={({ pressed }) => [
            styles.row,
            viewingPrivate && { borderColor: colors.vaultBorder },
            pressed && styles.rowPressed,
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
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                handleResume(item);
              }}
              style={({ pressed }) => [
                styles.resumeBtn,
                { backgroundColor: accentMuted },
                pressed && styles.pressed,
              ]}
              accessibilityLabel={`Resume ${item.mangaTitle}`}
            >
              <Ionicons name="play" size={12} color={accent} />
              <Text style={[styles.resumeText, { color: accent }]}>Resume</Text>
            </Pressable>

            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                handleDeleteEntry(item);
              }}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.deleteIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel={`Delete ${item.mangaTitle} history`}
            >
              <Ionicons
                name="trash-outline"
                size={16}
                color={colors.textTertiary}
              />
            </Pressable>
          </View>
        </Pressable>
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
          {entries.length > 0 ? (
            <Pressable
              onPress={handleClearAll}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Clear all history"
            >
              <Ionicons
                name="trash-outline"
                size={18}
                color={colors.textSecondary}
              />
            </Pressable>
          ) : null}

          {isUnlocked ? (
            <Pressable
              onPress={() => {
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success,
                );
                lockVault();
              }}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.lockBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Lock Private Vault"
            >
              <Ionicons name="lock-closed" size={15} color="#FFFFFF" />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Private Vault Banner + Optional Scope Toggle when Unlocked */}
      {isUnlocked ? (
        <View style={styles.vaultBanner}>
          <View style={styles.vaultBannerInfo}>
            <Ionicons
              name={viewingPrivate ? 'shield-checkmark' : 'eye-outline'}
              size={16}
              color={colors.vault}
            />
            <Text style={styles.vaultBannerText} numberOfLines={1}>
              {viewingPrivate
                ? 'Isolated Private Vault History'
                : 'Peeking at Normal History'}
            </Text>
          </View>

          <View style={styles.scopeSwitch}>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setPeekNormalWhileUnlocked(false);
              }}
              style={[
                styles.scopeChip,
                !peekNormalWhileUnlocked && styles.scopeChipActiveVault,
              ]}
            >
              <Text
                style={[
                  styles.scopeChipText,
                  !peekNormalWhileUnlocked && styles.scopeChipTextActive,
                ]}
              >
                Private
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setPeekNormalWhileUnlocked(true);
              }}
              style={[
                styles.scopeChip,
                peekNormalWhileUnlocked && styles.scopeChipActiveNormal,
              ]}
            >
              <Text
                style={[
                  styles.scopeChipText,
                  peekNormalWhileUnlocked && styles.scopeChipTextActive,
                ]}
              >
                Normal
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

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
              icon={viewingPrivate ? 'lock-closed-outline' : 'time-outline'}
              accentColor={accent}
              title={
                viewingPrivate
                  ? 'No private reading history'
                  : 'No reading history yet'
              }
              subtitle={
                viewingPrivate
                  ? 'Chapters you read from Private Vault titles are recorded strictly here and stay hidden when locked.'
                  : 'Chapters you read will appear here so you can resume right where you left off.'
              }
              actionLabel={viewingPrivate ? undefined : 'Browse Manga'}
              onAction={
                viewingPrivate
                  ? undefined
                  : () => router.navigate('/(tabs)/browse')
              }
            />
          )
        }
      />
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
  lockBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
  vaultBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  vaultBannerInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flex: 1,
  },
  vaultBannerText: {
    ...typography.caption1,
    color: colors.textPrimary,
    fontWeight: '600',
    flex: 1,
  },
  scopeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    padding: 2,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  scopeChip: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  scopeChipActiveVault: {
    backgroundColor: colors.vault,
  },
  scopeChipActiveNormal: {
    backgroundColor: colors.accent,
  },
  scopeChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textTertiary,
  },
  scopeChipTextActive: {
    color: '#FFFFFF',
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
  rowPressed: {
    backgroundColor: colors.cardPressed,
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
