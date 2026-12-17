import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import type {
  Chapter,
  PageImage,
  ReaderBackgroundColor,
  ReadingMode,
} from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';
import { usePagePreloader } from './usePagePreloader';
import {
  WebtoonReader,
  type ChapterSummary,
  type CropBorderMode,
  type ReaderChapterChunk,
  type WebtoonReaderHandle,
} from './WebtoonReader';
import { MangaRtlReader, type MangaRtlReaderHandle } from './MangaRtlReader';
import { ReaderHud } from './ReaderHud';
import {
  ReaderSettingsSheet,
  type PreloadPageCount,
} from './ReaderSettingsSheet';
import { ReaderOverlay, type ReaderTintPreset } from './ReaderOverlay';
import { ChapterDrawerModal } from './ChapterDrawerModal';
import {
  clearReaderImageMemoryCache,
  useReaderMemoryGuard,
} from './readerMemory';

export type { ChapterSummary };

export interface ReaderContainerProps {
  /** Series title displayed in the top HUD bar */
  mangaTitle: string;
  /** Active chapter metadata */
  chapter: ChapterSummary;
  /** Ordered chapter page images */
  pages: readonly PageImage[];
  /** Optional shared HTTP headers (Referer, Cookie, User-Agent) */
  headers?: Record<string, string>;
  /** Initial 0-based page index to resume reading from (defaults to 0) */
  initialPageIndex?: number;
  /** Active reading mode (per-series override or global default) */
  readingMode: ReadingMode;
  /** Number of pages prefetched ahead (3–5, defaults to 4) */
  preloadCount?: number;
  /** Auto-transition to next chapter at end of strip/pages (defaults to true) */
  autoNextChapter?: boolean;
  /** Enable true continuous multi-chapter webtoon streaming (defaults to true) */
  continuousScroll?: boolean;
  /** Ordered stream of loaded chapter chunks for continuous webtoon mode */
  chaptersStream?: readonly ReaderChapterChunk[];
  /** True while next chapter is being preloaded in continuous mode */
  isPreloadingNextChapter?: boolean;
  /** Full chapter list for the in-reader Chapters drawer */
  chapters?: readonly Chapter[];
  /** Extra-dim AMOLED overlay opacity 0..0.75 (defaults to 0) */
  dimLevel?: number;
  /** Pure-JS color tint overlay preset (defaults to 'none') */
  tintPreset?: ReaderTintPreset;
  /** Webtoon auto-scroll enabled (defaults to false) */
  autoScrollEnabled?: boolean;
  /** Webtoon auto-scroll speed on a 1..10 scale (defaults to 3) */
  autoScrollSpeed?: number;
  /** Show subtle floating page badge while HUD is hidden (defaults to true) */
  showPageNumber?: boolean;
  /** Enable tap zones for scrolling/paging (defaults to true) */
  tapZonesEnabled?: boolean;
  /** Reader canvas background preset (defaults to 'black') */
  backgroundColor?: ReaderBackgroundColor;
  /** Horizontal side padding in Webtoon mode (defaults to 0) */
  webtoonSidePadding?: number;
  /** Vertical gap between panels in Webtoon mode (defaults to 0) */
  webtoonGap?: number;
  /** Border crop & seamless webtoon stitch mode (defaults to 'seamless') */
  cropBorders?: CropBorderMode;
  /** Previous chapter summary (null/undefined if first chapter) */
  prevChapter?: ChapterSummary | null;
  /** Next chapter summary (null/undefined if latest chapter) */
  nextChapter?: ChapterSummary | null;
  /** True while fetching initial chapter pages */
  isLoadingPages?: boolean;
  /** True while fetching the next chapter during transition */
  isLoadingNextChapter?: boolean;
  /** Optional error message if chapter loading failed */
  errorMessage?: string | null;
  onRetryLoad?: () => void;
  onBack: () => void;
  /** Fired whenever the user navigates to a new page (0-based pageIndex) */
  onPageChange?: (pageIndex: number, totalPages: number) => void;
  /** Fired at >= 72% (or last 4 pages) of the last loaded chunk in continuous mode */
  onPreloadNextChapter?: () => void;
  /** Fired as the user scrolls across chapter dividers/pages in continuous mode */
  onActiveChapterChange?: (
    chapter: ChapterSummary,
    pageIndex: number,
    totalPagesInChapter: number
  ) => void;
  /** Fired when the user picks a chapter from the in-reader ChapterDrawerModal */
  onSelectChapter?: (chapter: Chapter) => void;
  onRequestNextChapter?: () => void;
  onRequestPrevChapter?: () => void;
  onChangeReadingMode?: (mode: ReadingMode) => void;
  onChangePreloadCount?: (count: PreloadPageCount) => void;
  onChangeAutoNextChapter?: (enabled: boolean) => void;
  onChangeShowPageNumber?: (enabled: boolean) => void;
  onChangeTapZonesEnabled?: (enabled: boolean) => void;
  onChangeContinuousScroll?: (enabled: boolean) => void;
  onChangeDimLevel?: (level: number) => void;
  onChangeTintPreset?: (preset: ReaderTintPreset) => void;
  onChangeAutoScrollEnabled?: (enabled: boolean) => void;
  onChangeAutoScrollSpeed?: (speed: number) => void;
  onChangeCropBorders?: (mode: CropBorderMode) => void;
}

