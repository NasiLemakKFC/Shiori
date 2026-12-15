import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPanel,
  AnimatedPressable,
  AnimatedSegmentedControl,
  EmptyState,
  type SegmentedOption,
} from '../src/components';
import { formatDownloadBytes } from '../src/features/downloads';
import { getSourceById } from '../src/sources';
import { useDownloadStore, useVaultStore } from '../src/store';
import { colors, layout, radii, spacing, typography } from '../src/theme/tokens';
import type {
  DownloadedChapterRecord,
  DownloadedMangaGroup,
} from '../src/types/download';

type DownloadsTab = 'collection' | 'queue';

function getCoverSource(sourceId: string, coverUrl: string) {
  const trimmed = coverUrl.trim();
  if (!trimmed) return null;
  const headers = getSourceById(sourceId)?.getImageHeaders(trimmed);
  return headers ? { uri: trimmed, headers } : { uri: trimmed };
}

export default function DownloadsScreen() {
  const insets = useSafeAreaInsets();

  const isUnlocked = useVaultStore((s) => s.isUnlocked);

  const recordsByChapterKey = useDownloadStore((s) => s.recordsByChapterKey);
  const isPaused = useDownloadStore((s) => s.isPaused);
  const pauseQueue = useDownloadStore((s) => s.pauseQueue);
  const resumeQueue = useDownloadStore((s) => s.resumeQueue);
  const cancelOrDeleteChapter = useDownloadStore(
    (s) => s.cancelOrDeleteChapter,
  );
  const deleteMangaDownloads = useDownloadStore((s) => s.deleteMangaDownloads);
  const clearDownloads = useDownloadStore((s) => s.clearDownloads);
  const retryChapter = useDownloadStore((s) => s.retryChapter);
  const getDownloadedGroups = useDownloadStore((s) => s.getDownloadedGroups);
  const getActiveQueue = useDownloadStore((s) => s.getActiveQueue);

  const accent = isUnlocked ? colors.vault : colors.accent;
  const accentMuted = isUnlocked ? colors.vaultMuted : colors.accentMuted;

  // Strictly isolated by active Normal/Vault scope
  const groups = useMemo(
    () => getDownloadedGroups(isUnlocked),
    [getDownloadedGroups, isUnlocked, recordsByChapterKey],
  );

  const queue = useMemo(
    () => getActiveQueue(isUnlocked),
    [getActiveQueue, isUnlocked, recordsByChapterKey],
  );

  const [activeTab, setActiveTab] = useState<DownloadsTab>(() =>
    queue.length > 0 && groups.length === 0 ? 'queue' : 'collection',
  );
  const [expandedMangaKeys, setExpandedMangaKeys] = useState<
    Record<string, boolean>
  >({});

  // Clear local expanded state when Vault locks or switches scope
  useEffect(() => {
    setExpandedMangaKeys({});
  }, [isUnlocked]);

  const totalCompletedChapters = useMemo(
    () => groups.reduce((sum, group) => sum + group.chapterCount, 0),
    [groups],
  );

  const totalStorageBytes = useMemo(
    () => groups.reduce((sum, group) => sum + group.totalBytes, 0),
    [groups],
  );

  const hasAnyDownloads = groups.length > 0 || queue.length > 0;

  const activeDownloadingOrQueuedCount = useMemo(
    () =>
      queue.filter(
        (item) => item.status === 'downloading' || item.status === 'queued',
      ).length,
    [queue],
  );

  const segmentOptions = useMemo<readonly SegmentedOption<DownloadsTab>[]>(
    () => [
      {
        value: 'collection',
        label: 'Collection',
        icon: 'albums-outline',
        activeIcon: 'albums',
        badge: totalCompletedChapters > 0 ? totalCompletedChapters : undefined,
      },
      {
        value: 'queue',
        label: 'Queue',
        icon: 'cloud-download-outline',
        activeIcon: 'cloud-download',
        badge: queue.length > 0 ? queue.length : undefined,
      },
    ],
    [queue.length, totalCompletedChapters],
  );

  const handleToggleExpand = useCallback((mangaKey: string) => {
    setExpandedMangaKeys((prev) => ({
      ...prev,
      [mangaKey]: !prev[mangaKey],
    }));
  }, []);

  const handleOpenManga = useCallback((group: DownloadedMangaGroup) => {
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: group.sourceId,
        mangaId: encodeURIComponent(group.sourceMangaId),
        title: group.mangaTitle,
        coverUrl: group.mangaCoverUrl,
      },
    });
  }, []);

  const handleOpenChapterOffline = useCallback(
    (record: DownloadedChapterRecord) => {
      router.push({
        pathname: '/reader/[sourceId]/[mangaId]/[chapterId]',
        params: {
          sourceId: record.sourceId,
          mangaId: encodeURIComponent(record.sourceMangaId),
          chapterId: encodeURIComponent(record.chapterId),
        },
      });
    },
    [],
  );

  const handleConfirmClearAll = useCallback(() => {
    if (!hasAnyDownloads) return;
    Alert.alert(
      isUnlocked ? 'Clear Private Downloads?' : 'Clear All Downloads?',
      isUnlocked
        ? 'Delete all downloaded private chapters and cancel any queued private downloads? Normal downloads will not be affected.'
        : 'Delete all downloaded chapters and cancel any queued downloads on this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await clearDownloads(isUnlocked);
              setExpandedMangaKeys({});
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
            })();
          },
        },
      ],
    );
  }, [clearDownloads, hasAnyDownloads, isUnlocked]);

  const handleConfirmDeleteManga = useCallback(
    (group: DownloadedMangaGroup) => {
      Alert.alert(
        'Delete Series Downloads?',
        `Remove ${group.chapterCount} downloaded chapter${group.chapterCount === 1 ? '' : 's'} (${formatDownloadBytes(group.totalBytes)}) for "${group.mangaTitle}"?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await deleteMangaDownloads(group.sourceId, group.sourceMangaId);
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              })();
            },
          },
        ],
      );
    },
    [deleteMangaDownloads],
  );

  const handleConfirmDeleteChapter = useCallback(
    (record: DownloadedChapterRecord) => {
      Alert.alert(
        'Delete Downloaded Chapter?',
        `Remove "${record.chapterTitle}" (${formatDownloadBytes(record.totalBytes)}) from offline storage?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await cancelOrDeleteChapter(
                  record.sourceId,
                  record.sourceMangaId,
                  record.chapterId,
                );
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Warning,
                );
              })();
            },
          },
        ],
      );
    },
    [cancelOrDeleteChapter],
  );

  const handleCancelQueueItem = useCallback(
    (record: DownloadedChapterRecord) => {
      void (async () => {
        await cancelOrDeleteChapter(
          record.sourceId,
          record.sourceMangaId,
          record.chapterId,
        );
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      })();
    },
    [cancelOrDeleteChapter],
  );

  const handleRetryQueueItem = useCallback(
    (record: DownloadedChapterRecord) => {
      void (async () => {
        await retryChapter(
          record.sourceId,
          record.sourceMangaId,
          record.chapterId,
        );
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      })();
    },
    [retryChapter],
  );

  const handleToggleQueuePaused = useCallback(() => {
    void Haptics.selectionAsync();
    if (isPaused) {
      resumeQueue();
    } else {
      pauseQueue();
    }
  }, [isPaused, pauseQueue, resumeQueue]);

  const renderGroupItem = useCallback(
    ({ item }: { item: DownloadedMangaGroup }) => {
      const source = getSourceById(item.sourceId);
      const coverSource = getCoverSource(item.sourceId, item.mangaCoverUrl);
      const isExpanded = Boolean(expandedMangaKeys[item.mangaKey]);

      return (
        <View
          style={[
            styles.groupCard,
            isUnlocked && { borderColor: colors.vaultBorder },
          ]}
        >
          <AnimatedPressable
            onPress={() => handleOpenManga(item)}
            pressScale={0.985}
            haptic="selection"
            style={styles.groupHeaderRow}
          >
            <View style={styles.groupCover}>
              {coverSource ? (
                <Image
                  source={coverSource}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={150}
                />
              ) : (
                <Ionicons
                  name="book-outline"
                  size={20}
                  color={colors.textMuted}
                />
              )}
            </View>

            <View style={styles.groupInfo}>
              <Text style={styles.groupTitle} numberOfLines={2}>
                {item.mangaTitle}
              </Text>

              <View style={styles.groupMetaRow}>
                <View style={styles.sourceBadge}>
                  <Text style={styles.sourceBadgeText} numberOfLines={1}>
                    {source?.name ?? item.sourceId}
                  </Text>
                </View>
                {item.isPrivate && isUnlocked ? (
                  <Ionicons
                    name="lock-closed"
                    size={12}
                    color={colors.vault}
                  />
                ) : null}
              </View>

              <Text style={styles.groupStats}>
                {item.chapterCount}{' '}
                {item.chapterCount === 1 ? 'chapter' : 'chapters'} ·{' '}
                {formatDownloadBytes(item.totalBytes)}
              </Text>
            </View>

            <AnimatedPressable
              onPress={(e) => {
                e.stopPropagation();
                handleConfirmDeleteManga(item);
              }}
              pressScale={0.9}
              haptic="light"
              hitSlop={layout.hitSlop}
              style={styles.deleteMangaBtn}
              accessibilityRole="button"
              accessibilityLabel={`Delete downloads for ${item.mangaTitle}`}
            >
              <Ionicons
                name="trash-outline"
                size={18}
                color={colors.danger}
              />
            </AnimatedPressable>
          </AnimatedPressable>

          <View style={styles.cardDivider} />

          {/* Expandable downloaded chapters drawer */}
          <AnimatedPressable
            onPress={() => handleToggleExpand(item.mangaKey)}
            pressScale={0.99}
            haptic="selection"
            style={styles.expandToggleBar}
            accessibilityRole="button"
            accessibilityLabel={
              isExpanded
                ? `Collapse downloaded chapters for ${item.mangaTitle}`
                : `Expand downloaded chapters for ${item.mangaTitle}`
            }
          >
            <View style={styles.expandToggleLeft}>
              <Ionicons
                name="checkmark-circle"
                size={15}
                color={colors.success}
              />
              <Text style={styles.expandToggleText}>
                {isExpanded
                  ? 'Hide offline chapters'
                  : `Read offline (${item.chapterCount})`}
              </Text>
            </View>
            <Ionicons
              name={isExpanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.textSecondary}
            />
          </AnimatedPressable>

          {isExpanded ? (
            <View style={styles.chaptersList}>
              {item.chapters.map((chapter, idx) => (
                <React.Fragment key={chapter.id}>
                  {idx > 0 ? <View style={styles.chapterDivider} /> : null}
                  <AnimatedPressable
                    onPress={() => handleOpenChapterOffline(chapter)}
                    pressScale={0.985}
                    haptic="selection"
                    style={styles.chapterRow}
                  >
                    <View style={styles.chapterInfo}>
                      <Text style={styles.chapterTitle} numberOfLines={1}>
                        {chapter.chapterTitle}
                      </Text>
                      <Text style={styles.chapterMeta} numberOfLines={1}>
                        {chapter.pageCount > 0
                          ? `${chapter.pageCount} pages · `
                          : ''}
                        {formatDownloadBytes(chapter.totalBytes)}
                      </Text>
                    </View>

                    <View style={styles.chapterActions}>
                      <View
                        style={[
                          styles.readOfflinePill,
                          { backgroundColor: accentMuted },
                        ]}
                      >
                        <Ionicons name="book-outline" size={12} color={accent} />
                        <Text
                          style={[styles.readOfflineText, { color: accent }]}
                        >
                          Read
                        </Text>
                      </View>

                      <AnimatedPressable
                        onPress={(e) => {
                          e.stopPropagation();
                          handleConfirmDeleteChapter(chapter);
                        }}
                        pressScale={0.88}
                        haptic="light"
                        hitSlop={layout.hitSlop}
                        style={styles.chapterDeleteBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${chapter.chapterTitle}`}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={15}
                          color={colors.textTertiary}
                        />
                      </AnimatedPressable>
                    </View>
                  </AnimatedPressable>
                </React.Fragment>
              ))}
            </View>
          ) : null}
        </View>
      );
    },
    [
      accent,
      accentMuted,
      expandedMangaKeys,
      handleConfirmDeleteChapter,
      handleConfirmDeleteManga,
      handleOpenChapterOffline,
      handleOpenManga,
      handleToggleExpand,
      isUnlocked,
    ],
  );

  const renderQueueItem = useCallback(
    ({ item }: { item: DownloadedChapterRecord }) => {
      const coverSource = getCoverSource(item.sourceId, item.mangaCoverUrl);
      const isDownloading = item.status === 'downloading';
      const isFailed = item.status === 'failed';
      const progressRatio =
        item.pageCount > 0
          ? Math.min(1, Math.max(0, item.downloadedPages / item.pageCount))
          : 0;
      const progressPercent = Math.round(progressRatio * 100);

      const statusLabel = isDownloading
        ? isPaused
          ? 'Paused'
          : 'Downloading'
        : isFailed
          ? 'Failed'
          : 'Queued';

      const statusBg = isDownloading
        ? accentMuted
        : isFailed
          ? colors.dangerMuted
          : colors.card;

      const statusColor = isDownloading
        ? accent
        : isFailed
          ? colors.danger
          : colors.textSecondary;

      const progressCaption = isFailed
        ? item.errorMessage?.trim() || 'Download failed'
        : isDownloading
          ? item.pageCount > 0
            ? `${item.downloadedPages} / ${item.pageCount} pages`
            : 'Fetching pages...'
          : item.pageCount > 0 && item.downloadedPages > 0
            ? `${item.downloadedPages} / ${item.pageCount} pages`
            : 'Waiting in queue';

      return (
        <View
          style={[
            styles.queueCard,
            isUnlocked && { borderColor: colors.vaultBorder },
          ]}
        >
          <View style={styles.queueTopRow}>
            <View style={styles.queueCover}>
              {coverSource ? (
                <Image
                  source={coverSource}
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

            <View style={styles.queueBody}>
              <Text style={styles.queueMangaTitle} numberOfLines={1}>
                {item.mangaTitle}
              </Text>
              <Text style={styles.queueChapterTitle} numberOfLines={1}>
                {item.chapterTitle}
              </Text>

              <View style={styles.queueStatusRow}>
                <View
                  style={[styles.queueStatusBadge, { backgroundColor: statusBg }]}
                >
                  <Text
                    style={[styles.queueStatusText, { color: statusColor }]}
                  >
                    {statusLabel}
                  </Text>
                </View>

                <Text
                  style={[
                    styles.queueProgressText,
                    isFailed && { color: colors.danger },
                  ]}
                  numberOfLines={1}
                >
                  {progressCaption}
                </Text>
              </View>
            </View>

            <View style={styles.queueActions}>
              {isFailed ? (
                <AnimatedPressable
                  onPress={() => handleRetryQueueItem(item)}
                  pressScale={0.9}
                  haptic="light"
                  hitSlop={layout.hitSlop}
                  style={[
                    styles.queueActionBtn,
                    { backgroundColor: accentMuted },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Retry ${item.chapterTitle}`}
                >
                  <Ionicons name="refresh" size={16} color={accent} />
                </AnimatedPressable>
              ) : null}

              <AnimatedPressable
                onPress={() => handleCancelQueueItem(item)}
                pressScale={0.9}
                haptic="light"
                hitSlop={layout.hitSlop}
                style={styles.queueCancelBtn}
                accessibilityRole="button"
                accessibilityLabel={`Cancel ${item.chapterTitle}`}
              >
                <Ionicons name="close" size={17} color={colors.textSecondary} />
              </AnimatedPressable>
            </View>
          </View>

          {/* Live progress bar */}
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${progressPercent}%`,
                  backgroundColor: isFailed
                    ? colors.danger
                    : isPaused
                      ? colors.textMuted
                      : accent,
                },
              ]}
            />
          </View>
        </View>
      );
    },
    [
      accent,
      accentMuted,
      handleCancelQueueItem,
      handleRetryQueueItem,
      isPaused,
      isUnlocked,
    ],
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
          <AnimatedPressable
            onPress={() => router.back()}
            pressScale={0.92}
            haptic="selection"
            hitSlop={layout.hitSlop}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </AnimatedPressable>

          <View style={styles.titleBlock}>
            <View style={styles.titleRow}>
              {isUnlocked ? (
                <Ionicons name="lock-open" size={16} color={colors.vault} />
              ) : null}
              <Text
                style={[
                  styles.headerTitle,
                  isUnlocked && { color: colors.vault },
                ]}
                numberOfLines={1}
              >
                {isUnlocked ? 'Private Downloads' : 'Downloads'}
              </Text>
            </View>

            <View
              style={[
                styles.storagePill,
                { backgroundColor: accentMuted },
              ]}
            >
              <Ionicons name="hardware-chip-outline" size={11} color={accent} />
              <Text style={[styles.storagePillText, { color: accent }]}>
                {formatDownloadBytes(totalStorageBytes)}
              </Text>
            </View>
          </View>
        </View>

        <AnimatedPressable
          onPress={handleConfirmClearAll}
          disabled={!hasAnyDownloads}
          pressScale={0.94}
          haptic="light"
          hitSlop={layout.hitSlop}
          style={[
            styles.clearAllBtn,
            !hasAnyDownloads && styles.clearAllBtnDisabled,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Clear all downloads"
        >
          <Text
            style={[
              styles.clearAllText,
              !hasAnyDownloads && styles.clearAllTextDisabled,
            ]}
          >
            Clear All
          </Text>
        </AnimatedPressable>
      </View>

      {/* Collection / Queue Segmented Control */}
      <View style={styles.segmentedWrap}>
        <AnimatedSegmentedControl<DownloadsTab>
          options={segmentOptions}
          value={activeTab}
          onChange={setActiveTab}
          accentColor={accent}
          size="md"
        />
      </View>

      {/* Tab Body */}
      <AnimatedPanel
        transitionKey={`${activeTab}:${isUnlocked ? 'vault' : 'normal'}`}
        style={styles.panelFlex}
      >
        {activeTab === 'collection' ? (
          <FlatList
            data={groups}
            keyExtractor={(item) => item.mangaKey}
            renderItem={renderGroupItem}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + spacing.xxl },
              groups.length === 0 && styles.emptyListContent,
            ]}
            ListEmptyComponent={
              <EmptyState
                icon="cloud-download-outline"
                accentColor={accent}
                title={
                  isUnlocked
                    ? 'No Private Downloads'
                    : 'No Downloaded Chapters'
                }
                subtitle="Download chapters from any manga's chapter list to read offline."
              />
            }
          />
        ) : (
          <FlatList
            data={queue}
            keyExtractor={(item) => item.id}
            renderItem={renderQueueItem}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + spacing.xxl },
              queue.length === 0 && styles.emptyListContent,
            ]}
            ListHeaderComponent={
              queue.length > 0 ? (
                <View
                  style={[
                    styles.queueControlBar,
                    isUnlocked && { borderColor: colors.vaultBorder },
                  ]}
                >
                  <View style={styles.queueControlInfo}>
                    <View
                      style={[
                        styles.queueLiveDot,
                        {
                          backgroundColor: isPaused
                            ? colors.warning
                            : activeDownloadingOrQueuedCount > 0
                              ? accent
                              : colors.danger,
                        },
                      ]}
                    />
                    <Text style={styles.queueControlText} numberOfLines={1}>
                      {isPaused
                        ? `Queue Paused · ${queue.length} item${queue.length === 1 ? '' : 's'}`
                        : activeDownloadingOrQueuedCount > 0
                          ? `Active · ${activeDownloadingOrQueuedCount} remaining`
                          : `${queue.length} failed download${queue.length === 1 ? '' : 's'}`}
                    </Text>
                  </View>

                  <AnimatedPressable
                    onPress={handleToggleQueuePaused}
                    pressScale={0.95}
                    haptic="selection"
                    style={[
                      styles.queueToggleBtn,
                      {
                        backgroundColor: isPaused ? accent : colors.card,
                        borderColor: isPaused ? accent : colors.border,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isPaused ? 'Resume Queue' : 'Pause Queue'
                    }
                  >
                    <Ionicons
                      name={isPaused ? 'play' : 'pause'}
                      size={14}
                      color={isPaused ? colors.textOnAccent : colors.textPrimary}
                    />
                    <Text
                      style={[
                        styles.queueToggleText,
                        isPaused && styles.queueToggleTextActive,
                      ]}
                    >
                      {isPaused ? 'Resume Queue' : 'Pause Queue'}
                    </Text>
                  </AnimatedPressable>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="checkmark-done-circle-outline"
                accentColor={accent}
                title="Download Queue is Empty"
                subtitle="Download chapters from any manga's chapter list to read offline."
              />
            }
          />
        )}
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
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  headerTitle: {
    ...typography.title3,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  storagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  storagePillText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  clearAllBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.dangerMuted,
    borderWidth: layout.hairline,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  clearAllBtnDisabled: {
    backgroundColor: colors.card,
    borderColor: colors.borderSubtle,
    opacity: 0.45,
  },
  clearAllText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.danger,
  },
  clearAllTextDisabled: {
    color: colors.textTertiary,
  },
  segmentedWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    gap: spacing.md,
  },
  emptyListContent: {
    flexGrow: 1,
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
  },
  groupCover: {
    width: 54,
    height: 81,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupInfo: {
    flex: 1,
    gap: 5,
  },
  groupTitle: {
    ...typography.callout,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  groupMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  sourceBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.xs + 2,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignSelf: 'flex-start',
  },
  sourceBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  groupStats: {
    ...typography.caption1,
    color: colors.textTertiary,
    fontVariant: ['tabular-nums'],
  },
  deleteMangaBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.dangerMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
  },
  expandToggleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.surfaceElevated,
  },
  expandToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  expandToggleText: {
    ...typography.caption1,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chaptersList: {
    backgroundColor: colors.canvas,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
  },
  chapterDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.md,
  },
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 3,
  },
  chapterInfo: {
    flex: 1,
    gap: 2,
  },
  chapterTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  chapterMeta: {
    ...typography.caption2,
    color: colors.textTertiary,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  chapterActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  readOfflinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
  },
  readOfflineText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  chapterDeleteBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueControlBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  queueControlInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  queueLiveDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  queueControlText: {
    ...typography.footnote,
    fontWeight: '600',
    color: colors.textSecondary,
    flex: 1,
  },
  queueToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
  },
  queueToggleText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  queueToggleTextActive: {
    color: colors.textOnAccent,
  },
  queueCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm + 2,
  },
  queueTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  queueCover: {
    width: 44,
    height: 66,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueBody: {
    flex: 1,
    gap: 3,
  },
  queueMangaTitle: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  queueChapterTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  queueStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: 2,
  },
  queueStatusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  queueStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  queueProgressText: {
    ...typography.caption2,
    color: colors.textTertiary,
    fontWeight: '500',
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
  queueActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  queueActionBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueCancelBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.pill,
  },
});
