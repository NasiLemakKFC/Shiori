import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  type ListRenderItemInfo,
  Modal,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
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
  GestureDetector,
  GestureHandlerRootView,
  useExclusiveGestures,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  AddToLibraryModal,
  AnimatedPressable,
  AnimatedSegmentedControl,
  AnimatedSheet,
  LAYOUT_SPRING,
  MangaNotesModal,
  MangaOverflowMenu,
  MangaWebViewModal,
  MigrateMangaModal,
  SPRING_GENTLE,
  TIMING_FAST,
  type SegmentedOption,
} from '../../../src/components';
import {
  getChapters as getStoredChapters,
  getManga as getStoredManga,
  getMangaCategoryIds,
  getTracksForManga,
  makeChapterKey,
  makeMangaKey,
  markChapterRead,
  markChaptersRead,
  markPreviousChaptersRead,
  resetMangaReadingProgress,
  saveCookies,
  setChapterBookmarked,
  setInLibrary,
  upsertChapters,
  upsertManga,
  type UpsertMangaInput,
} from '../../../src/db';
import { CloudflareWebViewModal } from '../../../src/features/cloudflare';
import { formatDownloadBytes } from '../../../src/features/downloads';
import {
  syncChapterCompletion,
  TrackerConnectFlow,
  TrackerSheet,
} from '../../../src/features/trackers';
import { CloudflareRequiredError, getSourceById } from '../../../src/sources';
import {
  useDownloadStore,
  useHistoryStore,
  useLibraryStore,
  useVaultStore,
} from '../../../src/store';
import { colors, layout, radii, spacing } from '../../../src/theme/tokens';
import type {
  DownloadedChapterRecord,
  EnqueueDownloadInput,
} from '../../../src/types/download';
import type {
  Category,
  Chapter,
  LibraryManga,
  MangaDetails,
  MangaStatus,
} from '../../../src/types/manga';
import type { MangaTrackRecord, TrackerId } from '../../../src/types/tracker';

type ChapterSortOrder = 'desc' | 'asc';

const CHAPTER_SORT_OPTIONS: readonly SegmentedOption<ChapterSortOrder>[] = [
  {
    value: 'desc',
    label: 'Newest',
    icon: 'arrow-down',
  },
  {
    value: 'asc',
    label: 'Oldest',
    icon: 'arrow-up',
  },
];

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
  storedChapters: Chapter[],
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

function ChapterDivider() {
  return <View style={styles.chapterDivider} />;
}

interface FullScreenCoverModalProps {
  visible: boolean;
  uri: string;
  headers: Record<string, string>;
  title: string;
  onClose: () => void;
}

const FullScreenCoverModal = React.memo<FullScreenCoverModalProps>(
  ({ visible, uri, headers, title, onClose }) => {
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();

    const scale = useSharedValue(1);
    const savedScale = useSharedValue(1);

    useEffect(() => {
      if (visible) {
        scale.value = 1;
        savedScale.value = 1;
      }
    }, [visible, scale, savedScale]);

    const pinchGesture = usePinchGesture({
      onBegin: () => {
        'worklet';
        savedScale.value = scale.value;
      },
      onUpdate: (event) => {
        'worklet';
        const nextScale = Math.max(1, Math.min(4, savedScale.value * event.scale));
        scale.value = nextScale;
      },
      onDeactivate: () => {
        'worklet';
        if (scale.value <= 1.05) {
          scale.value = withSpring(1, { damping: 20, stiffness: 260 });
          savedScale.value = 1;
        } else {
          savedScale.value = scale.value;
        }
      },
    });

    const doubleTapGesture = useTapGesture({
      numberOfTaps: 2,
      maxDelay: 240,
      maxDistance: 24,
      onDeactivate: (event) => {
        'worklet';
        if (event.canceled) {
          return;
        }
        if (scale.value > 1.05) {
          scale.value = withSpring(1, { damping: 20, stiffness: 260 });
          savedScale.value = 1;
        } else {
          scale.value = withSpring(2.25, { damping: 20, stiffness: 260 });
          savedScale.value = 2.25;
        }
      },
    });

    const singleTapGesture = useTapGesture({
      numberOfTaps: 1,
      maxDistance: 20,
      onDeactivate: (event) => {
        'worklet';
        if (event.canceled) {
          return;
        }
        if (scale.value <= 1.05) {
          scheduleOnRN(onClose);
        }
      },
    });

    const tapGestures = useExclusiveGestures(doubleTapGesture, singleTapGesture);
    const composedGesture = useSimultaneousGestures(pinchGesture, tapGestures);

    const imageAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ scale: scale.value }],
    }));

    return (
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={onClose}
      >
        <GestureHandlerRootView style={styles.coverModalRoot}>
          <GestureDetector gesture={composedGesture}>
            <View style={styles.coverModalCanvas}>
              <Animated.View
                style={[
                  styles.coverModalImageWrap,
                  { width, height: height * 0.82 },
                  imageAnimatedStyle,
                ]}
              >
                {uri ? (
                  <Image
                    source={{ uri, headers }}
                    style={styles.coverModalImage}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                  />
                ) : null}
              </Animated.View>
            </View>
          </GestureDetector>

          <View
            pointerEvents="box-none"
            style={[
              styles.coverModalHeader,
              { paddingTop: insets.top + spacing.sm },
            ]}
          >
            <Text style={styles.coverModalTitle} numberOfLines={1}>
              {title}
            </Text>
            <AnimatedPressable
              onPress={onClose}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.coverModalCloseBtn}
              accessibilityRole="button"
              accessibilityLabel="Close cover viewer"
            >
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </AnimatedPressable>
          </View>
        </GestureHandlerRootView>
      </Modal>
    );
  },
);

FullScreenCoverModal.displayName = 'FullScreenCoverModal';

interface ChapterRowProps {
  chapter: Chapter;
  transitionProgress: SharedValue<number>;
  downloadRecord?: DownloadedChapterRecord;
  accentColor: string;
  selectionMode: boolean;
  isSelected: boolean;
  onPress: (chapter: Chapter) => void;
  onToggleSelect: (chapter: Chapter) => void;
  onPressDownload: (
    chapter: Chapter,
    record?: DownloadedChapterRecord,
  ) => void;
  onOpenActions: (chapter: Chapter) => void;
}