function resolveBackgroundHex(preset: ReaderBackgroundColor): string {
  switch (preset) {
    case 'dark_gray':
      return colors.readerDarkGray;
    case 'sepia':
      return colors.readerSepia;
    case 'black':
    default:
      return colors.readerBlack;
  }
}

function formatChapterLabel(
  chapter: ChapterSummary | null | undefined
): string | null {
  if (!chapter) {
    return null;
  }
  const trimmedTitle = chapter.title?.trim() ?? '';
  if (trimmedTitle.length > 0) {
    const hasNumber = /\bch(\.|apter)?\s*\d/i.test(trimmedTitle);
    if (hasNumber || !Number.isFinite(chapter.chapterNumber)) {
      return trimmedTitle;
    }
    return `Ch. ${chapter.chapterNumber} · ${trimmedTitle}`;
  }
  if (Number.isFinite(chapter.chapterNumber)) {
    return `Chapter ${chapter.chapterNumber}`;
  }
  return 'Chapter';
}

export const ReaderContainer: React.FC<ReaderContainerProps> = ({
  mangaTitle,
  chapter,
  pages,
  headers,
  initialPageIndex = 0,
  readingMode,
  preloadCount = 4,
  autoNextChapter = true,
  continuousScroll = true,
  chaptersStream,
  isPreloadingNextChapter = false,
  chapters,
  dimLevel = 0,
  tintPreset = 'none',
  autoScrollEnabled = false,
  autoScrollSpeed = 3,
  showPageNumber = true,
  tapZonesEnabled = true,
  backgroundColor = 'black',
  webtoonSidePadding = 0,
  webtoonGap = 0,
  cropBorders = 'seamless',
  prevChapter,
  nextChapter,
  isLoadingPages = false,
  isLoadingNextChapter = false,
  errorMessage = null,
  onRetryLoad,
  onBack,
  onPageChange,
  onPreloadNextChapter,
  onActiveChapterChange,
  onSelectChapter,
  onRequestNextChapter,
  onRequestPrevChapter,
  onChangeReadingMode,
  onChangePreloadCount,
  onChangeAutoNextChapter,
  onChangeShowPageNumber,
  onChangeTapZonesEnabled,
  onChangeContinuousScroll,
  onChangeDimLevel,
  onChangeTintPreset,
  onChangeAutoScrollEnabled,
  onChangeAutoScrollSpeed,
  onChangeCropBorders,
}) => {
  // Local state mirrors props so settings stay responsive even if optional handlers are omitted
  const [localReadingMode, setLocalReadingMode] =
    useState<ReadingMode>(readingMode);
  const [localPreloadCount, setLocalPreloadCount] =
    useState<number>(preloadCount);
  const [localAutoNext, setLocalAutoNext] = useState<boolean>(autoNextChapter);
  const [localShowPageNum, setLocalShowPageNum] =
    useState<boolean>(showPageNumber);
  const [localTapZones, setLocalTapZones] = useState<boolean>(tapZonesEnabled);
  const [localContinuousScroll, setLocalContinuousScroll] =
    useState<boolean>(continuousScroll);
  const [localDimLevel, setLocalDimLevel] = useState<number>(dimLevel);
  const [localTintPreset, setLocalTintPreset] =
    useState<ReaderTintPreset>(tintPreset);
  const [localAutoScrollEnabled, setLocalAutoScrollEnabled] =
    useState<boolean>(autoScrollEnabled);
  const [localAutoScrollSpeed, setLocalAutoScrollSpeed] =
    useState<number>(autoScrollSpeed);
  const [localCropBorders, setLocalCropBorders] =
    useState<CropBorderMode>(cropBorders);

  useEffect(() => {
    setLocalReadingMode(readingMode);
  }, [readingMode]);

  useEffect(() => {
    setLocalPreloadCount(preloadCount);
  }, [preloadCount]);

  useEffect(() => {
    setLocalAutoNext(autoNextChapter);
  }, [autoNextChapter]);

  useEffect(() => {
    setLocalShowPageNum(showPageNumber);
  }, [showPageNumber]);

  useEffect(() => {
    setLocalTapZones(tapZonesEnabled);
  }, [tapZonesEnabled]);

  useEffect(() => {
    setLocalContinuousScroll(continuousScroll);
  }, [continuousScroll]);

  useEffect(() => {
    setLocalDimLevel(dimLevel);
  }, [dimLevel]);

  useEffect(() => {
    setLocalTintPreset(tintPreset);
  }, [tintPreset]);

  useEffect(() => {
    setLocalAutoScrollEnabled(autoScrollEnabled);
  }, [autoScrollEnabled]);

  useEffect(() => {
    setLocalAutoScrollSpeed(autoScrollSpeed);
  }, [autoScrollSpeed]);

  useEffect(() => {
    setLocalCropBorders(cropBorders);
  }, [cropBorders]);

  const [hudVisible, setHudVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chapterDrawerOpen, setChapterDrawerOpen] = useState(false);

  const isContinuousWebtoon = Boolean(
    localReadingMode === 'webtoon' &&
      localContinuousScroll &&
      chaptersStream &&
      chaptersStream.length > 0
  );

  const streamRootChapterId = chaptersStream?.[0]?.chapter.id ?? null;

  const [streamActiveChapter, setStreamActiveChapter] =
    useState<ChapterSummary | null>(null);
  const [streamTotalPages, setStreamTotalPages] = useState<number | null>(null);

  // Reset active stream override whenever the stream root changes
  useEffect(() => {
    setStreamActiveChapter(null);
    setStreamTotalPages(null);
  }, [streamRootChapterId]);

  const displayedChapter =
    isContinuousWebtoon && streamActiveChapter ? streamActiveChapter : chapter;
  const displayedTotalPages =
    isContinuousWebtoon && streamTotalPages !== null
      ? streamTotalPages
      : pages.length;

  const clampedInitialPage =
    pages.length > 0
      ? Math.max(0, Math.min(pages.length - 1, initialPageIndex))
      : Math.max(0, initialPageIndex);

  const [currentPage, setCurrentPage] = useState(clampedInitialPage);
  // Seed page paired with its chapter.id so chapter transitions never mount with a stale page index
  const [seedState, setSeedState] = useState<{
    chapterId: string;
    page: number;
  }>({ chapterId: chapter.id, page: clampedInitialPage });

  const effectiveSeedPage =
    seedState.chapterId === chapter.id ? seedState.page : clampedInitialPage;

  const webtoonRef = useRef<WebtoonReaderHandle>(null);
  const mangaRef = useRef<MangaRtlReaderHandle>(null);
  const lastChapterIdRef = useRef<string>(chapter.id);

  // Reset position cleanly when transitioning to another chapter (unless seamlessly scrolling inside the same continuous stream)
  useEffect(() => {
    if (lastChapterIdRef.current !== chapter.id) {
      lastChapterIdRef.current = chapter.id;
      const inCurrentStream =
        isContinuousWebtoon &&
        Boolean(chaptersStream?.some((chunk) => chunk.chapter.id === chapter.id));

      if (!inCurrentStream) {
        const nextSeed = Math.max(0, initialPageIndex);
        setCurrentPage(nextSeed);
        setSeedState({ chapterId: chapter.id, page: nextSeed });
        setHudVisible(false);
      }
    }
  }, [chapter.id, initialPageIndex, isContinuousWebtoon, chaptersStream]);

  // Keep HUD visible if loading or error with zero pages so the user can always tap Back
  const effectiveHudVisible =
    hudVisible ||
    ((isLoadingPages || Boolean(errorMessage)) &&
      pages.length === 0 &&
      (!chaptersStream || chaptersStream.length === 0));

  // Resolve active chunk pages/headers for proactive 3–5 page ahead prefetching
  const activePreloadChunk = useMemo(() => {
    if (isContinuousWebtoon && chaptersStream && chaptersStream.length > 0) {
      const match = chaptersStream.find(
        (c) => c.chapter.id === displayedChapter.id
      );
      if (match) {
        return {
          pages: match.pages,
          headers: match.headers ?? headers,
        };
      }
      return {
        pages: chaptersStream[0].pages,
        headers: chaptersStream[0].headers ?? headers,
      };
    }
    return { pages, headers };
  }, [isContinuousWebtoon, chaptersStream, displayedChapter.id, pages, headers]);

  const { clearPrefetchCache } = usePagePreloader({
    pages: activePreloadChunk.pages,
    currentIndex: currentPage,
    headers: activePreloadChunk.headers,
    preloadCount: localPreloadCount,
    enabled: !isLoadingPages && activePreloadChunk.pages.length > 0,
  });

  const isAppActive = useReaderMemoryGuard(
    displayedChapter.id,
    clearPrefetchCache
  );

  const bgHex = useMemo(
    () => resolveBackgroundHex(backgroundColor),
    [backgroundColor]
  );

  const chapterLabel = useMemo(
    () => formatChapterLabel(displayedChapter) ?? 'Chapter',
    [displayedChapter]
  );

  const nextChapterLabel = useMemo(
    () => formatChapterLabel(nextChapter),
    [nextChapter]
  );

  const prevChapterLabel = useMemo(
    () => formatChapterLabel(prevChapter),
    [prevChapter]
  );

  const hasNextChapter = Boolean(
    nextChapter && (onRequestNextChapter || onPreloadNextChapter)
  );
  const hasPrevChapter = Boolean(prevChapter && onRequestPrevChapter);
  const hasChaptersDrawer = Boolean(
    chapters && chapters.length > 0 && onSelectChapter
  );

  const handlePageChange = useCallback(
    (pageIndex: number) => {
      setCurrentPage(pageIndex);
      if (!isContinuousWebtoon) {
        onPageChange?.(pageIndex, pages.length);
      }
    },
    [isContinuousWebtoon, onPageChange, pages.length]
  );

  const handleActiveChapterChange = useCallback(
    (
      activeChapter: ChapterSummary,
      pageIndex: number,
      totalPagesInChapter: number
    ) => {
      setStreamActiveChapter(activeChapter);
      setStreamTotalPages(totalPagesInChapter);
      setCurrentPage(pageIndex);
      onActiveChapterChange?.(activeChapter, pageIndex, totalPagesInChapter);
      onPageChange?.(pageIndex, totalPagesInChapter);
    },
    [onActiveChapterChange, onPageChange]
  );

  const handleToggleHud = useCallback(() => {
    setHudVisible((prev) => !prev);
  }, []);

  const handleSeekPage = useCallback(
    (pageIndex: number) => {
      if (displayedTotalPages === 0) {
        return;
      }
      const clamped = Math.max(
        0,
        Math.min(displayedTotalPages - 1, pageIndex)
      );
      setCurrentPage(clamped);
      onPageChange?.(clamped, displayedTotalPages);
      if (localReadingMode === 'webtoon') {
        webtoonRef.current?.scrollToPage(clamped, false);
      } else {
        mangaRef.current?.scrollToPage(clamped, false);
      }
    },
    [displayedTotalPages, localReadingMode, onPageChange]
  );

  const handleChangeReadingMode = useCallback(
    (nextMode: ReadingMode) => {
      if (nextMode === localReadingMode) {
        return;
      }
      // Preserve current page when switching between Webtoon and Manga RTL mid-chapter
      setSeedState({ chapterId: displayedChapter.id, page: currentPage });
      clearReaderImageMemoryCache();
      if (nextMode !== 'webtoon' && localAutoScrollEnabled) {
        setLocalAutoScrollEnabled(false);
        onChangeAutoScrollEnabled?.(false);
      }
      setLocalReadingMode(nextMode);
      onChangeReadingMode?.(nextMode);
    },
    [
      localReadingMode,
      displayedChapter.id,
      currentPage,
      localAutoScrollEnabled,
      onChangeAutoScrollEnabled,
      onChangeReadingMode,
    ]
  );

  const handleToggleReadingMode = useCallback(() => {
    const nextMode: ReadingMode =
      localReadingMode === 'webtoon' ? 'manga_rtl' : 'webtoon';
    handleChangeReadingMode(nextMode);
  }, [localReadingMode, handleChangeReadingMode]);

  const handleChangePreloadCount = useCallback(
    (count: PreloadPageCount) => {
      setLocalPreloadCount(count);
      onChangePreloadCount?.(count);
    },
    [onChangePreloadCount]
  );

  const handleChangeAutoNext = useCallback(
    (enabled: boolean) => {
      setLocalAutoNext(enabled);
      onChangeAutoNextChapter?.(enabled);
    },
    [onChangeAutoNextChapter]
  );

  const handleChangeShowPageNum = useCallback(
    (enabled: boolean) => {
      setLocalShowPageNum(enabled);
      onChangeShowPageNumber?.(enabled);
    },
    [onChangeShowPageNumber]
  );

  const handleChangeTapZones = useCallback(
    (enabled: boolean) => {
      setLocalTapZones(enabled);
      onChangeTapZonesEnabled?.(enabled);
    },
    [onChangeTapZonesEnabled]
  );

  const handleChangeContinuousScroll = useCallback(
    (enabled: boolean) => {
      // Preserve current page when toggling continuous scroll (which remounts WebtoonReader)
      setSeedState({ chapterId: displayedChapter.id, page: currentPage });
      setLocalContinuousScroll(enabled);
      onChangeContinuousScroll?.(enabled);
    },
    [displayedChapter.id, currentPage, onChangeContinuousScroll]
  );

  const handleChangeDimLevel = useCallback(
    (level: number) => {
      const clamped = Math.max(0, Math.min(0.75, level));
      setLocalDimLevel(clamped);
      onChangeDimLevel?.(clamped);
    },
    [onChangeDimLevel]
  );

  const handleChangeTintPreset = useCallback(
    (preset: ReaderTintPreset) => {
      setLocalTintPreset(preset);
      onChangeTintPreset?.(preset);
    },
    [onChangeTintPreset]
  );

  const handleChangeAutoScrollEnabled = useCallback(
    (enabled: boolean) => {
      setLocalAutoScrollEnabled(enabled);
      onChangeAutoScrollEnabled?.(enabled);
    },
    [onChangeAutoScrollEnabled]
  );

  const handleToggleAutoScroll = useCallback(() => {
    handleChangeAutoScrollEnabled(!localAutoScrollEnabled);
  }, [localAutoScrollEnabled, handleChangeAutoScrollEnabled]);

  const handleChangeAutoScrollSpeed = useCallback(
    (speed: number) => {
      const clamped = Math.max(1, Math.min(10, Math.round(speed)));
      setLocalAutoScrollSpeed(clamped);
      onChangeAutoScrollSpeed?.(clamped);
    },
    [onChangeAutoScrollSpeed]
  );

  const handleChangeCropBorders = useCallback(
    (mode: CropBorderMode) => {
      setLocalCropBorders(mode);
      onChangeCropBorders?.(mode);
    },
    [onChangeCropBorders]
  );

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  const handleOpenChapters = useCallback(() => {
    setChapterDrawerOpen(true);
  }, []);

  const handleCloseChapters = useCallback(() => {
    setChapterDrawerOpen(false);
  }, []);

  const handleSelectChapterFromDrawer = useCallback(
    (selected: Chapter) => {
      if (localAutoScrollEnabled) {
        setLocalAutoScrollEnabled(false);
        onChangeAutoScrollEnabled?.(false);
      }
      onSelectChapter?.(selected);
    },
    [localAutoScrollEnabled, onChangeAutoScrollEnabled, onSelectChapter]
  );

  const handlePrevChapter = useCallback(() => {
    if (hasPrevChapter) {
      onRequestPrevChapter?.();
    }
  }, [hasPrevChapter, onRequestPrevChapter]);

  const handleNextChapter = useCallback(() => {
    if (hasNextChapter) {
      onRequestNextChapter?.();
    }
  }, [hasNextChapter, onRequestNextChapter]);

  const webtoonKey = isContinuousWebtoon
    ? `webtoon:stream:${streamRootChapterId ?? chapter.id}`
    : `webtoon:${chapter.id}`;

  const hasAnyPages =
    pages.length > 0 || Boolean(chaptersStream && chaptersStream.length > 0);

  return (
    <View style={[styles.root, { backgroundColor: bgHex }]}>
      <StatusBar
        style="light"
        hidden={!effectiveHudVisible}
        animated
        hideTransitionAnimation="fade"
      />

      {/* Main Reader Canvas */}
      {isLoadingPages && !hasAnyPages ? (
        <Pressable
          style={styles.centerState}
          onPress={handleToggleHud}
        >
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.stateTitle}>Loading {chapterLabel}...</Text>
        </Pressable>
      ) : errorMessage && !hasAnyPages ? (
        <View style={styles.centerState}>
          <Ionicons
            name="alert-circle-outline"
            size={40}
            color={colors.danger}
          />
          <Text style={styles.stateTitle}>Unable to load chapter</Text>
          <Text style={styles.stateSubtitle}>{errorMessage}</Text>
          {onRetryLoad ? (
            <Pressable
              onPress={onRetryLoad}
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Retry loading chapter"
            >
              <Ionicons name="refresh" size={16} color={colors.textPrimary} />
              <Text style={styles.retryButtonText}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : localReadingMode === 'webtoon' ? (
        <WebtoonReader
          key={webtoonKey}
          ref={webtoonRef}
          pages={pages}
          initialPageIndex={effectiveSeedPage}
          headers={headers}
          chapterLabel={chapterLabel}
          nextChapterLabel={nextChapterLabel}
          hasNextChapter={hasNextChapter}
          hasPrevChapter={hasPrevChapter}
          autoNextChapter={localAutoNext}
          continuousScroll={localContinuousScroll}
          chaptersStream={chaptersStream}
          isPreloadingNextChapter={isPreloadingNextChapter}
          onPreloadNextChapter={onPreloadNextChapter}
          onActiveChapterChange={handleActiveChapterChange}
          autoScrollEnabled={localAutoScrollEnabled}
          autoScrollSpeed={localAutoScrollSpeed}
          onAutoScrollChange={handleChangeAutoScrollEnabled}
          onAutoScrollSpeedChange={handleChangeAutoScrollSpeed}
          tapZonesEnabled={localTapZones}
          backgroundColor={bgHex}
          sidePadding={webtoonSidePadding}
          panelGap={webtoonGap}
          cropBorders={localCropBorders}
          isLoadingNextChapter={isLoadingNextChapter}
          isAppActive={isAppActive}
          onPageChange={handlePageChange}
          onToggleHud={handleToggleHud}
          onRequestNextChapter={onRequestNextChapter}
          onRequestPrevChapter={onRequestPrevChapter}
        />
      ) : (
        <MangaRtlReader
          key={`manga_rtl:${chapter.id}`}
          ref={mangaRef}
          pages={pages}
          initialPageIndex={effectiveSeedPage}
          headers={headers}
          chapterLabel={chapterLabel}
          nextChapterLabel={nextChapterLabel}
          prevChapterLabel={prevChapterLabel}
          hasNextChapter={hasNextChapter}
          hasPrevChapter={hasPrevChapter}
          autoNextChapter={localAutoNext}
          tapZonesEnabled={localTapZones}
          backgroundColor={bgHex}
          cropBorders={localCropBorders}
          isLoadingNextChapter={isLoadingNextChapter}
          isAppActive={isAppActive}
          onPageChange={handlePageChange}
          onToggleHud={handleToggleHud}
          onRequestNextChapter={onRequestNextChapter}
          onRequestPrevChapter={onRequestPrevChapter}
        />
      )}

      {/* Pure-JS AMOLED Extra-Dim & Color Tint Overlay (above pages, below HUD) */}
      <ReaderOverlay dimLevel={localDimLevel} tintPreset={localTintPreset} />

      {/* Animated HUD Overlay */}
      <ReaderHud
        visible={effectiveHudVisible}
        mangaTitle={mangaTitle}
        chapterTitle={chapterLabel}
        currentPage={currentPage}
        totalPages={displayedTotalPages}
        readingMode={localReadingMode}
        showPageNumber={localShowPageNum}
        hasPrevChapter={hasPrevChapter}
        hasNextChapter={hasNextChapter}
        autoScrollEnabled={localAutoScrollEnabled}
        onBack={onBack}
        onToggleReadingMode={handleToggleReadingMode}
        onOpenSettings={handleOpenSettings}
        onOpenChapters={hasChaptersDrawer ? handleOpenChapters : undefined}
        onToggleAutoScroll={
          localReadingMode === 'webtoon' ? handleToggleAutoScroll : undefined
        }
        onSeekPage={handleSeekPage}
        onPrevChapter={handlePrevChapter}
        onNextChapter={handleNextChapter}
      />

      {/* Komikku-style In-Reader Chapter List Drawer */}
      <ChapterDrawerModal
        visible={chapterDrawerOpen}
        chapters={chapters ?? []}
        currentChapterId={displayedChapter.id}
        onSelectChapter={handleSelectChapterFromDrawer}
        onClose={handleCloseChapters}
      />

      {/* iOS AMOLED Reader Settings Sheet */}
      <ReaderSettingsSheet
        visible={settingsOpen}
        readingMode={localReadingMode}
        preloadCount={localPreloadCount}
        autoNextChapter={localAutoNext}
        showPageNumber={localShowPageNum}
        tapZonesEnabled={localTapZones}
        continuousScroll={localContinuousScroll}
        dimLevel={localDimLevel}
        tintPreset={localTintPreset}
        autoScrollEnabled={localAutoScrollEnabled}
        autoScrollSpeed={localAutoScrollSpeed}
        cropBorders={localCropBorders}
        onClose={handleCloseSettings}
        onChangeReadingMode={handleChangeReadingMode}
        onChangePreloadCount={handleChangePreloadCount}
        onChangeAutoNextChapter={handleChangeAutoNext}
        onChangeShowPageNumber={handleChangeShowPageNum}
        onChangeTapZonesEnabled={handleChangeTapZones}
        onChangeContinuousScroll={handleChangeContinuousScroll}
        onChangeDimLevel={handleChangeDimLevel}
        onChangeTintPreset={handleChangeTintPreset}
        onChangeAutoScrollEnabled={handleChangeAutoScrollEnabled}
        onChangeAutoScrollSpeed={handleChangeAutoScrollSpeed}
        onChangeCropBorders={handleChangeCropBorders}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.sm,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  stateSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  retryButton: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: 10,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  retryButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.72,
  },
});
