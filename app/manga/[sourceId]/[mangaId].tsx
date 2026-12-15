import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  type ListRenderItemInfo,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getChapters as getStoredChapters,
  getManga as getStoredManga,
  markChapterRead,
  saveCookies,
  upsertChapters,
  upsertManga,
  type UpsertMangaInput,
} from '../../../src/db';
import { CloudflareWebViewModal } from '../../../src/features/cloudflare';
import { CloudflareRequiredError, getSourceById } from '../../../src/sources';
import { useLibraryStore, useVaultStore } from '../../../src/store';
import { colors, layout, radii, spacing } from '../../../src/theme/tokens';
import type {
  Chapter,
  LibraryManga,
  MangaDetails,
  MangaStatus,
} from '../../../src/types/manga';

function readEncodedParam(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function readPlainParam(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return val ?? '';
}

function formatStatusLabel(status: MangaStatus): string {
  switch (status) {
    case 'ongoing':
      return 'Ongoing';
    case 'completed':
      return 'Completed';
    case 'hiatus':
      return 'Hiatus';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Unknown';
  }
}

function getStatusColor(status: MangaStatus): string {
  switch (status) {
    case 'ongoing':
      return colors.accent;
    case 'completed':
      return colors.success;
    case 'hiatus':
      return colors.warning;
    case 'cancelled':
      return colors.danger;
    default:
      return colors.textTertiary;
  }
}

function formatChapterDate(chapter: Chapter): string {
  if (chapter.dateText?.trim()) {
    // Format ISO timestamps nicely while preserving relative text like "2 days ago"
    if (/^\d{4}-\d{2}-\d{2}T/.test(chapter.dateText)) {
      const date = new Date(chapter.dateText);
      if (!Number.isNaN(date.getTime())) {
        return date.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
      }
    }
    return chapter.dateText.trim();
  }
  if (typeof chapter.uploadedAt === 'number' && chapter.uploadedAt > 0) {
    return new Date(chapter.uploadedAt).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return '';
}

function mergeChapters(
  liveChapters: Chapter[],
  storedChapters: Chapter[]
): Chapter[] {
  const storedById = new Map<string, Chapter>();
  for (const ch of storedChapters) {
    storedById.set(ch.id, ch);
  }

  if (liveChapters.length === 0) {
    return storedChapters;
  }

  return liveChapters.map((live) => {
    const stored = storedById.get(live.id);
    if (!stored) {
      return live;
    }
    return {
      ...live,
      isRead: stored.isRead,
      isBookmarked: stored.isBookmarked,
      lastPageRead: stored.lastPageRead,
      totalPages:
        stored.totalPages && stored.totalPages > 0
          ? stored.totalPages
          : live.totalPages,
    };
  });
}

interface ChapterRowProps {
  chapter: Chapter;
  onPress: (chapter: Chapter) => void;
  onLongPress: (chapter: Chapter) => void;
}

const ChapterRow = React.memo<ChapterRowProps>(
  ({ chapter, onPress, onLongPress }) => {
    const isRead = Boolean(chapter.isRead);
    const isLocked = Boolean(chapter.isLocked);
    const lastPage = chapter.lastPageRead ?? 0;
    const totalPages = chapter.totalPages ?? 0;
    const showProgress = !isRead && !isLocked && lastPage > 0;
    const dateLabel = formatChapterDate(chapter);

    return (
      <Pressable
        onPress={() => onPress(chapter)}
        onLongPress={() => onLongPress(chapter)}
        delayLongPress={320}
        style={({ pressed }) => [
          styles.chapterRow,
          pressed && styles.chapterRowPressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={chapter.title}
      >
        <View style={styles.chapterMain}>
          <View style={styles.chapterTitleLine}>
            {isLocked ? (
              <Ionicons
                name="lock-closed"
                size={14}
                color={colors.warning}
                style={styles.chapterInlineIcon}
              />
            ) : isRead ? (
              <Ionicons
                name="checkmark-circle"
                size={15}
                color={colors.textMuted}
                style={styles.chapterInlineIcon}
              />
            ) : null}

            <Text
              style={[
                styles.chapterTitle,
                (isRead || isLocked) && styles.chapterTitleDimmed,
              ]}
              numberOfLines={1}
            >
              {chapter.title || `Chapter ${chapter.chapterNumber}`}
            </Text>
          </View>

          <View style={styles.chapterMetaLine}>
            {dateLabel ? (
              <Text style={styles.chapterMetaText} numberOfLines={1}>
                {dateLabel}
              </Text>
            ) : null}
            {chapter.scanlator ? (
              <Text style={styles.chapterMetaText} numberOfLines={1}>
                {dateLabel ? ` · ${chapter.scanlator}` : chapter.scanlator}
              </Text>
            ) : null}
            {isLocked ? (
              <View style={styles.lockedPill}>
                <Text style={styles.lockedPillText}>Locked</Text>
              </View>
            ) : showProgress ? (
              <View style={styles.progressPill}>
                <Text style={styles.progressPillText}>
                  Page {lastPage + 1}
                  {totalPages > 0 ? ` / ${totalPages}` : ''}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <Ionicons
          name={isLocked ? 'lock-closed-outline' : 'chevron-forward'}
          size={16}
          color={isLocked ? colors.warning : colors.textMuted}
        />
      </Pressable>
    );
  }
);

ChapterRow.displayName = 'ChapterRow';

export default function MangaDetailScreen() {
  const params = useLocalSearchParams<{
    sourceId?: string | string[];
    mangaId?: string | string[];
    title?: string | string[];
    coverUrl?: string | string[];
    url?: string | string[];
  }>();

  const sourceId = readPlainParam(params.sourceId);
  const mangaId = readEncodedParam(params.mangaId);
  const initialTitle = readPlainParam(params.title);
  const initialCoverUrl = readPlainParam(params.coverUrl);
  const initialUrl = readPlainParam(params.url);

  const source = useMemo(() => getSourceById(sourceId), [sourceId]);
  const insets = useSafeAreaInsets();
  const isVaultUnlocked = useVaultStore((s) => s.isUnlocked);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);

  const imageHeaders = useMemo(
    () => (source ? source.getImageHeaders() : {}),
    [source]
  );

  const [storedManga, setStoredManga] = useState<LibraryManga | null>(null);
  const [liveDetails, setLiveDetails] = useState<MangaDetails | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [descExpanded, setDescExpanded] = useState(false);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const [cfModalVisible, setCfModalVisible] = useState(false);
  const [cfChallengeUrl, setCfChallengeUrl] = useState('');
  const pendingRetryRef = useRef<(() => void) | null>(null);
  const liveChaptersRef = useRef<Chapter[]>([]);

  const loadLocalSnapshot = useCallback(async () => {
    if (!sourceId || !mangaId) return;
    const [dbManga, dbChapters] = await Promise.all([
      getStoredManga(sourceId, mangaId),
      getStoredChapters(sourceId, mangaId),
    ]);
    if (dbManga) {
      setStoredManga(dbManga);
    }
    if (dbChapters.length > 0 || liveChaptersRef.current.length > 0) {
      setChapters(mergeChapters(liveChaptersRef.current, dbChapters));
    }
  }, [sourceId, mangaId]);

  const fetchLive = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!source || !mangaId) {
        setLoading(false);
        return;
      }

      if (mode === 'initial') {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setErrorMessage(null);

      try {
        const [details, fetchedChapters] = await Promise.all([
          source.getMangaDetails(mangaId),
          source.getChapters(mangaId),
        ]);

        liveChaptersRef.current = fetchedChapters;
        setLiveDetails(details);

        // Persist metadata & chapters while preserving inLibrary, isPrivate, readingMode, and read flags
        const savedManga = await upsertManga({
          id: mangaId,
          sourceId: source.id,
          sourceMangaId: mangaId,
          url: details.url || initialUrl,
          title: details.title || initialTitle || mangaId,
          coverUrl: details.coverUrl || initialCoverUrl,
          author: details.author,
          artist: details.artist,
          description: details.description,
          genres: details.genres,
          status: details.status,
        });

        await upsertChapters(source.id, mangaId, fetchedChapters);
        const mergedStoredChapters = await getStoredChapters(source.id, mangaId);
        const refreshedManga =
          (await getStoredManga(source.id, mangaId)) ?? savedManga;

        setStoredManga(refreshedManga);
        setChapters(mergeChapters(fetchedChapters, mergedStoredChapters));
        setErrorMessage(null);
      } catch (err) {
        if (err instanceof CloudflareRequiredError) {
          setCfChallengeUrl(err.challengeUrl || initialUrl || source.baseUrl);
          setCfModalVisible(true);
          pendingRetryRef.current = () => {
            void fetchLive(mode);
          };
          setErrorMessage(
            `Cloudflare verification required for ${source.name}.`
          );
        } else {
          const message =
            err instanceof Error
              ? err.message
              : `Failed to load details from ${source.name}.`;
          setErrorMessage(message);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [source, mangaId, initialTitle, initialCoverUrl, initialUrl]
  );

  // Initial local hydrate + live fetch
  useEffect(() => {
    void loadLocalSnapshot();
    void fetchLive('initial');
  }, [loadLocalSnapshot, fetchLive]);

  // Refresh stored read progress whenever returning from the Reader screen
  useFocusEffect(
    useCallback(() => {
      void loadLocalSnapshot();
    }, [loadLocalSnapshot])
  );

  // Resolved display metadata (live -> stored -> route params)
  const displayTitle =
    liveDetails?.title || storedManga?.title || initialTitle || 'Loading...';
  const displayCover =
    liveDetails?.coverUrl || storedManga?.coverUrl || initialCoverUrl || '';
  const displayUrl =
    liveDetails?.url || storedManga?.url || initialUrl || source?.baseUrl || '';
  const displayAuthor = liveDetails?.author || storedManga?.author;
  const displayArtist = liveDetails?.artist || storedManga?.artist;
  const displayDescription =
    liveDetails?.description || storedManga?.description || '';
  const displayGenres =
    liveDetails?.genres?.length
      ? liveDetails.genres
      : storedManga?.genres ?? [];
  const displayStatus: MangaStatus =
    liveDetails?.status ?? storedManga?.status ?? 'unknown';

  const inLibrary = storedManga?.inLibrary ?? false;
  const isPrivate = storedManga?.isPrivate ?? false;

  const buildUpsertPayload = useCallback((): UpsertMangaInput => {
    return {
      id: mangaId,
      sourceId,
      sourceMangaId: mangaId,
      url: displayUrl,
      title: displayTitle,
      coverUrl: displayCover,
      author: displayAuthor,
      artist: displayArtist,
      description: displayDescription,
      genres: displayGenres,
      status: displayStatus,
    };
  }, [
    mangaId,
    sourceId,
    displayUrl,
    displayTitle,
    displayCover,
    displayAuthor,
    displayArtist,
    displayDescription,
    displayGenres,
    displayStatus,
  ]);

  const handleToggleLibrary = useCallback(async () => {
    if (actionBusy || !sourceId || !mangaId) return;
    setActionBusy(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const updated = await useLibraryStore
        .getState()
        .toggleFavorite(buildUpsertPayload(), isVaultUnlocked);
      if (updated) {
        setStoredManga(updated);
      }
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, sourceId, mangaId, buildUpsertPayload, isVaultUnlocked]);

  const handleTogglePrivate = useCallback(async () => {
    if (actionBusy || !sourceId || !mangaId) return;
    setActionBusy(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      // Ensure manga exists in SQLite first
      if (!storedManga) {
        await upsertManga({
          ...buildUpsertPayload(),
          inLibrary: true,
          isPrivate: false,
        });
      }
      const nextPrivate = !isPrivate;
      // Moving into vault ensures it is also saved in library so it's findable inside Private Vault
      if (nextPrivate && !inLibrary) {
        await upsertManga({
          ...buildUpsertPayload(),
          inLibrary: true,
        });
      }
      const updated = await useLibraryStore
        .getState()
        .moveToVault(sourceId, mangaId, nextPrivate);
      if (updated) {
        setStoredManga(updated);
      }
      if (nextPrivate && !isVaultUnlocked) {
        Alert.alert(
          'Moved to Private Vault',
          'This series and its reading history are now hidden inside your locked Private Vault.',
          [{ text: 'OK', onPress: () => router.back() }]
        );
      }
    } finally {
      setActionBusy(false);
    }
  }, [
    actionBusy,
    sourceId,
    mangaId,
    storedManga,
    buildUpsertPayload,
    isPrivate,
    inLibrary,
    isVaultUnlocked,
  ]);

  const handleOpenWebView = useCallback(() => {
    if (!source) return;
    void Haptics.selectionAsync();
    setCfChallengeUrl(displayUrl || source.baseUrl);
    pendingRetryRef.current = () => {
      void fetchLive('refresh');
    };
    setCfModalVisible(true);
  }, [source, displayUrl, fetchLive]);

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

  // Sort & filter chapters
  const visibleChapters = useMemo(() => {
    const filtered = unreadOnly
      ? chapters.filter((ch) => !ch.isRead)
      : chapters;
    return [...filtered].sort((a, b) =>
      sortOrder === 'desc'
        ? b.chapterNumber - a.chapterNumber
        : a.chapterNumber - b.chapterNumber
    );
  }, [chapters, unreadOnly, sortOrder]);

  // Compute primary Start / Continue CTA target
  const primaryChapterTarget = useMemo(() => {
    const playable = chapters.filter((ch) => !ch.isLocked);
    if (playable.length === 0) return null;

    const asc = [...playable].sort((a, b) => a.chapterNumber - b.chapterNumber);

    // 1. Resume last-read unfinished chapter if available
    if (storedManga?.lastReadChapterId) {
      const lastRead = asc.find(
        (ch) =>
          ch.id === storedManga.lastReadChapterId &&
          !ch.isRead &&
          (ch.lastPageRead ?? 0) > 0
      );
      if (lastRead) {
        return {
          chapter: lastRead,
          label: `Continue Ch. ${lastRead.chapterNumber}`,
          initialPage: lastRead.lastPageRead ?? 0,
        };
      }
    }

    // 2. Otherwise first unread chapter in ascending order
    const firstUnread = asc.find((ch) => !ch.isRead);
    if (firstUnread) {
      const hasAnyRead = asc.some(
        (ch) => ch.isRead || (ch.lastPageRead ?? 0) > 0
      );
      return {
        chapter: firstUnread,
        label: hasAnyRead
          ? `Continue Ch. ${firstUnread.chapterNumber}`
          : `Start Reading Ch. ${firstUnread.chapterNumber}`,
        initialPage: firstUnread.lastPageRead ?? 0,
      };
    }

    // 3. All read -> offer first chapter
    const first = asc[0];
    return first
      ? {
          chapter: first,
          label: `Read Again Ch. ${first.chapterNumber}`,
          initialPage: 0,
        }
      : null;
  }, [chapters, storedManga?.lastReadChapterId]);

  const openChapterInReader = useCallback(
    (chapter: Chapter, initialPageOverride?: number) => {
      if (chapter.isLocked) {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Warning
        );
        Alert.alert(
          'Locked Chapter',
          'This chapter is currently paywalled / early access on the source site.'
        );
        return;
      }

      void Haptics.selectionAsync();
      const startPage =
        typeof initialPageOverride === 'number'
          ? initialPageOverride
          : chapter.isRead
          ? 0
          : chapter.lastPageRead ?? 0;

      router.push({
        pathname: '/reader/[sourceId]/[mangaId]/[chapterId]',
        params: {
          sourceId,
          mangaId: encodeURIComponent(mangaId),
          chapterId: encodeURIComponent(chapter.id),
          initialPage: String(Math.max(0, startPage)),
        },
      });
    },
    [sourceId, mangaId]
  );

  const handleToggleChapterRead = useCallback(
    async (chapter: Chapter) => {
      if (chapter.isLocked) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const nextRead = !chapter.isRead;
      setChapters((prev) =>
        prev.map((ch) =>
          ch.id === chapter.id ? { ...ch, isRead: nextRead } : ch
        )
      );
      await markChapterRead(sourceId, mangaId, chapter.id, nextRead);
    },
    [sourceId, mangaId]
  );

  const keyExtractor = useCallback((item: Chapter) => item.id, []);

  const renderChapter = useCallback(
    ({ item }: ListRenderItemInfo<Chapter>) => (
      <ChapterRow
        chapter={item}
        onPress={(ch) => openChapterInReader(ch)}
        onLongPress={(ch) => void handleToggleChapterRead(ch)}
      />
    ),
    [openChapterInReader, handleToggleChapterRead]
  );

  // Privacy guard: never render private series content while Private Vault is locked
  if (isPrivate && !isVaultUnlocked) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <View style={[styles.lockedHeader, { paddingTop: insets.top + spacing.xs }]}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={layout.hitSlop}
            style={styles.backPill}
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </Pressable>
        </View>
        <View style={styles.centerState}>
          <View style={styles.vaultLockCircle}>
            <Ionicons name="lock-closed" size={32} color={colors.vault} />
          </View>
          <Text style={styles.lockedTitle}>Private Vault Item</Text>
          <Text style={styles.lockedSubtitle}>
            Unlock your Private Vault to view this series and its chapters.
          </Text>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              useVaultStore
                .getState()
                .openAuthModal(isPinConfigured ? 'unlock' : 'setup');
            }}
            style={({ pressed }) => [
              styles.vaultUnlockButton,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="eye-outline" size={18} color={colors.textPrimary} />
            <Text style={styles.vaultUnlockText}>Unlock Private Vault</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const renderHeader = () => (
    <View>
      {/* Hero Banner with Blurred Cover Backdrop */}
      <View style={styles.heroContainer}>
        {displayCover ? (
          <Image
            source={{ uri: displayCover, headers: imageHeaders }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : null}
        <BlurView intensity={55} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.heroScrim} />

        {/* Top Nav inside Hero */}
        <View
          style={[styles.heroNav, { paddingTop: insets.top + spacing.xs }]}
        >
          <Pressable
            onPress={() => router.back()}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.navCircleButton,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </Pressable>

          <Pressable
            onPress={handleOpenWebView}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.navCircleButton,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Open in WebView"
          >
            <Ionicons
              name="globe-outline"
              size={20}
              color={colors.textPrimary}
            />
          </Pressable>
        </View>

        {/* Poster + Meta */}
        <View style={styles.heroBody}>
          <View style={styles.posterWrap}>
            {displayCover ? (
              <Image
                source={{ uri: displayCover, headers: imageHeaders }}
                style={styles.posterImage}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={160}
              />
            ) : (
              <View style={styles.posterFallback}>
                <Ionicons
                  name="book-outline"
                  size={28}
                  color={colors.textTertiary}
                />
              </View>
            )}
          </View>

          <View style={styles.metaColumn}>
            <Text style={styles.mangaTitle} numberOfLines={3}>
              {displayTitle}
            </Text>

            {displayAuthor ? (
              <Text style={styles.authorText} numberOfLines={1}>
                {displayAuthor}
                {displayArtist && displayArtist !== displayAuthor
                  ? ` · ${displayArtist}`
                  : ''}
              </Text>
            ) : null}

            <View style={styles.badgesRow}>
              <View style={styles.statusBadge}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: getStatusColor(displayStatus) },
                  ]}
                />
                <Text style={styles.statusBadgeText}>
                  {formatStatusLabel(displayStatus)}
                </Text>
              </View>

              {source ? (
                <View style={styles.sourceBadge}>
                  <Text style={styles.sourceBadgeText}>{source.name}</Text>
                </View>
              ) : null}

              {isPrivate ? (
                <View style={styles.privateBadge}>
                  <Ionicons
                    name="lock-closed"
                    size={11}
                    color={colors.vault}
                  />
                  <Text style={styles.privateBadgeText}>Vault</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      </View>

      {/* Action Buttons Row */}
      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => void handleToggleLibrary()}
          disabled={actionBusy}
          style={({ pressed }) => [
            styles.actionTile,
            inLibrary && styles.actionTileActive,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={inLibrary ? 'In Library' : 'Add to Library'}
        >
          <Ionicons
            name={inLibrary ? 'heart' : 'heart-outline'}
            size={20}
            color={inLibrary ? colors.accent : colors.textSecondary}
          />
          <Text
            style={[
              styles.actionLabel,
              inLibrary && styles.actionLabelActive,
            ]}
          >
            {inLibrary ? 'In Library' : 'Add to Library'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => void handleTogglePrivate()}
          disabled={actionBusy}
          style={({ pressed }) => [
            styles.actionTile,
            isPrivate && styles.actionTileVault,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            isPrivate ? 'Remove from Private Vault' : 'Move to Private Vault'
          }
        >
          <Ionicons
            name={isPrivate ? 'eye' : 'eye-off-outline'}
            size={20}
            color={isPrivate ? colors.vault : colors.textSecondary}
          />
          <Text
            style={[
              styles.actionLabel,
              isPrivate && styles.actionLabelVault,
            ]}
          >
            {isPrivate ? 'In Vault' : 'Private Vault'}
          </Text>
        </Pressable>

        <Pressable
          onPress={handleOpenWebView}
          style={({ pressed }) => [
            styles.actionTile,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Open site WebView"
        >
          <Ionicons
            name="globe-outline"
            size={20}
            color={colors.textSecondary}
          />
          <Text style={styles.actionLabel}>WebView</Text>
        </Pressable>
      </View>

      {/* Primary Start / Continue Reading CTA */}
      {primaryChapterTarget ? (
        <View style={styles.ctaWrap}>
          <Pressable
            onPress={() =>
              openChapterInReader(
                primaryChapterTarget.chapter,
                primaryChapterTarget.initialPage
              )
            }
            style={({ pressed }) => [
              styles.primaryCta,
              isPrivate && styles.primaryCtaVault,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={primaryChapterTarget.label}
          >
            <Ionicons name="play" size={16} color={colors.textPrimary} />
            <Text style={styles.primaryCtaText}>
              {primaryChapterTarget.label}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Expandable Description */}
      {displayDescription.length > 0 ? (
        <Pressable
          onPress={() => setDescExpanded((v) => !v)}
          style={styles.descriptionSection}
        >
          <Text
            style={styles.descriptionText}
            numberOfLines={descExpanded ? undefined : 3}
          >
            {displayDescription}
          </Text>
          <Text style={styles.expandHint}>
            {descExpanded ? 'Show less' : 'More'}
          </Text>
        </Pressable>
      ) : null}

      {/* Scrollable Genre Chips */}
      {displayGenres.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.genresRow}
        >
          {displayGenres.map((genre) => (
            <View key={genre} style={styles.genreChip}>
              <Text style={styles.genreChipText}>{genre}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {/* Inline Error Banner (if live refresh failed while showing cached chapters) */}
      {errorMessage ? (
        <View style={styles.errorBanner}>
          <Ionicons
            name="warning-outline"
            size={16}
            color={colors.warning}
          />
          <Text style={styles.errorBannerText} numberOfLines={2}>
            {errorMessage}
          </Text>
          <Pressable onPress={() => void fetchLive('refresh')}>
            <Text style={styles.errorRetryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Chapter List Toolbar */}
      <View style={styles.chaptersToolbar}>
        <Text style={styles.chaptersCount}>
          {chapters.length} {chapters.length === 1 ? 'Chapter' : 'Chapters'}
        </Text>

        <View style={styles.toolbarActions}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setUnreadOnly((v) => !v);
            }}
            style={[
              styles.toolbarPill,
              unreadOnly && styles.toolbarPillActive,
            ]}
          >
            <Ionicons
              name="filter-outline"
              size={13}
              color={unreadOnly ? colors.accent : colors.textSecondary}
            />
            <Text
              style={[
                styles.toolbarPillText,
                unreadOnly && styles.toolbarPillTextActive,
              ]}
            >
              Unread
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
            }}
            style={styles.toolbarPill}
          >
            <Ionicons
              name={sortOrder === 'desc' ? 'arrow-down' : 'arrow-up'}
              size={13}
              color={colors.textSecondary}
            />
            <Text style={styles.toolbarPillText}>
              {sortOrder === 'desc' ? 'Newest' : 'Oldest'}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <FlatList
        data={visibleChapters}
        renderItem={renderChapter}
        keyExtractor={keyExtractor}
        ListHeaderComponent={renderHeader}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.xxl,
        }}
        ItemSeparatorComponent={() => <View style={styles.chapterDivider} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.chaptersLoading}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.chaptersLoadingText}>
                Loading chapters...
              </Text>
            </View>
          ) : (
            <View style={styles.chaptersEmpty}>
              <Text style={styles.chaptersEmptyText}>
                {unreadOnly
                  ? 'All chapters read'
                  : 'No chapters available yet.'}
              </Text>
            </View>
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void fetchLive('refresh')}
            tintColor={colors.accent}
          />
        }
      />

      {source ? (
        <CloudflareWebViewModal
          visible={cfModalVisible}
          sourceId={source.id}
          sourceName={source.name}
          url={cfChallengeUrl || displayUrl || source.baseUrl}
          onCookiesCaptured={(cookies, ua) => {
            void handleCookiesCaptured(cookies, ua);
          }}
          onClose={() => {
            setCfModalVisible(false);
            pendingRetryRef.current = null;
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  heroContainer: {
    overflow: 'hidden',
    backgroundColor: colors.surface,
    paddingBottom: spacing.xl,
  },
  heroScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  heroNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  navCircleButton: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  heroBody: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    gap: spacing.md + 2,
    alignItems: 'flex-end',
  },
  posterWrap: {
    width: 112,
    height: Math.round(112 / layout.coverAspectRatio),
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  posterImage: {
    width: '100%',
    height: '100%',
  },
  posterFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaColumn: {
    flex: 1,
    paddingBottom: 2,
    gap: spacing.xs + 2,
  },
  mangaTitle: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.textPrimary,
  },
  authorText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(22, 22, 26, 0.85)',
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  sourceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
  },
  sourceBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.accent,
  },
  privateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  privateBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.vault,
  },
  actionsRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  actionTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 11,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  actionTileActive: {
    backgroundColor: colors.accentMuted,
    borderColor: 'rgba(91, 141, 239, 0.45)',
  },
  actionTileVault: {
    backgroundColor: colors.vaultMuted,
    borderColor: colors.vaultBorder,
  },
  actionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  actionLabelActive: {
    color: colors.accent,
  },
  actionLabelVault: {
    color: colors.vault,
  },
  ctaWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  primaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingVertical: 13,
    borderRadius: radii.md,
  },
  primaryCtaVault: {
    backgroundColor: colors.vault,
  },
  primaryCtaText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  descriptionSection: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  descriptionText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  expandHint: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
    marginTop: 4,
  },
  genresRow: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.xs + 2,
  },
  genreChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  genreChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.warningMuted,
    borderWidth: layout.hairline,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12,
    color: colors.textPrimary,
  },
  errorRetryLink: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.warning,
  },
  chaptersToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm + 2,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
  },
  chaptersCount: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  toolbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  toolbarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  toolbarPillActive: {
    backgroundColor: colors.accentMuted,
    borderColor: 'rgba(91, 141, 239, 0.45)',
  },
  toolbarPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  toolbarPillTextActive: {
    color: colors.accent,
  },
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 13,
    gap: spacing.md,
  },
  chapterRowPressed: {
    backgroundColor: colors.surface,
  },
  chapterMain: {
    flex: 1,
    gap: 4,
  },
  chapterTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chapterInlineIcon: {
    marginRight: 6,
  },
  chapterTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  chapterTitleDimmed: {
    color: colors.textTertiary,
    fontWeight: '500',
  },
  chapterMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  chapterMetaText: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  progressPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.xs + 2,
    backgroundColor: colors.accentMuted,
  },
  progressPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  lockedPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.xs + 2,
    backgroundColor: colors.warningMuted,
  },
  lockedPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.warning,
  },
  chapterDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.lg,
  },
  chaptersLoading: {
    paddingVertical: spacing.xxxl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  chaptersLoadingText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  chaptersEmpty: {
    paddingVertical: spacing.xxxl,
    alignItems: 'center',
  },
  chaptersEmptyText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
  lockedHeader: {
    paddingHorizontal: spacing.md,
  },
  backPill: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.sm,
  },
  vaultLockCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  lockedTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  lockedSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 280,
  },
  vaultUnlockButton: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.vault,
    paddingHorizontal: spacing.xl,
    paddingVertical: 12,
    borderRadius: radii.pill,
  },
  vaultUnlockText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