const ChapterRow = React.memo<ChapterRowProps>(
  ({
    chapter,
    transitionProgress,
    downloadRecord,
    accentColor,
    selectionMode,
    isSelected,
    onPress,
    onToggleSelect,
    onPressDownload,
    onOpenActions,
  }) => {
    const isRead = Boolean(chapter.isRead);
    const isLocked = Boolean(chapter.isLocked);
    const isBookmarked = Boolean(chapter.isBookmarked);
    const lastPage = chapter.lastPageRead ?? 0;
    const totalPages = chapter.totalPages ?? 0;
    const showProgress = !isRead && !isLocked && lastPage > 0;
    const dateLabel = formatChapterDate(chapter);
    const downloadStatus = downloadRecord?.status;
    const chapterLabel = chapter.title || `Chapter ${chapter.chapterNumber}`;

    const downloadA11yLabel =
      downloadStatus === 'completed'
        ? `Delete downloaded ${chapterLabel}`
        : downloadStatus === 'downloading'
          ? `Cancel downloading ${chapterLabel}`
          : downloadStatus === 'queued'
            ? `Cancel queued download for ${chapterLabel}`
            : downloadStatus === 'failed'
              ? `Retry download for ${chapterLabel}`
              : `Download ${chapterLabel}`;

    const rowTransitionStyle = useAnimatedStyle(() => ({
      opacity: interpolate(transitionProgress.value, [0, 1], [0.25, 1]),
      transform: [
        { translateY: interpolate(transitionProgress.value, [0, 1], [5, 0]) },
      ],
    }));

    return (
      <Animated.View style={rowTransitionStyle}>
        <View
          style={[
            styles.chapterRowContainer,
            selectionMode && isSelected && styles.chapterRowSelected,
          ]}
        >
          <AnimatedPressable
            onPress={() =>
              selectionMode ? onToggleSelect(chapter) : onPress(chapter)
            }
            onLongPress={() => {
              if (!selectionMode) {
                onOpenActions(chapter);
              }
            }}
            delayLongPress={320}
            pressScale={0.985}
            pressOpacity={0.85}
            haptic={isLocked && !selectionMode ? 'none' : 'selection'}
            longPressHaptic="light"
            style={styles.chapterRow}
            accessibilityRole="button"
            accessibilityState={
              selectionMode ? { selected: isSelected } : undefined
            }
            accessibilityLabel={chapter.title}
          >
            {selectionMode ? (
              <Ionicons
                name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={isSelected ? accentColor : colors.textTertiary}
                style={styles.selectionCheckbox}
              />
            ) : null}

            <View style={styles.chapterMain}>
              <View style={styles.chapterTitleLine}>
                {isBookmarked ? (
                  <Ionicons
                    name="bookmark"
                    size={13}
                    color={colors.accent}
                    style={styles.chapterInlineIcon}
                  />
                ) : null}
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
                  {chapterLabel}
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
          </AnimatedPressable>

          {!selectionMode && !isLocked ? (
            <AnimatedPressable
              onPress={() => onPressDownload(chapter, downloadRecord)}
              hitSlop={layout.hitSlop}
              pressScale={0.88}
              haptic={!downloadRecord ? 'light' : 'selection'}
              style={[
                styles.chapterDownloadButton,
                downloadStatus === 'downloading' &&
                  styles.chapterDownloadButtonProgress,
              ]}
              accessibilityRole="button"
              accessibilityLabel={downloadA11yLabel}
            >
              {downloadStatus === 'downloading' ? (
                <View style={styles.chapterDownloadProgressPill}>
                  <ActivityIndicator
                    size="small"
                    color={accentColor}
                    style={styles.downloadMiniSpinner}
                  />
                  <Text
                    style={[
                      styles.chapterDownloadProgressText,
                      { color: accentColor },
                    ]}
                  >
                    {downloadRecord && downloadRecord.pageCount > 0
                      ? `${downloadRecord.downloadedPages}/${downloadRecord.pageCount}`
                      : '...'}
                  </Text>
                </View>
              ) : downloadStatus === 'queued' ? (
                <Ionicons
                  name="time-outline"
                  size={18}
                  color={colors.textTertiary}
                />
              ) : downloadStatus === 'completed' ? (
                <Ionicons
                  name="checkmark-circle"
                  size={20}
                  color={colors.success}
                />
              ) : downloadStatus === 'failed' ? (
                <Ionicons
                  name="alert-circle-outline"
                  size={20}
                  color={colors.danger}
                />
              ) : (
                <Ionicons
                  name="arrow-down-circle-outline"
                  size={20}
                  color={colors.textTertiary}
                />
              )}
            </AnimatedPressable>
          ) : null}

          {!selectionMode ? (
            <AnimatedPressable
              onPress={() => onOpenActions(chapter)}
              hitSlop={layout.hitSlop}
              pressScale={0.88}
              haptic="selection"
              style={styles.chapterMoreButton}
              accessibilityRole="button"
              accessibilityLabel={`Actions for ${chapterLabel}`}
            >
              <Ionicons
                name="ellipsis-vertical"
                size={16}
                color={colors.textTertiary}
              />
            </AnimatedPressable>
          ) : null}
        </View>
      </Animated.View>
    );
  },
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

  const mangaKey = useMemo(
    () => (sourceId && mangaId ? makeMangaKey(sourceId, mangaId) : ''),
    [sourceId, mangaId],
  );

  const source = useMemo(() => getSourceById(sourceId), [sourceId]);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const isVaultUnlocked = useVaultStore((s) => s.isUnlocked);
  const authModalVisible = useVaultStore((s) => s.authModalVisible);
  const toggleVaultView = useVaultStore((s) => s.toggleVaultView);

  const normalCategories = useLibraryStore((s) => s.normalCategories);
  const privateCategories = useLibraryStore((s) => s.privateCategories);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const createCategory = useLibraryStore((s) => s.createCategory);
  const assignCategories = useLibraryStore((s) => s.assignCategories);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const moveToVault = useLibraryStore((s) => s.moveToVault);
  const loadHistory = useHistoryStore((s) => s.loadHistory);

  const recordsByChapterKey = useDownloadStore((s) => s.recordsByChapterKey);
  const enqueueChapter = useDownloadStore((s) => s.enqueueChapter);
  const enqueueChapters = useDownloadStore((s) => s.enqueueChapters);
  const cancelOrDeleteChapter = useDownloadStore(
    (s) => s.cancelOrDeleteChapter,
  );
  const deleteMangaDownloads = useDownloadStore((s) => s.deleteMangaDownloads);
  const retryChapter = useDownloadStore((s) => s.retryChapter);

  const imageHeaders = useMemo(
    () => (source ? source.getImageHeaders() : {}),
    [source],
  );

  const [storedManga, setStoredManga] = useState<LibraryManga | null>(null);
  const [assignedCategoryIds, setAssignedCategoryIds] = useState<string[]>([]);
  const [liveDetails, setLiveDetails] = useState<MangaDetails | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [descExpanded, setDescExpanded] = useState(false);
  const [sortOrder, setSortOrder] = useState<ChapterSortOrder>('desc');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [hideLocked, setHideLocked] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const [coverModalVisible, setCoverModalVisible] = useState(false);
  const [actionSheetVisible, setActionSheetVisible] = useState(false);
  const [actionSheetChapter, setActionSheetChapter] = useState<Chapter | null>(
    null,
  );
  const [batchDownloadSheetVisible, setBatchDownloadSheetVisible] =
    useState(false);

  const [overflowMenuVisible, setOverflowMenuVisible] = useState(false);
  const [notesModalVisible, setNotesModalVisible] = useState(false);
  const [migrateModalVisible, setMigrateModalVisible] = useState(false);
  const [webViewModalVisible, setWebViewModalVisible] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(
    () => new Set(),
  );

  const [libraryModalVisible, setLibraryModalVisible] = useState(false);
  const [libraryModalInitialPrivate, setLibraryModalInitialPrivate] =
    useState(false);
  const [linkedTracks, setLinkedTracks] = useState<MangaTrackRecord[]>([]);
  const [trackerSheetVisible, setTrackerSheetVisible] = useState(false);
  const [trackerSetupVisible, setTrackerSetupVisible] = useState(false);
  const [activeSetupTracker, setActiveSetupTracker] =
    useState<TrackerId>('anilist');
  const reopenModalAfterUnlockRef = useRef(false);
  const reopenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedSaveAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const trackerHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const downloadHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    if (!useDownloadStore.getState().isHydrated) {
      void useDownloadStore.getState().hydrate();
    }
    return () => {
      if (reopenTimerRef.current !== null) {
        clearTimeout(reopenTimerRef.current);
        reopenTimerRef.current = null;
      }
      if (authOpenTimerRef.current !== null) {
        clearTimeout(authOpenTimerRef.current);
        authOpenTimerRef.current = null;
      }
      if (lockedSaveAlertTimerRef.current !== null) {
        clearTimeout(lockedSaveAlertTimerRef.current);
        lockedSaveAlertTimerRef.current = null;
      }
      if (trackerHandoffTimerRef.current !== null) {
        clearTimeout(trackerHandoffTimerRef.current);
        trackerHandoffTimerRef.current = null;
      }
      if (downloadHandoffTimerRef.current !== null) {
        clearTimeout(downloadHandoffTimerRef.current);
        downloadHandoffTimerRef.current = null;
      }
    };
  }, []);

  const [cfModalVisible, setCfModalVisible] = useState(false);
  const [cfChallengeUrl, setCfChallengeUrl] = useState('');
  const pendingRetryRef = useRef<(() => void) | null>(null);
  const liveChaptersRef = useRef<Chapter[]>([]);

  // Smooth chapter list transition when toggling sort order or unread filter
  const chapterTransition = useSharedValue(1);
  const hasInitializedChapterListRef = useRef(false);

  useEffect(() => {
    if (!hasInitializedChapterListRef.current) {
      hasInitializedChapterListRef.current = true;
      return;
    }
    chapterTransition.value = 0;
    chapterTransition.value = reducedMotion
      ? withTiming(1, TIMING_FAST)
      : withSpring(1, SPRING_GENTLE);
  }, [
    sortOrder,
    unreadOnly,
    bookmarkedOnly,
    downloadedOnly,
    hideLocked,
    reducedMotion,
    chapterTransition,
  ]);

  const loadLocalSnapshot = useCallback(async () => {
    if (!sourceId || !mangaId || !mangaKey) return;
    const vaultOpen = useVaultStore.getState().isUnlocked;
    const [dbManga, dbChapters, dbCategoryIds, dbTracks] = await Promise.all([
      getStoredManga(sourceId, mangaId),
      getStoredChapters(sourceId, mangaId),
      getMangaCategoryIds(mangaKey),
      getTracksForManga(sourceId, mangaId),
      loadLibrary(false),
      vaultOpen ? loadLibrary(true) : Promise.resolve(),
    ]);
    if (dbManga) {
      setStoredManga(dbManga);
    }
    setAssignedCategoryIds(dbCategoryIds);
    setLinkedTracks(dbTracks);
    if (dbChapters.length > 0 || liveChaptersRef.current.length > 0) {
      setChapters(mergeChapters(liveChaptersRef.current, dbChapters));
    }
  }, [sourceId, mangaId, mangaKey, loadLibrary]);

  // Reload private categories & seamlessly reopen AddToLibraryModal if unlocked from inside it
  useEffect(() => {
    if (!isVaultUnlocked) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await loadLibrary(true);
      if (cancelled) return;
      if (mangaKey) {
        const ids = await getMangaCategoryIds(mangaKey);
        if (cancelled) return;
        setAssignedCategoryIds(ids);
      }
      if (reopenModalAfterUnlockRef.current) {
        reopenModalAfterUnlockRef.current = false;
        setLibraryModalInitialPrivate(true);
        if (reopenTimerRef.current !== null) {
          clearTimeout(reopenTimerRef.current);
        }
        // Wait for VaultAuthModal's native <Modal> exit animation (~175ms) to finish unmounting on iOS
        reopenTimerRef.current = setTimeout(() => {
          reopenTimerRef.current = null;
          if (!cancelled) {
            setLibraryModalVisible(true);
          }
        }, 240);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isVaultUnlocked, loadLibrary, mangaKey]);

  useEffect(() => {
    if (!authModalVisible && !isVaultUnlocked && reopenModalAfterUnlockRef.current) {
      reopenModalAfterUnlockRef.current = false;
    }
  }, [authModalVisible, isVaultUnlocked]);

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
        const [mergedStoredChapters, refreshedManga, dbCategoryIds] =
          await Promise.all([
            getStoredChapters(source.id, mangaId),
            getStoredManga(source.id, mangaId),
            mangaKey ? getMangaCategoryIds(mangaKey) : Promise.resolve([]),
          ]);

        setStoredManga(refreshedManga ?? savedManga);
        setAssignedCategoryIds(dbCategoryIds);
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
            `Cloudflare verification required for ${source.name}.`,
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
    [source, mangaId, mangaKey, initialTitle, initialCoverUrl, initialUrl],
  );

  // Initial local hydrate + live fetch
  useEffect(() => {
    void loadLocalSnapshot();
    void fetchLive('initial');
  }, [loadLocalSnapshot, fetchLive]);

  // Refresh stored read progress & category assignments whenever returning to this screen
  useFocusEffect(
    useCallback(() => {
      void loadLocalSnapshot();
    }, [loadLocalSnapshot]),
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

  const assignedCategories = useMemo<Category[]>(() => {
    if (!inLibrary || assignedCategoryIds.length === 0) return [];
    const pool = isPrivate ? privateCategories : normalCategories;
    const byId = new Map(pool.map((c) => [c.id, c]));
    return assignedCategoryIds
      .map((id) => byId.get(id))
      .filter((c): c is Category => Boolean(c));
  }, [inLibrary, assignedCategoryIds, isPrivate, privateCategories, normalCategories]);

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

  const openLibraryModal = useCallback(
    async (preferredPrivate?: boolean) => {
      if (actionBusy || !sourceId || !mangaId) return;
      const vaultOpen = useVaultStore.getState().isUnlocked;
      const targetPrivate =
        preferredPrivate !== undefined
          ? preferredPrivate
          : inLibrary
            ? isPrivate
            : false;

      // Ensure categories are populated before showing the mandatory picker
      await Promise.all([
        loadLibrary(false),
        vaultOpen ? loadLibrary(true) : Promise.resolve(),
      ]);

      setLibraryModalInitialPrivate(targetPrivate);
      setLibraryModalVisible(true);
    },
    [actionBusy, sourceId, mangaId, inLibrary, isPrivate, loadLibrary],
  );

  const handleConfirmLibrary = useCallback(
    async ({
      isPrivate: targetIsPrivate,
      categoryIds,
    }: {
      isPrivate: boolean;
      categoryIds: string[];
    }) => {
      if (!sourceId || !mangaId || !mangaKey) return;
      setActionBusy(true);
      try {
        // 1. Ensure the manga exists in SQLite with latest metadata
        const existingBefore = await getStoredManga(sourceId, mangaId);
        await upsertManga(buildUpsertPayload());

        const wasInLibrary = existingBefore?.inLibrary ?? false;
        const wasPrivate = existingBefore?.isPrivate ?? false;

        // 2. Save to library & keep privacy + reading_history atomically isolated
        if (!wasInLibrary) {
          await toggleFavorite(buildUpsertPayload(), targetIsPrivate);
        } else {
          await setInLibrary(sourceId, mangaId, true, targetIsPrivate);
        }

        if (wasPrivate !== targetIsPrivate) {
          await moveToVault(sourceId, mangaId, targetIsPrivate);
        }

        // 3. Assign selected categories/tags immediately
        await assignCategories(mangaKey, categoryIds);

        // 4. Sync library store + refresh local manga & assigned category IDs
        const vaultOpen = useVaultStore.getState().isUnlocked;
        await Promise.all([
          loadLibrary(false),
          vaultOpen ? loadLibrary(true) : Promise.resolve(),
        ]);

        const [refreshedManga, refreshedCategoryIds] = await Promise.all([
          getStoredManga(sourceId, mangaId),
          getMangaCategoryIds(mangaKey),
        ]);

        if (targetIsPrivate && !vaultOpen) {
          // Dismiss AddToLibraryModal cleanly before privacy guard takes over on iOS
          setLibraryModalVisible(false);
        }

        if (refreshedManga) {
          setStoredManga(refreshedManga);
        }
        setAssignedCategoryIds(refreshedCategoryIds);

        if (targetIsPrivate && !vaultOpen) {
          if (lockedSaveAlertTimerRef.current !== null) {
            clearTimeout(lockedSaveAlertTimerRef.current);
          }
          lockedSaveAlertTimerRef.current = setTimeout(() => {
            lockedSaveAlertTimerRef.current = null;
            Alert.alert(
              'Saved to Private Vault',
              'This series and its reading history are now hidden inside your locked Private Vault.',
              [{ text: 'OK', onPress: () => router.back() }],
            );
          }, 260);
        }
      } finally {
        setActionBusy(false);
      }
    },
    [
      sourceId,
      mangaId,
      mangaKey,
      buildUpsertPayload,
      toggleFavorite,
      moveToVault,
      assignCategories,
      loadLibrary,
    ],
  );

  const handleCreateCategory = useCallback(
    async (name: string, targetIsPrivate: boolean): Promise<Category | null> => {
      return createCategory(name, targetIsPrivate);
    },
    [createCategory],
  );

  const handleRemoveFromLibrary = useCallback(async () => {
    if (!sourceId || !mangaId || !mangaKey) return;
    setActionBusy(true);
    try {
      const updated = await setInLibrary(sourceId, mangaId, false);
      await assignCategories(mangaKey, []);

      const vaultOpen = useVaultStore.getState().isUnlocked;
      await Promise.all([
        loadLibrary(false),
        vaultOpen ? loadLibrary(true) : Promise.resolve(),
      ]);

      const refreshedManga =
        (await getStoredManga(sourceId, mangaId)) ?? updated;
      if (refreshedManga) {
        setStoredManga(refreshedManga);
      }
      setAssignedCategoryIds([]);
    } finally {
      setActionBusy(false);
    }
  }, [sourceId, mangaId, mangaKey, assignCategories, loadLibrary]);

  const handleRequestUnlockVault = useCallback(() => {
    const { hasActiveSession, sessionExpiresAt } = useVaultStore.getState();
    const hasWarmSession =
      hasActiveSession &&
      sessionExpiresAt !== null &&
      Date.now() < sessionExpiresAt;

    if (hasWarmSession) {
      // Warm quick-switch session: unlock instantly in-place without closing AddToLibraryModal
      toggleVaultView();
      return;
    }

    reopenModalAfterUnlockRef.current = true;
    setLibraryModalVisible(false);
    if (authOpenTimerRef.current !== null) {
      clearTimeout(authOpenTimerRef.current);
    }
    // Allow AnimatedSheet modal to finish dismissing before presenting VaultAuthModal on iOS
    authOpenTimerRef.current = setTimeout(() => {
      authOpenTimerRef.current = null;
      toggleVaultView();
    }, 240);
  }, [toggleVaultView]);

  const handleOpenWebView = useCallback(() => {
    if (!displayUrl && !source?.baseUrl) return;
    setWebViewModalVisible(true);
  }, [displayUrl, source]);

  const handleShareManga = useCallback(async () => {
    try {
      const shareUrl = displayUrl || source?.baseUrl || '';
      const message = shareUrl
        ? `${displayTitle}\n${shareUrl}`
        : displayTitle;
      await Share.share({
        title: displayTitle,
        message,
        url: shareUrl || undefined,
      });
    } catch {
      // User dismissed share sheet
    }
  }, [displayTitle, displayUrl, source]);

  const handleEnsureMangaPersisted = useCallback(async () => {
    if (!sourceId || !mangaId) return;
    await upsertManga(buildUpsertPayload());
  }, [sourceId, mangaId, buildUpsertPayload]);

  const handleNotesSaved = useCallback((nextNotes: string | undefined) => {
    setStoredManga((prev) => (prev ? { ...prev, notes: nextNotes } : prev));
  }, []);

  const handleRequestResetProgress = useCallback(() => {
    if (!mangaKey) return;
    Alert.alert(
      'Reset Reading Progress?',
      `This will mark all chapters of "${displayTitle}" as unread and clear its reading history.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setActionBusy(true);
              try {
                await resetMangaReadingProgress(mangaKey);
                const vaultOpen = useVaultStore.getState().isUnlocked;
                setChapters((prev) =>
                  prev.map((ch) => ({
                    ...ch,
                    isRead: false,
                    lastPageRead: 0,
                  })),
                );
                await Promise.all([
                  loadLocalSnapshot(),
                  loadHistory(false),
                  vaultOpen ? loadHistory(true) : Promise.resolve(),
                ]);
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success,
                );
              } catch (err) {
                Alert.alert(
                  'Reset Failed',
                  err instanceof Error
                    ? err.message
                    : 'Unable to reset reading progress.',
                );
              } finally {
                setActionBusy(false);
              }
            })();
          },
        },
      ],
    );
  }, [mangaKey, displayTitle, loadLocalSnapshot, loadHistory]);

  const handleMenuToggleLibrary = useCallback(() => {
    if (inLibrary) {
      Alert.alert(
        'Remove from Library?',
        `Remove "${displayTitle}" from your ${
          isPrivate ? 'Private Vault' : 'library'
        }? Your chapter read status will remain saved.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => {
              void handleRemoveFromLibrary();
            },
          },
        ],
      );
    } else {
      void openLibraryModal(false);
    }
  }, [
    inLibrary,
    displayTitle,
    isPrivate,
    handleRemoveFromLibrary,
    openLibraryModal,
  ]);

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

  const getRecordForChapter = useCallback(
    (chapterId: string): DownloadedChapterRecord | undefined => {
      if (!sourceId || !mangaId) return undefined;
      const key = makeChapterKey(sourceId, mangaId, chapterId);
      const record = recordsByChapterKey[key];
      if (!record) return undefined;
      if (record.isPrivate && !isVaultUnlocked) return undefined;
      return record;
    },
    [sourceId, mangaId, recordsByChapterKey, isVaultUnlocked],
  );

  const mangaDownloadStats = useMemo(() => {
    let completedCount = 0;
    let activeCount = 0;
    let totalBytes = 0;
    if (!mangaKey) {
      return { completedCount, activeCount, totalBytes };
    }
    for (const record of Object.values(recordsByChapterKey)) {
      if (record.mangaKey !== mangaKey) continue;
      if (record.isPrivate && !isVaultUnlocked) continue;
      if (record.status === 'completed') {
        completedCount += 1;
        totalBytes += record.totalBytes;
      } else if (
        record.status === 'queued' ||
        record.status === 'downloading'
      ) {
        activeCount += 1;
      }
    }
    return { completedCount, activeCount, totalBytes };
  }, [mangaKey, recordsByChapterKey, isVaultUnlocked]);

  const buildChapterDownloadInput = useCallback(
    (chapter: Chapter): EnqueueDownloadInput => ({
      sourceId,
      mangaId,
      sourceMangaId: mangaId,
      chapterId: chapter.id,
      chapterTitle: chapter.title || `Chapter ${chapter.chapterNumber}`,
      chapterNumber: chapter.chapterNumber,
      mangaTitle: displayTitle,
      mangaCoverUrl: displayCover,
      isPrivate,
    }),
    [sourceId, mangaId, displayTitle, displayCover, isPrivate],
  );

  const unreadDownloadableChapters = useMemo(() => {
    return [...chapters]
      .filter((ch) => {
        if (ch.isLocked || ch.isRead) return false;
        const rec = getRecordForChapter(ch.id);
        if (
          rec &&
          (rec.status === 'completed' ||
            rec.status === 'downloading' ||
            rec.status === 'queued')
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.chapterNumber - b.chapterNumber);
  }, [chapters, getRecordForChapter]);

  // Sort & filter chapters
  const hasActiveFilters =
    unreadOnly || bookmarkedOnly || downloadedOnly || hideLocked;

  const visibleChapters = useMemo(() => {
    const filtered = chapters.filter((ch) => {
      if (unreadOnly && ch.isRead) return false;
      if (bookmarkedOnly && !ch.isBookmarked) return false;
      if (downloadedOnly) {
        const rec = getRecordForChapter(ch.id);
        if (!rec || rec.status !== 'completed') return false;
      }
      if (hideLocked && ch.isLocked) return false;
      return true;
    });
    return [...filtered].sort((a, b) =>
      sortOrder === 'desc'
        ? b.chapterNumber - a.chapterNumber
        : a.chapterNumber - b.chapterNumber,
    );
  }, [
    chapters,
    unreadOnly,
    bookmarkedOnly,
    downloadedOnly,
    hideLocked,
    sortOrder,
    getRecordForChapter,
  ]);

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
          (ch.lastPageRead ?? 0) > 0,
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
        (ch) => ch.isRead || (ch.lastPageRead ?? 0) > 0,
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
          Haptics.NotificationFeedbackType.Warning,
        );
        Alert.alert(
          'Locked Chapter',
          'This chapter is currently paywalled / early access on the source site.',
        );
        return;
      }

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
    [sourceId, mangaId],
  );

  const handleOpenChapterActions = useCallback((chapter: Chapter) => {
    setActionSheetChapter(chapter);
    setActionSheetVisible(true);
  }, []);

  const handleCloseChapterActions = useCallback(() => {
    setActionSheetVisible(false);
  }, []);

  const localHighestChapter = useMemo(() => {
    let maxRead = 0;
    for (const ch of chapters) {
      if (ch.isRead && ch.chapterNumber > maxRead) {
        maxRead = ch.chapterNumber;
      }
    }
    if (maxRead === 0 && typeof storedManga?.lastReadChapterNumber === 'number') {
      maxRead = storedManga.lastReadChapterNumber;
    }
    return maxRead;
  }, [chapters, storedManga?.lastReadChapterNumber]);

  const handleRequestConnectTracker = useCallback((trackerId: TrackerId) => {
    setActiveSetupTracker(trackerId);
    setTrackerSheetVisible(false);
    if (trackerHandoffTimerRef.current !== null) {
      clearTimeout(trackerHandoffTimerRef.current);
    }
    trackerHandoffTimerRef.current = setTimeout(() => {
      trackerHandoffTimerRef.current = null;
      setTrackerSetupVisible(true);
    }, 240);
  }, []);

  const handleToggleChapterRead = useCallback(
    async (chapter: Chapter) => {
      if (!sourceId || !mangaId) return;
      const nextRead = !chapter.isRead;
      setActionSheetVisible(false);
      setChapters((prev) =>
        prev.map((ch) =>
          ch.id === chapter.id ? { ...ch, isRead: nextRead } : ch,
        ),
      );
      await markChapterRead(sourceId, mangaId, chapter.id, nextRead);
      if (nextRead && chapter.chapterNumber > 0) {
        void syncChapterCompletion(sourceId, mangaId, chapter.chapterNumber)
          .then(() => getTracksForManga(sourceId, mangaId).then(setLinkedTracks))
          .catch(() => {});
      }
      await loadLocalSnapshot();
      void Haptics.selectionAsync();
    },
    [sourceId, mangaId, loadLocalSnapshot],
  );

  const handleMarkPreviousChaptersRead = useCallback(
    async (chapter: Chapter) => {
      if (!sourceId || !mangaId) return;
      setActionSheetVisible(false);
      await markPreviousChaptersRead(
        sourceId,
        mangaId,
        chapter.chapterNumber,
        true,
      );
      let maxPrev = 0;
      for (const ch of chapters) {
        if (ch.chapterNumber < chapter.chapterNumber && ch.chapterNumber > maxPrev) {
          maxPrev = ch.chapterNumber;
        }
      }
      if (maxPrev > 0) {
        void syncChapterCompletion(sourceId, mangaId, maxPrev)
          .then(() => getTracksForManga(sourceId, mangaId).then(setLinkedTracks))
          .catch(() => {});
      }
      await loadLocalSnapshot();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    [sourceId, mangaId, chapters, loadLocalSnapshot],
  );

  const handleToggleChapterBookmark = useCallback(
    async (chapter: Chapter) => {
      if (!sourceId || !mangaId) return;
      const nextBookmarked = !chapter.isBookmarked;
      setActionSheetVisible(false);
      setChapters((prev) =>
        prev.map((ch) =>
          ch.id === chapter.id ? { ...ch, isBookmarked: nextBookmarked } : ch,
        ),
      );
      await setChapterBookmarked(sourceId, mangaId, chapter.id, nextBookmarked);
      void Haptics.selectionAsync();
    },
    [sourceId, mangaId],
  );

  const confirmDeleteChapterDownload = useCallback(
    (chapter: Chapter, record: DownloadedChapterRecord) => {
      if (!sourceId || !mangaId) return;
      const chapterLabel = chapter.title || `Chapter ${chapter.chapterNumber}`;
      const sizeLabel =
        record.totalBytes > 0
          ? ` (${formatDownloadBytes(record.totalBytes)})`
          : '';
      Alert.alert(
        'Delete Download?',
        `Remove offline copy of ${chapterLabel}${sizeLabel} from this device?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              void cancelOrDeleteChapter(sourceId, mangaId, chapter.id);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
            },
          },
        ],
      );
    },
    [sourceId, mangaId, cancelOrDeleteChapter],
  );

  const handlePressChapterDownload = useCallback(
    (chapter: Chapter, record?: DownloadedChapterRecord) => {
      if (!sourceId || !mangaId || chapter.isLocked) return;

      if (!record) {
        void enqueueChapter(buildChapterDownloadInput(chapter));
        return;
      }

      if (record.status === 'queued' || record.status === 'downloading') {
        void cancelOrDeleteChapter(sourceId, mangaId, chapter.id);
        return;
      }

      if (record.status === 'failed') {
        void retryChapter(sourceId, mangaId, chapter.id);
        return;
      }

      if (record.status === 'completed') {
        confirmDeleteChapterDownload(chapter, record);
      }
    },
    [
      sourceId,
      mangaId,
      enqueueChapter,
      buildChapterDownloadInput,
      cancelOrDeleteChapter,
      retryChapter,
      confirmDeleteChapterDownload,
    ],
  );

  const handleChapterSheetDownloadAction = useCallback(
    (chapter: Chapter, record?: DownloadedChapterRecord) => {
      if (!sourceId || !mangaId || chapter.isLocked) return;
      setActionSheetVisible(false);

      if (!record) {
        void enqueueChapter(buildChapterDownloadInput(chapter));
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        return;
      }

      if (record.status === 'queued' || record.status === 'downloading') {
        void cancelOrDeleteChapter(sourceId, mangaId, chapter.id);
        void Haptics.selectionAsync();
        return;
      }

      if (record.status === 'failed') {
        void retryChapter(sourceId, mangaId, chapter.id);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        return;
      }

      if (record.status === 'completed') {
        if (downloadHandoffTimerRef.current !== null) {
          clearTimeout(downloadHandoffTimerRef.current);
        }
        downloadHandoffTimerRef.current = setTimeout(() => {
          downloadHandoffTimerRef.current = null;
          confirmDeleteChapterDownload(chapter, record);
        }, 240);
      }
    },
    [
      sourceId,
      mangaId,
      enqueueChapter,
      buildChapterDownloadInput,
      cancelOrDeleteChapter,
      retryChapter,
      confirmDeleteChapterDownload,
    ],
  );

  const handleBatchDownload = useCallback(
    (limit: number | 'all') => {
      setBatchDownloadSheetVisible(false);
      if (!sourceId || !mangaId) return;
      const targets =
        limit === 'all'
          ? unreadDownloadableChapters
          : unreadDownloadableChapters.slice(0, limit);
      if (targets.length === 0) {
        return;
      }
      void enqueueChapters(targets.map(buildChapterDownloadInput));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    [
      sourceId,
      mangaId,
      unreadDownloadableChapters,
      enqueueChapters,
      buildChapterDownloadInput,
    ],
  );

  const handleOpenDownloadQueue = useCallback(() => {
    setBatchDownloadSheetVisible(false);
    if (downloadHandoffTimerRef.current !== null) {
      clearTimeout(downloadHandoffTimerRef.current);
    }
    downloadHandoffTimerRef.current = setTimeout(() => {
      downloadHandoffTimerRef.current = null;
      router.push('/downloads');
    }, 240);
  }, []);

  const handleRequestDeleteAllSeriesDownloads = useCallback(() => {
    if (!sourceId || !mangaId) return;
    const { completedCount, totalBytes } = mangaDownloadStats;
    const sizeLabel =
      totalBytes > 0 ? ` (${formatDownloadBytes(totalBytes)})` : '';
    setBatchDownloadSheetVisible(false);
    if (downloadHandoffTimerRef.current !== null) {
      clearTimeout(downloadHandoffTimerRef.current);
    }
    downloadHandoffTimerRef.current = setTimeout(() => {
      downloadHandoffTimerRef.current = null;
      Alert.alert(
        'Delete All Downloads?',
        `Remove all ${completedCount} downloaded ${
          completedCount === 1 ? 'chapter' : 'chapters'
        }${sizeLabel} for "${displayTitle}"?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete All',
            style: 'destructive',
            onPress: () => {
              void deleteMangaDownloads(sourceId, mangaId);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
            },
          },
        ],
      );
    }, 240);
  }, [
    sourceId,
    mangaId,
    mangaDownloadStats,
    displayTitle,
    deleteMangaDownloads,
  ]);

  const accentTint = isPrivate ? colors.vault : colors.accent;

  const handleEnterSelectionMode = useCallback(() => {
    setSelectedChapterIds(new Set());
    setSelectionMode(true);
  }, []);

  const handleExitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedChapterIds(new Set());
  }, []);

  const handleToggleSelectChapter = useCallback((chapter: Chapter) => {
    setSelectedChapterIds((prev) => {
      const next = new Set(prev);
      if (next.has(chapter.id)) {
        next.delete(chapter.id);
      } else {
        next.add(chapter.id);
      }
      return next;
    });
  }, []);

  const handleSelectAllVisible = useCallback(() => {
    setSelectedChapterIds((prev) => {
      const allSelected =
        visibleChapters.length > 0 &&
        visibleChapters.every((ch) => prev.has(ch.id));
      if (allSelected) {
        return new Set();
      }
      return new Set(visibleChapters.map((ch) => ch.id));
    });
    void Haptics.selectionAsync();
  }, [visibleChapters]);

  const handleInvertSelection = useCallback(() => {
    setSelectedChapterIds((prev) => {
      const next = new Set<string>();
      for (const ch of visibleChapters) {
        if (!prev.has(ch.id)) {
          next.add(ch.id);
        }
      }
      return next;
    });
    void Haptics.selectionAsync();
  }, [visibleChapters]);

  const selectedChapters = useMemo(
    () => chapters.filter((ch) => selectedChapterIds.has(ch.id)),
    [chapters, selectedChapterIds],
  );

  const handleBulkMarkRead = useCallback(
    async (isRead: boolean) => {
      if (!sourceId || !mangaId || selectedChapters.length === 0) return;
      const ids = selectedChapters.map((ch) => ch.id);
      const idSet = new Set(ids);
      setChapters((prev) =>
        prev.map((ch) => (idSet.has(ch.id) ? { ...ch, isRead } : ch)),
      );
      await markChaptersRead(sourceId, mangaId, ids, isRead);
      if (isRead) {
        const maxNum = selectedChapters.reduce(
          (max, ch) => (ch.chapterNumber > max ? ch.chapterNumber : max),
          0,
        );
        if (maxNum > 0) {
          void syncChapterCompletion(sourceId, mangaId, maxNum)
            .then(() =>
              getTracksForManga(sourceId, mangaId).then(setLinkedTracks),
            )
            .catch(() => {});
        }
      }
      await loadLocalSnapshot();
      handleExitSelectionMode();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    [
      sourceId,
      mangaId,
      selectedChapters,
      loadLocalSnapshot,
      handleExitSelectionMode,
    ],
  );

  const handleBulkToggleBookmark = useCallback(async () => {
    if (!sourceId || !mangaId || selectedChapters.length === 0) return;
    const allBookmarked = selectedChapters.every((ch) => ch.isBookmarked);
    const nextBookmarked = !allBookmarked;
    const idSet = new Set(selectedChapters.map((ch) => ch.id));
    setChapters((prev) =>
      prev.map((ch) =>
        idSet.has(ch.id) ? { ...ch, isBookmarked: nextBookmarked } : ch,
      ),
    );
    await Promise.all(
      selectedChapters.map((ch) =>
        setChapterBookmarked(sourceId, mangaId, ch.id, nextBookmarked),
      ),
    );
    await loadLocalSnapshot();
    handleExitSelectionMode();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [
    sourceId,
    mangaId,
    selectedChapters,
    loadLocalSnapshot,
    handleExitSelectionMode,
  ]);

  const handleBulkDownloadSelected = useCallback(() => {
    if (!sourceId || !mangaId || selectedChapters.length === 0) return;
    const downloadable = selectedChapters.filter((ch) => {
      if (ch.isLocked) return false;
      const rec = getRecordForChapter(ch.id);
      if (
        rec &&
        (rec.status === 'completed' ||
          rec.status === 'downloading' ||
          rec.status === 'queued')
      ) {
        return false;
      }
      return true;
    });
    if (downloadable.length === 0) {
      Alert.alert(
        'Nothing to Download',
        'All selected chapters are already downloaded, queued, or locked.',
      );
      return;
    }
    void enqueueChapters(downloadable.map(buildChapterDownloadInput));
    handleExitSelectionMode();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [
    sourceId,
    mangaId,
    selectedChapters,
    getRecordForChapter,
    enqueueChapters,
    buildChapterDownloadInput,
    handleExitSelectionMode,
  ]);

  const keyExtractor = useCallback((item: Chapter) => item.id, []);

  const listExtraData = useMemo(
    () => ({
      recordsByChapterKey,
      selectionMode,
      selectedChapterIds,
    }),
    [recordsByChapterKey, selectionMode, selectedChapterIds],
  );

  const renderChapter = useCallback(
    ({ item }: ListRenderItemInfo<Chapter>) => (
      <ChapterRow
        chapter={item}
        transitionProgress={chapterTransition}
        downloadRecord={getRecordForChapter(item.id)}
        accentColor={accentTint}
        selectionMode={selectionMode}
        isSelected={selectedChapterIds.has(item.id)}
        onPress={(ch) => openChapterInReader(ch)}
        onToggleSelect={handleToggleSelectChapter}
        onPressDownload={handlePressChapterDownload}
        onOpenActions={handleOpenChapterActions}
      />
    ),
    [
      chapterTransition,
      getRecordForChapter,
      accentTint,
      selectionMode,
      selectedChapterIds,
      openChapterInReader,
      handleToggleSelectChapter,
      handlePressChapterDownload,
      handleOpenChapterActions,
    ],
  );

  // Privacy guard: never render private series content while Private Vault is locked
  if (isPrivate && !isVaultUnlocked) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <View
          style={[styles.lockedHeader, { paddingTop: insets.top + spacing.xs }]}
        >
          <AnimatedPressable
            onPress={() => router.back()}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.backPill}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </AnimatedPressable>
        </View>
        <View style={styles.centerState}>
          <View style={styles.vaultLockCircle}>
            <Ionicons name="lock-closed" size={32} color={colors.vault} />
          </View>
          <Text style={styles.lockedTitle}>Private Vault Item</Text>
          <Text style={styles.lockedSubtitle}>
            Unlock your Private Vault to view this series and its chapters.
          </Text>
          <AnimatedPressable
            onPress={toggleVaultView}
            pressScale={0.95}
            haptic="light"
            style={styles.vaultUnlockButton}
            accessibilityRole="button"
            accessibilityLabel="Unlock Private Vault"
          >
            <Ionicons
              name="eye-outline"
              size={18}
              color={colors.textPrimary}
            />
            <Text style={styles.vaultUnlockText}>Unlock Private Vault</Text>
          </AnimatedPressable>
        </View>
      </View>
    );
  }

  const actionSheetDownloadRecord = actionSheetChapter
    ? getRecordForChapter(actionSheetChapter.id)
    : undefined;

  const headerElement = (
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
          <AnimatedPressable
            onPress={() => router.back()}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.navCircleButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => setOverflowMenuVisible(true)}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.navCircleButton}
            accessibilityRole="button"
            accessibilityLabel="More options"
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={20}
              color={colors.textPrimary}
            />
          </AnimatedPressable>
        </View>

        {/* Poster + Meta */}
        <View style={styles.heroBody}>
          <AnimatedPressable
            onPress={() => {
              if (displayCover) {
                setCoverModalVisible(true);
              }
            }}
            disabled={!displayCover}
            pressScale={0.96}
            haptic="selection"
            style={styles.posterWrap}
            accessibilityRole="button"
            accessibilityLabel="View full-screen cover"
          >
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
          </AnimatedPressable>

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
        <AnimatedPressable
          onPress={() => void openLibraryModal(inLibrary ? isPrivate : false)}
          disabled={actionBusy}
          pressScale={0.95}
          haptic="light"
          style={[
            styles.actionTile,
            inLibrary &&
              (isPrivate ? styles.actionTileVault : styles.actionTileActive),
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            inLibrary ? 'Manage Library & Categories' : 'Add to Library'
          }
        >
          <Ionicons
            name={inLibrary ? 'heart' : 'heart-outline'}
            size={20}
            color={inLibrary ? accentTint : colors.textSecondary}
          />
          <Text
            style={[
              styles.actionLabel,
              inLibrary &&
                (isPrivate ? styles.actionLabelVault : styles.actionLabelActive),
            ]}
          >
            {inLibrary ? 'In Library' : 'Add to Library'}
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={() => void openLibraryModal(inLibrary ? !isPrivate : true)}
          disabled={actionBusy}
          pressScale={0.95}
          haptic="light"
          style={[styles.actionTile, isPrivate && styles.actionTileVault]}
          accessibilityRole="button"
          accessibilityLabel={
            isPrivate
              ? 'Manage Private Vault destination'
              : 'Add or move to Private Vault'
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
        </AnimatedPressable>

        <AnimatedPressable
          onPress={() => setTrackerSheetVisible(true)}
          pressScale={0.95}
          haptic="selection"
          style={[
            styles.actionTile,
            linkedTracks.length > 0 && styles.actionTileActive,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Manage progress trackers"
        >
          <Ionicons
            name={linkedTracks.length > 0 ? 'sync-circle' : 'sync-outline'}
            size={20}
            color={
              linkedTracks.length > 0 ? colors.accent : colors.textSecondary
            }
          />
          <Text
            style={[
              styles.actionLabel,
              linkedTracks.length > 0 && styles.actionLabelActive,
            ]}
          >
            {linkedTracks.length > 0
              ? `Tracked (${linkedTracks.length})`
              : 'Track'}
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={handleOpenWebView}
          pressScale={0.95}
          haptic="selection"
          style={styles.actionTile}
          accessibilityRole="button"
          accessibilityLabel="Open site WebView"
        >
          <Ionicons
            name="globe-outline"
            size={20}
            color={colors.textSecondary}
          />
          <Text style={styles.actionLabel}>WebView</Text>
        </AnimatedPressable>
      </View>

      {/* Linked Tracker Status Pills */}
      {linkedTracks.length > 0 ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.trackerPillsWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.trackerPillsRow}
          >
            {linkedTracks.map((tr) => {
              const isMal = tr.trackerId === 'mal';
              const brandColor = isMal ? '#2E51A2' : '#02A9FF';
              return (
                <AnimatedPressable
                  key={tr.id}
                  onPress={() => setTrackerSheetVisible(true)}
                  pressScale={0.95}
                  haptic="selection"
                  style={styles.trackerPill}
                >
                  <View
                    style={[
                      styles.trackerPillDot,
                      { backgroundColor: brandColor },
                    ]}
                  />
                  <Text style={styles.trackerPillText}>
                    {isMal ? 'MAL' : 'AniList'} · Ch.{' '}
                    {Math.floor(tr.lastChapterRead)}
                    {tr.totalChapters > 0 ? `/${tr.totalChapters}` : ''}
                  </Text>
                  {tr.pendingSync ? (
                    <Ionicons
                      name="time-outline"
                      size={12}
                      color={colors.warning}
                    />
                  ) : null}
                  {tr.isPrivateEntry ? (
                    <Ionicons
                      name="eye-off"
                      size={11}
                      color={colors.vault}
                    />
                  ) : null}
                </AnimatedPressable>
              );
            })}
          </ScrollView>
        </Animated.View>
      ) : null}

      {/* Assigned Library Category / Tag Chips (shown when in Library) */}
      {inLibrary ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.categoryChipsWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryChipsRow}
          >
            {assignedCategories.length > 0 ? (
              <>
                {assignedCategories.map((cat) => (
                  <AnimatedPressable
                    key={cat.id}
                    onPress={() => void openLibraryModal(isPrivate)}
                    pressScale={0.94}
                    haptic="selection"
                    style={[
                      styles.categoryChip,
                      isPrivate
                        ? styles.categoryChipVault
                        : styles.categoryChipNormal,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Category ${cat.name}, tap to edit`}
                  >
                    <Ionicons
                      name="pricetag"
                      size={11}
                      color={accentTint}
                    />
                    <Text
                      style={[
                        styles.categoryChipText,
                        { color: accentTint },
                      ]}
                      numberOfLines={1}
                    >
                      {cat.name}
                    </Text>
                  </AnimatedPressable>
                ))}
                <AnimatedPressable
                  onPress={() => void openLibraryModal(isPrivate)}
                  pressScale={0.94}
                  haptic="selection"
                  style={styles.categoryEditChip}
                  accessibilityRole="button"
                  accessibilityLabel="Edit library categories"
                >
                  <Ionicons
                    name="add"
                    size={13}
                    color={colors.textSecondary}
                  />
                  <Text style={styles.categoryEditChipText}>Edit Tags</Text>
                </AnimatedPressable>
              </>
            ) : (
              <AnimatedPressable
                onPress={() => void openLibraryModal(isPrivate)}
                pressScale={0.95}
                haptic="selection"
                style={styles.categoryEditChip}
                accessibilityRole="button"
                accessibilityLabel="Assign library categories or tags"
              >
                <Ionicons
                  name="pricetag-outline"
                  size={12}
                  color={accentTint}
                />
                <Text style={styles.categoryEditChipText}>
                  Default · Add Category / Tag
                </Text>
              </AnimatedPressable>
            )}
          </ScrollView>
        </Animated.View>
      ) : null}

      {/* Primary Start / Continue Reading CTA */}
      {primaryChapterTarget ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.ctaWrap}>
          <AnimatedPressable
            onPress={() =>
              openChapterInReader(
                primaryChapterTarget.chapter,
                primaryChapterTarget.initialPage,
              )
            }
            pressScale={0.975}
            haptic="light"
            style={[
              styles.primaryCta,
              isPrivate && styles.primaryCtaVault,
            ]}
            accessibilityRole="button"
            accessibilityLabel={primaryChapterTarget.label}
          >
            <Ionicons name="play" size={16} color={colors.textPrimary} />
            <Text style={styles.primaryCtaText}>
              {primaryChapterTarget.label}
            </Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* Expandable Description with Smooth Spring Layout */}
      {displayDescription.length > 0 ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.descriptionWrap}>
          <AnimatedPressable
            onPress={() => setDescExpanded((v) => !v)}
            pressScale={0.988}
            pressOpacity={0.92}
            haptic="selection"
            style={styles.descriptionSection}
            accessibilityRole="button"
            accessibilityLabel={
              descExpanded ? 'Collapse synopsis' : 'Expand synopsis'
            }
          >
            <Text
              style={styles.descriptionText}
              numberOfLines={descExpanded ? undefined : 3}
            >
              {displayDescription}
            </Text>
            <View style={styles.expandHintRow}>
              <Text style={styles.expandHint}>
                {descExpanded ? 'Show less' : 'More'}
              </Text>
              <Ionicons
                name={descExpanded ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={colors.accent}
              />
            </View>
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* Scrollable Genre Chips */}
      {displayGenres.length > 0 ? (
        <Animated.View layout={LAYOUT_SPRING}>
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
        </Animated.View>
      ) : null}

      {/* Personal Notes Preview Card (shown when user has saved notes) */}
      {storedManga?.notes ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.notesCardWrap}>
          <AnimatedPressable
            onPress={() => setNotesModalVisible(true)}
            pressScale={0.985}
            haptic="selection"
            style={styles.notesCard}
            accessibilityRole="button"
            accessibilityLabel="Edit personal notes"
          >
            <Ionicons
              name="document-text-outline"
              size={15}
              color={accentTint}
              style={styles.notesCardIcon}
            />
            <Text style={styles.notesCardText} numberOfLines={3}>
              {storedManga.notes}
            </Text>
            <Ionicons
              name="pencil-outline"
              size={14}
              color={colors.textTertiary}
            />
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* Inline Error Banner (if live refresh failed while showing cached chapters) */}
      {errorMessage ? (
        <Animated.View layout={LAYOUT_SPRING} style={styles.errorBanner}>
          <Ionicons
            name="warning-outline"
            size={16}
            color={colors.warning}
          />
          <Text style={styles.errorBannerText} numberOfLines={2}>
            {errorMessage}
          </Text>
          <AnimatedPressable
            onPress={() => void fetchLive('refresh')}
            pressScale={0.94}
            haptic="selection"
            hitSlop={layout.hitSlop}
          >
            <Text style={styles.errorRetryLink}>Retry</Text>
          </AnimatedPressable>
        </Animated.View>
      ) : null}

      {/* Chapter List Toolbar */}
      <Animated.View layout={LAYOUT_SPRING} style={styles.chaptersToolbar}>
        <View style={styles.chaptersToolbarTop}>
          <Text style={styles.chaptersCount}>
            {hasActiveFilters
              ? `${visibleChapters.length} of ${chapters.length} ${
                  chapters.length === 1 ? 'Chapter' : 'Chapters'
                }`
              : `${chapters.length} ${
                  chapters.length === 1 ? 'Chapter' : 'Chapters'
                }`}
          </Text>

          <AnimatedPressable
            onPress={() => setBatchDownloadSheetVisible(true)}
            pressScale={0.94}
            haptic="selection"
            style={[
              styles.batchDownloadPill,
              mangaDownloadStats.completedCount > 0 &&
                styles.batchDownloadPillHasDownloads,
              mangaDownloadStats.activeCount > 0 &&
                styles.batchDownloadPillActive,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Open batch download menu"
          >
            {mangaDownloadStats.activeCount > 0 ? (
              <ActivityIndicator
                size="small"
                color={accentTint}
                style={styles.downloadMiniSpinner}
              />
            ) : (
              <Ionicons
                name="download-outline"
                size={14}
                color={
                  mangaDownloadStats.completedCount > 0
                    ? colors.success
                    : colors.textSecondary
                }
              />
            )}
            <Text
              style={[
                styles.batchDownloadPillText,
                mangaDownloadStats.completedCount > 0 &&
                  styles.batchDownloadPillTextSuccess,
                mangaDownloadStats.activeCount > 0 && { color: accentTint },
              ]}
            >
              {mangaDownloadStats.activeCount > 0
                ? mangaDownloadStats.completedCount > 0
                  ? `↓ ${mangaDownloadStats.completedCount} · ${mangaDownloadStats.activeCount} active`
                  : `${mangaDownloadStats.activeCount} queued`
                : mangaDownloadStats.completedCount > 0
                  ? `↓ ${mangaDownloadStats.completedCount}`
                  : 'Download'}
            </Text>
          </AnimatedPressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          <AnimatedPressable
            onPress={() => setUnreadOnly((v) => !v)}
            pressScale={0.94}
            haptic="selection"
            style={[
              styles.toolbarPill,
              unreadOnly && styles.toolbarPillActive,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: unreadOnly }}
            accessibilityLabel="Filter unread chapters"
          >
            <Ionicons
              name={unreadOnly ? 'filter' : 'filter-outline'}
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
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => setBookmarkedOnly((v) => !v)}
            pressScale={0.94}
            haptic="selection"
            style={[
              styles.toolbarPill,
              bookmarkedOnly && styles.toolbarPillActive,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: bookmarkedOnly }}
            accessibilityLabel="Filter bookmarked chapters"
          >
            <Ionicons
              name={bookmarkedOnly ? 'bookmark' : 'bookmark-outline'}
              size={13}
              color={bookmarkedOnly ? colors.accent : colors.textSecondary}
            />
            <Text
              style={[
                styles.toolbarPillText,
                bookmarkedOnly && styles.toolbarPillTextActive,
              ]}
            >
              Bookmarked
            </Text>
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => setDownloadedOnly((v) => !v)}
            pressScale={0.94}
            haptic="selection"
            style={[
              styles.toolbarPill,
              downloadedOnly && styles.toolbarPillActive,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: downloadedOnly }}
            accessibilityLabel="Filter downloaded chapters"
          >
            <Ionicons
              name={
                downloadedOnly
                  ? 'checkmark-circle'
                  : 'arrow-down-circle-outline'
              }
              size={13}
              color={downloadedOnly ? colors.accent : colors.textSecondary}
            />
            <Text
              style={[
                styles.toolbarPillText,
                downloadedOnly && styles.toolbarPillTextActive,
              ]}
            >
              Downloaded
            </Text>
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => setHideLocked((v) => !v)}
            pressScale={0.94}
            haptic="selection"
            style={[
              styles.toolbarPill,
              hideLocked && styles.toolbarPillActive,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: hideLocked }}
            accessibilityLabel="Hide locked chapters"
          >
            <Ionicons
              name={hideLocked ? 'lock-open-outline' : 'lock-closed-outline'}
              size={13}
              color={hideLocked ? colors.accent : colors.textSecondary}
            />
            <Text
              style={[
                styles.toolbarPillText,
                hideLocked && styles.toolbarPillTextActive,
              ]}
            >
              Hide Locked
            </Text>
          </AnimatedPressable>
        </ScrollView>

        <AnimatedSegmentedControl<ChapterSortOrder>
          options={CHAPTER_SORT_OPTIONS}
          value={sortOrder}
          onChange={setSortOrder}
          accentColor={accentTint}
          size="sm"
        />
      </Animated.View>
    </View>
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <FlatList
        data={visibleChapters}
        extraData={listExtraData}
        renderItem={renderChapter}
        keyExtractor={keyExtractor}
        ListHeaderComponent={headerElement}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom:
            Math.max(insets.bottom, spacing.xl) +
            (selectionMode ? 112 : spacing.xxl),
        }}
        ItemSeparatorComponent={ChapterDivider}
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
                {hasActiveFilters
                  ? 'No chapters match active filters.'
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

      {/* Multi-Select Mode Floating Top & Bottom Bars */}
      {selectionMode ? (
        <>
          <View
            style={[
              styles.selectionTopBar,
              { paddingTop: insets.top + spacing.xs },
            ]}
          >
            <BlurView
              intensity={80}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.selectionTopBarTint} />

            <View style={styles.selectionTopBarInner}>
              <AnimatedPressable
                onPress={handleExitSelectionMode}
                hitSlop={layout.hitSlop}
                pressScale={0.92}
                haptic="selection"
                style={styles.selectionCancelBtn}
                accessibilityRole="button"
                accessibilityLabel="Cancel selection"
              >
                <Ionicons name="close" size={20} color={colors.textPrimary} />
              </AnimatedPressable>

              <Text style={styles.selectionCountText}>
                {selectedChapterIds.size} selected
              </Text>

              <View style={styles.selectionTopActions}>
                <AnimatedPressable
                  onPress={handleSelectAllVisible}
                  pressScale={0.94}
                  haptic="selection"
                  style={styles.selectionTopPill}
                  accessibilityRole="button"
                  accessibilityLabel="Select all chapters"
                >
                  <Text style={styles.selectionTopPillText}>
                    {visibleChapters.length > 0 &&
                    visibleChapters.every((ch) => selectedChapterIds.has(ch.id))
                      ? 'None'
                      : 'All'}
                  </Text>
                </AnimatedPressable>

                <AnimatedPressable
                  onPress={handleInvertSelection}
                  pressScale={0.94}
                  haptic="selection"
                  style={styles.selectionTopPill}
                  accessibilityRole="button"
                  accessibilityLabel="Invert chapter selection"
                >
                  <Text style={styles.selectionTopPillText}>Invert</Text>
                </AnimatedPressable>
              </View>
            </View>
          </View>

          <View
            style={[
              styles.selectionBottomBar,
              { bottom: Math.max(insets.bottom, spacing.md) },
            ]}
          >
            <BlurView
              intensity={85}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.selectionBottomBarTint} />

            <View style={styles.selectionBottomActions}>
              <AnimatedPressable
                onPress={() => void handleBulkMarkRead(true)}
                disabled={selectedChapterIds.size === 0}
                pressScale={0.92}
                haptic="selection"
                style={[
                  styles.selectionActionBtn,
                  selectedChapterIds.size === 0 && styles.selectionActionDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Mark selected chapters read"
              >
                <Ionicons
                  name="checkmark-done-outline"
                  size={20}
                  color={colors.textPrimary}
                />
                <Text style={styles.selectionActionLabel}>Read</Text>
              </AnimatedPressable>

              <AnimatedPressable
                onPress={() => void handleBulkMarkRead(false)}
                disabled={selectedChapterIds.size === 0}
                pressScale={0.92}
                haptic="selection"
                style={[
                  styles.selectionActionBtn,
                  selectedChapterIds.size === 0 && styles.selectionActionDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Mark selected chapters unread"
              >
                <Ionicons
                  name="eye-off-outline"
                  size={20}
                  color={colors.textPrimary}
                />
                <Text style={styles.selectionActionLabel}>Unread</Text>
              </AnimatedPressable>

              <AnimatedPressable
                onPress={() => void handleBulkToggleBookmark()}
                disabled={selectedChapterIds.size === 0}
                pressScale={0.92}
                haptic="selection"
                style={[
                  styles.selectionActionBtn,
                  selectedChapterIds.size === 0 && styles.selectionActionDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Bookmark selected chapters"
              >
                <Ionicons
                  name="bookmark-outline"
                  size={20}
                  color={colors.textPrimary}
                />
                <Text style={styles.selectionActionLabel}>Bookmark</Text>
              </AnimatedPressable>

              <AnimatedPressable
                onPress={handleBulkDownloadSelected}
                disabled={selectedChapterIds.size === 0}
                pressScale={0.92}
                haptic="light"
                style={[
                  styles.selectionActionBtn,
                  selectedChapterIds.size === 0 && styles.selectionActionDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Download selected chapters"
              >
                <Ionicons
                  name="arrow-down-circle-outline"
                  size={20}
                  color={accentTint}
                />
                <Text style={[styles.selectionActionLabel, { color: accentTint }]}>
                  Download
                </Text>
              </AnimatedPressable>
            </View>
          </View>
        </>
      ) : null}

      {/* Top-Right Glassmorphic Overflow Menu */}
      <MangaOverflowMenu
        visible={overflowMenuVisible}
        onClose={() => setOverflowMenuVisible(false)}
        anchorTop={insets.top + spacing.xs + 42}
        inLibrary={inLibrary}
        hasNotes={Boolean(storedManga?.notes?.trim())}
        accentColor={accentTint}
        onSelect={handleEnterSelectionMode}
        onShare={() => void handleShareManga()}
        onEditCategory={() => void openLibraryModal(inLibrary ? isPrivate : false)}
        onNotes={() => setNotesModalVisible(true)}
        onMigrate={() => setMigrateModalVisible(true)}
        onRefresh={() => void fetchLive('refresh')}
        onResetProgress={handleRequestResetProgress}
        onToggleLibrary={handleMenuToggleLibrary}
        onOpenWebView={handleOpenWebView}
      />

      {/* Personal Notes Modal */}
      <MangaNotesModal
        visible={notesModalVisible}
        mangaKey={mangaKey}
        mangaTitle={displayTitle}
        initialNotes={storedManga?.notes ?? ''}
        isPrivate={isPrivate}
        onEnsurePersisted={handleEnsureMangaPersisted}
        onSaved={handleNotesSaved}
        onClose={() => setNotesModalVisible(false)}
      />

      {/* Cross-Source Migration Modal */}
      <MigrateMangaModal
        visible={migrateModalVisible}
        sourceId={sourceId}
        mangaId={mangaId}
        mangaKey={mangaKey}
        title={displayTitle}
        coverUrl={displayCover || undefined}
        inLibrary={inLibrary}
        isPrivate={isPrivate}
        onClose={() => setMigrateModalVisible(false)}
      />

      {/* In-App Browser WebView Modal */}
      <MangaWebViewModal
        visible={webViewModalVisible}
        url={displayUrl || source?.baseUrl || ''}
        title={displayTitle}
        onClose={() => setWebViewModalVisible(false)}
      />

      {/* Full-Screen Pinch-to-Zoom Cover Viewer */}
      <FullScreenCoverModal
        visible={coverModalVisible}
        uri={displayCover}
        headers={imageHeaders}
        title={displayTitle}
        onClose={() => setCoverModalVisible(false)}
      />

      {/* Chapter Action Sheet (Long-Press / 3-dot Menu) */}
      <AnimatedSheet
        visible={actionSheetVisible}
        onClose={handleCloseChapterActions}
        accentBorderColor={isPrivate ? colors.vaultBorder : undefined}
      >
        {actionSheetChapter ? (
          <View style={styles.chapterSheetContent}>
            <View style={styles.chapterSheetHeader}>
              <Text style={styles.chapterSheetTitle} numberOfLines={2}>
                {actionSheetChapter.title ||
                  `Chapter ${actionSheetChapter.chapterNumber}`}
              </Text>
              <Text style={styles.chapterSheetSubtitle} numberOfLines={1}>
                Chapter {actionSheetChapter.chapterNumber}
                {formatChapterDate(actionSheetChapter)
                  ? ` · ${formatChapterDate(actionSheetChapter)}`
                  : ''}
                {actionSheetChapter.scanlator
                  ? ` · ${actionSheetChapter.scanlator}`
                  : ''}
              </Text>
            </View>

            <View style={styles.chapterSheetActions}>
              <AnimatedPressable
                onPress={() => void handleToggleChapterRead(actionSheetChapter)}
                pressScale={0.985}
                haptic="selection"
                style={styles.chapterSheetActionRow}
                accessibilityRole="button"
                accessibilityLabel={
                  actionSheetChapter.isRead
                    ? 'Mark chapter as unread'
                    : 'Mark chapter as read'
                }
              >
                <View style={styles.chapterSheetIconWrap}>
                  <Ionicons
                    name={
                      actionSheetChapter.isRead
                        ? 'eye-off-outline'
                        : 'checkmark-circle-outline'
                    }
                    size={20}
                    color={accentTint}
                  />
                </View>
                <View style={styles.chapterSheetActionTextWrap}>
                  <Text style={styles.chapterSheetActionTitle}>
                    {actionSheetChapter.isRead
                      ? 'Mark as Unread'
                      : 'Mark as Read'}
                  </Text>
                  <Text style={styles.chapterSheetActionDesc}>
                    {actionSheetChapter.isRead
                      ? 'Reset read status for this chapter'
                      : 'Mark this chapter completed'}
                  </Text>
                </View>
              </AnimatedPressable>

              <View style={styles.chapterSheetDivider} />

              <AnimatedPressable
                onPress={() =>
                  void handleMarkPreviousChaptersRead(actionSheetChapter)
                }
                pressScale={0.985}
                haptic="light"
                style={styles.chapterSheetActionRow}
                accessibilityRole="button"
                accessibilityLabel="Mark all previous chapters read"
              >
                <View style={styles.chapterSheetIconWrap}>
                  <Ionicons
                    name="checkmark-done-outline"
                    size={20}
                    color={colors.success}
                  />
                </View>
                <View style={styles.chapterSheetActionTextWrap}>
                  <Text style={styles.chapterSheetActionTitle}>
                    Mark All Previous Chapters Read
                  </Text>
                  <Text style={styles.chapterSheetActionDesc}>
                    Mark every chapter before Ch.{' '}
                    {actionSheetChapter.chapterNumber} as read
                  </Text>
                </View>
              </AnimatedPressable>

              <View style={styles.chapterSheetDivider} />

              <AnimatedPressable
                onPress={() =>
                  void handleToggleChapterBookmark(actionSheetChapter)
                }
                pressScale={0.985}
                haptic="selection"
                style={styles.chapterSheetActionRow}
                accessibilityRole="button"
                accessibilityLabel={
                  actionSheetChapter.isBookmarked
                    ? 'Remove chapter bookmark'
                    : 'Bookmark chapter'
                }
              >
                <View style={styles.chapterSheetIconWrap}>
                  <Ionicons
                    name={
                      actionSheetChapter.isBookmarked
                        ? 'bookmark'
                        : 'bookmark-outline'
                    }
                    size={20}
                    color={
                      actionSheetChapter.isBookmarked
                        ? colors.accent
                        : colors.textSecondary
                    }
                  />
                </View>
                <View style={styles.chapterSheetActionTextWrap}>
                  <Text style={styles.chapterSheetActionTitle}>
                    {actionSheetChapter.isBookmarked
                      ? 'Remove Bookmark'
                      : 'Bookmark Chapter'}
                  </Text>
                  <Text style={styles.chapterSheetActionDesc}>
                    {actionSheetChapter.isBookmarked
                      ? 'Remove this chapter from bookmarked filter'
                      : 'Pin this chapter for quick filtering'}
                  </Text>
                </View>
              </AnimatedPressable>

              {!actionSheetChapter.isLocked ? (
                <>
                  <View style={styles.chapterSheetDivider} />

                  <AnimatedPressable
                    onPress={() =>
                      handleChapterSheetDownloadAction(
                        actionSheetChapter,
                        actionSheetDownloadRecord,
                      )
                    }
                    pressScale={0.985}
                    haptic={actionSheetDownloadRecord ? 'selection' : 'light'}
                    style={styles.chapterSheetActionRow}
                    accessibilityRole="button"
                    accessibilityLabel={
                      actionSheetDownloadRecord?.status === 'completed'
                        ? 'Delete downloaded chapter'
                        : actionSheetDownloadRecord?.status === 'queued' ||
                            actionSheetDownloadRecord?.status === 'downloading'
                          ? 'Cancel chapter download'
                          : actionSheetDownloadRecord?.status === 'failed'
                            ? 'Retry chapter download'
                            : 'Download chapter'
                    }
                  >
                    <View style={styles.chapterSheetIconWrap}>
                      <Ionicons
                        name={
                          actionSheetDownloadRecord?.status === 'completed'
                            ? 'trash-outline'
                            : actionSheetDownloadRecord?.status === 'queued' ||
                                actionSheetDownloadRecord?.status ===
                                  'downloading'
                              ? 'close-circle-outline'
                              : actionSheetDownloadRecord?.status === 'failed'
                                ? 'refresh-circle-outline'
                                : 'arrow-down-circle-outline'
                        }
                        size={20}
                        color={
                          actionSheetDownloadRecord?.status === 'completed' ||
                          actionSheetDownloadRecord?.status === 'failed'
                            ? colors.danger
                            : actionSheetDownloadRecord?.status === 'queued' ||
                                actionSheetDownloadRecord?.status ===
                                  'downloading'
                              ? colors.warning
                              : accentTint
                        }
                      />
                    </View>
                    <View style={styles.chapterSheetActionTextWrap}>
                      <Text
                        style={[
                          styles.chapterSheetActionTitle,
                          actionSheetDownloadRecord?.status === 'completed' &&
                            styles.chapterSheetActionTitleDanger,
                        ]}
                      >
                        {actionSheetDownloadRecord?.status === 'completed'
                          ? 'Delete Downloaded Chapter'
                          : actionSheetDownloadRecord?.status === 'queued' ||
                              actionSheetDownloadRecord?.status ===
                                'downloading'
                            ? 'Cancel Download'
                            : actionSheetDownloadRecord?.status === 'failed'
                              ? 'Retry Download'
                              : 'Download Chapter'}
                      </Text>
                      <Text style={styles.chapterSheetActionDesc}>
                        {actionSheetDownloadRecord?.status === 'completed'
                          ? actionSheetDownloadRecord.totalBytes > 0
                            ? `Free ${formatDownloadBytes(actionSheetDownloadRecord.totalBytes)} of offline storage`
                            : 'Remove offline pages from device'
                          : actionSheetDownloadRecord?.status === 'downloading'
                            ? actionSheetDownloadRecord.pageCount > 0
                              ? `Downloading (${actionSheetDownloadRecord.downloadedPages}/${actionSheetDownloadRecord.pageCount} pages)`
                              : 'Downloading chapter pages...'
                            : actionSheetDownloadRecord?.status === 'queued'
                              ? 'Remove chapter from download queue'
                              : actionSheetDownloadRecord?.status === 'failed'
                                ? actionSheetDownloadRecord.errorMessage ||
                                  'Download failed — tap to retry'
                                : 'Save chapter pages for offline reading'}
                      </Text>
                    </View>
                  </AnimatedPressable>
                </>
              ) : null}
            </View>
          </View>
        ) : null}
      </AnimatedSheet>

      {/* Batch Download Menu Sheet */}
      <AnimatedSheet
        visible={batchDownloadSheetVisible}
        onClose={() => setBatchDownloadSheetVisible(false)}
        accentBorderColor={isPrivate ? colors.vaultBorder : undefined}
      >
        <View style={styles.chapterSheetContent}>
          <View style={styles.chapterSheetHeader}>
            <Text style={styles.chapterSheetTitle}>Download Chapters</Text>
            <Text style={styles.chapterSheetSubtitle} numberOfLines={1}>
              {mangaDownloadStats.completedCount > 0
                ? `${mangaDownloadStats.completedCount} downloaded${
                    mangaDownloadStats.totalBytes > 0
                      ? ` · ${formatDownloadBytes(mangaDownloadStats.totalBytes)}`
                      : ''
                  }`
                : 'Save chapters locally for instant offline reading'}
              {unreadDownloadableChapters.length > 0
                ? ` · ${unreadDownloadableChapters.length} unread available`
                : ''}
            </Text>
          </View>

          <View style={styles.chapterSheetActions}>
            <AnimatedPressable
              onPress={() => handleBatchDownload(1)}
              disabled={unreadDownloadableChapters.length === 0}
              pressScale={0.985}
              haptic="light"
              style={[
                styles.chapterSheetActionRow,
                unreadDownloadableChapters.length === 0 &&
                  styles.chapterSheetActionRowDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Download next unread chapter"
            >
              <View style={styles.chapterSheetIconWrap}>
                <Ionicons
                  name="arrow-down-circle-outline"
                  size={20}
                  color={
                    unreadDownloadableChapters.length > 0
                      ? accentTint
                      : colors.textMuted
                  }
                />
              </View>
              <View style={styles.chapterSheetActionTextWrap}>
                <Text style={styles.chapterSheetActionTitle}>
                  Download Next Unread Chapter
                </Text>
                <Text style={styles.chapterSheetActionDesc} numberOfLines={1}>
                  {unreadDownloadableChapters[0]
                    ? unreadDownloadableChapters[0].title ||
                      `Chapter ${unreadDownloadableChapters[0].chapterNumber}`
                    : 'No unread chapters remaining'}
                </Text>
              </View>
            </AnimatedPressable>

            <View style={styles.chapterSheetDivider} />

            <AnimatedPressable
              onPress={() => handleBatchDownload(5)}
              disabled={unreadDownloadableChapters.length === 0}
              pressScale={0.985}
              haptic="light"
              style={[
                styles.chapterSheetActionRow,
                unreadDownloadableChapters.length === 0 &&
                  styles.chapterSheetActionRowDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Download next 5 unread chapters"
            >
              <View style={styles.chapterSheetIconWrap}>
                <Ionicons
                  name="layers-outline"
                  size={20}
                  color={
                    unreadDownloadableChapters.length > 0
                      ? accentTint
                      : colors.textMuted
                  }
                />
              </View>
              <View style={styles.chapterSheetActionTextWrap}>
                <Text style={styles.chapterSheetActionTitle}>
                  Download Next 5 Unread Chapters
                </Text>
                <Text style={styles.chapterSheetActionDesc}>
                  {unreadDownloadableChapters.length > 0
                    ? `Queue ${Math.min(5, unreadDownloadableChapters.length)} unread ${
                        Math.min(5, unreadDownloadableChapters.length) === 1
                          ? 'chapter'
                          : 'chapters'
                      }`
                    : 'No unread chapters remaining'}
                </Text>
              </View>
            </AnimatedPressable>

            <View style={styles.chapterSheetDivider} />

            <AnimatedPressable
              onPress={() => handleBatchDownload(10)}
              disabled={unreadDownloadableChapters.length === 0}
              pressScale={0.985}
              haptic="light"
              style={[
                styles.chapterSheetActionRow,
                unreadDownloadableChapters.length === 0 &&
                  styles.chapterSheetActionRowDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Download next 10 unread chapters"
            >
              <View style={styles.chapterSheetIconWrap}>
                <Ionicons
                  name="albums-outline"
                  size={20}
                  color={
                    unreadDownloadableChapters.length > 0
                      ? accentTint
                      : colors.textMuted
                  }
                />
              </View>
              <View style={styles.chapterSheetActionTextWrap}>
                <Text style={styles.chapterSheetActionTitle}>
                  Download Next 10 Unread Chapters
                </Text>
                <Text style={styles.chapterSheetActionDesc}>
                  {unreadDownloadableChapters.length > 0
                    ? `Queue ${Math.min(10, unreadDownloadableChapters.length)} unread ${
                        Math.min(10, unreadDownloadableChapters.length) === 1
                          ? 'chapter'
                          : 'chapters'
                      }`
                    : 'No unread chapters remaining'}
                </Text>
              </View>
            </AnimatedPressable>

            <View style={styles.chapterSheetDivider} />

            <AnimatedPressable
              onPress={() => handleBatchDownload('all')}
              disabled={unreadDownloadableChapters.length === 0}
              pressScale={0.985}
              haptic="light"
              style={[
                styles.chapterSheetActionRow,
                unreadDownloadableChapters.length === 0 &&
                  styles.chapterSheetActionRowDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Download all unread chapters"
            >
              <View style={styles.chapterSheetIconWrap}>
                <Ionicons
                  name="cloud-download-outline"
                  size={20}
                  color={
                    unreadDownloadableChapters.length > 0
                      ? colors.success
                      : colors.textMuted
                  }
                />
              </View>
              <View style={styles.chapterSheetActionTextWrap}>
                <Text style={styles.chapterSheetActionTitle}>
                  Download All Unread Chapters
                </Text>
                <Text style={styles.chapterSheetActionDesc}>
                  {unreadDownloadableChapters.length > 0
                    ? `Queue all ${unreadDownloadableChapters.length} unlocked unread ${
                        unreadDownloadableChapters.length === 1
                          ? 'chapter'
                          : 'chapters'
                      }`
                    : 'All unlocked unread chapters already queued or downloaded'}
                </Text>
              </View>
            </AnimatedPressable>

            <View style={styles.chapterSheetDivider} />

            <AnimatedPressable
              onPress={handleOpenDownloadQueue}
              pressScale={0.985}
              haptic="selection"
              style={styles.chapterSheetActionRow}
              accessibilityRole="button"
              accessibilityLabel="View download queue"
            >
              <View style={styles.chapterSheetIconWrap}>
                <Ionicons
                  name="list-outline"
                  size={20}
                  color={colors.textSecondary}
                />
              </View>
              <View style={styles.chapterSheetActionTextWrap}>
                <Text style={styles.chapterSheetActionTitle}>
                  View Download Queue
                </Text>
                <Text style={styles.chapterSheetActionDesc}>
                  Manage active transfers and offline storage
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.textTertiary}
              />
            </AnimatedPressable>

            {mangaDownloadStats.completedCount > 0 ? (
              <>
                <View style={styles.chapterSheetDivider} />

                <AnimatedPressable
                  onPress={handleRequestDeleteAllSeriesDownloads}
                  pressScale={0.985}
                  haptic="light"
                  style={styles.chapterSheetActionRow}
                  accessibilityRole="button"
                  accessibilityLabel="Delete all downloads for this series"
                >
                  <View style={styles.chapterSheetIconWrap}>
                    <Ionicons
                      name="trash-outline"
                      size={20}
                      color={colors.danger}
                    />
                  </View>
                  <View style={styles.chapterSheetActionTextWrap}>
                    <Text
                      style={[
                        styles.chapterSheetActionTitle,
                        styles.chapterSheetActionTitleDanger,
                      ]}
                    >
                      Delete All Downloads for This Series
                    </Text>
                    <Text style={styles.chapterSheetActionDesc}>
                      Remove {mangaDownloadStats.completedCount} downloaded{' '}
                      {mangaDownloadStats.completedCount === 1
                        ? 'chapter'
                        : 'chapters'}
                      {mangaDownloadStats.totalBytes > 0
                        ? ` (${formatDownloadBytes(mangaDownloadStats.totalBytes)})`
                        : ''}
                    </Text>
                  </View>
                </AnimatedPressable>
              </>
            ) : null}
          </View>
        </View>
      </AnimatedSheet>

      {/* Mandatory Add to Library / Manage Categories Sheet */}
      <AddToLibraryModal
        visible={libraryModalVisible}
        mode={inLibrary ? 'manage' : 'add'}
        mangaTitle={displayTitle}
        mangaCoverUrl={displayCover || undefined}
        mangaImageHeaders={imageHeaders}
        initialIsPrivate={libraryModalInitialPrivate}
        isVaultUnlocked={isVaultUnlocked}
        initialCategoryIds={assignedCategoryIds}
        normalCategories={normalCategories}
        privateCategories={privateCategories}
        onCreateCategory={handleCreateCategory}
        onConfirm={handleConfirmLibrary}
        onRemove={inLibrary ? handleRemoveFromLibrary : undefined}
        onRequestUnlockVault={handleRequestUnlockVault}
        onClose={() => setLibraryModalVisible(false)}
      />

      <TrackerSheet
        visible={trackerSheetVisible}
        sourceId={sourceId}
        mangaId={mangaId}
        mangaTitle={displayTitle}
        mangaIsPrivate={isPrivate}
        localHighestChapter={localHighestChapter}
        tracks={linkedTracks}
        onTracksChanged={setLinkedTracks}
        onRequestConnectTracker={handleRequestConnectTracker}
        onClose={() => setTrackerSheetVisible(false)}
      />

      <TrackerConnectFlow
        visible={trackerSetupVisible}
        trackerId={activeSetupTracker}
        onClose={() => setTrackerSetupVisible(false)}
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
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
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
  categoryChipsWrap: {
    paddingTop: spacing.sm + 2,
  },
  categoryChipsRow: {
    paddingHorizontal: spacing.lg,
    gap: spacing.xs + 2,
    alignItems: 'center',
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
  },
  categoryChipNormal: {
    backgroundColor: colors.accentMuted,
    borderColor: 'rgba(91, 141, 239, 0.42)',
  },
  categoryChipVault: {
    backgroundColor: colors.vaultMuted,
    borderColor: colors.vaultBorder,
  },
  categoryChipText: {
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 160,
  },
  categoryEditChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  categoryEditChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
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
  descriptionWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  descriptionSection: {
    borderRadius: radii.sm,
  },
  descriptionText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  expandHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 5,
  },
  expandHint: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
    gap: spacing.sm + 2,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
  },
  chaptersToolbarTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chaptersCount: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  batchDownloadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  batchDownloadPillHasDownloads: {
    backgroundColor: colors.successMuted,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  batchDownloadPillActive: {
    backgroundColor: colors.accentMuted,
    borderColor: 'rgba(91, 141, 239, 0.42)',
  },
  batchDownloadPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  batchDownloadPillTextSuccess: {
    color: colors.success,
  },
  filterChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  toolbarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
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
  chapterRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: spacing.sm,
  },
  chapterRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    paddingVertical: 13,
    gap: spacing.md,
  },
  chapterDownloadButton: {
    minWidth: 34,
    height: 34,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterDownloadButtonProgress: {
    paddingHorizontal: 8,
    height: 28,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  chapterDownloadProgressPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  downloadMiniSpinner: {
    transform: [{ scale: 0.72 }],
  },
  chapterDownloadProgressText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chapterMoreButton: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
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
  coverModalRoot: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.96)',
  },
  coverModalCanvas: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverModalImageWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverModalImage: {
    width: '100%',
    height: '100%',
  },
  coverModalHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  coverModalTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  coverModalCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(28, 28, 34, 0.85)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterSheetContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  chapterSheetHeader: {
    gap: 4,
    paddingBottom: spacing.xs,
  },
  chapterSheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  chapterSheetSubtitle: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  chapterSheetActions: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  chapterSheetActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    gap: spacing.md,
  },
  chapterSheetActionRowDisabled: {
    opacity: 0.45,
  },
  chapterSheetIconWrap: {
    width: 34,
    height: 34,
    borderRadius: radii.sm + 2,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterSheetActionTextWrap: {
    flex: 1,
    gap: 2,
  },
  chapterSheetActionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  chapterSheetActionTitleDanger: {
    color: colors.danger,
  },
  chapterSheetActionDesc: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  chapterSheetDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: 62,
  },
  trackerPillsWrap: {
    paddingTop: spacing.sm,
  },
  trackerPillsRow: {
    paddingHorizontal: spacing.lg,
    gap: spacing.xs + 2,
    alignItems: 'center',
  },
  trackerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  trackerPillDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  trackerPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  notesCardWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  notesCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  notesCardIcon: {
    marginTop: 2,
  },
  notesCardText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  chapterRowSelected: {
    backgroundColor: 'rgba(91, 141, 239, 0.12)',
  },
  selectionCheckbox: {
    marginRight: 2,
  },
  selectionTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
    borderBottomWidth: layout.hairline,
    borderBottomColor: 'rgba(255, 255, 255, 0.12)',
  },
  selectionTopBarTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(18, 18, 22, 0.78)',
  },
  selectionTopBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  selectionCancelBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectionCountText: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  selectionTopActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  selectionTopPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  selectionTopPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  selectionBottomBar: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    borderRadius: radii.xl,
    overflow: 'hidden',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.55,
    shadowRadius: 20,
    elevation: 16,
  },
  selectionBottomBarTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(22, 22, 28, 0.84)',
  },
  selectionBottomActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.sm,
  },
  selectionActionBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  selectionActionDisabled: {
    opacity: 0.35,
  },
  selectionActionLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
