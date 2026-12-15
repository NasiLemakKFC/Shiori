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
import { WebtoonReader, type WebtoonReaderHandle } from './WebtoonReader';
import { MangaRtlReader, type MangaRtlReaderHandle } from './MangaRtlReader';
import { ReaderHud } from './ReaderHud';
import {
  ReaderSettingsSheet,
  type PreloadPageCount,
} from './ReaderSettingsSheet';

export type ChapterSummary = Pick<Chapter, 'id' | 'title' | 'chapterNumber'>;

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
  onRequestNextChapter?: () => void;
  onRequestPrevChapter?: () => void;
  onChangeReadingMode?: (mode: ReadingMode) => void;
  onChangePreloadCount?: (count: PreloadPageCount) => void;
  onChangeAutoNextChapter?: (enabled: boolean) => void;
  onChangeShowPageNumber?: (enabled: boolean) => void;
  onChangeTapZonesEnabled?: (enabled: boolean) => void;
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
  showPageNumber = true,
  tapZonesEnabled = true,
  backgroundColor = 'black',
  webtoonSidePadding = 0,
  webtoonGap = 0,
  prevChapter,
  nextChapter,
  isLoadingPages = false,
  isLoadingNextChapter = false,
  errorMessage = null,
  onRetryLoad,
  onBack,
  onPageChange,
  onRequestNextChapter,
  onRequestPrevChapter,
  onChangeReadingMode,
  onChangePreloadCount,
  onChangeAutoNextChapter,
  onChangeShowPageNumber,
  onChangeTapZonesEnabled,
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

  const [hudVisible, setHudVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  // Reset position cleanly when transitioning to another chapter
  useEffect(() => {
    if (lastChapterIdRef.current !== chapter.id) {
      lastChapterIdRef.current = chapter.id;
      const nextSeed = Math.max(0, initialPageIndex);
      setCurrentPage(nextSeed);
      setSeedState({ chapterId: chapter.id, page: nextSeed });
      setHudVisible(false);
    }
  }, [chapter.id, initialPageIndex]);

  // Keep HUD visible if loading or error with zero pages so the user can always tap Back
  const effectiveHudVisible =
    hudVisible || ((isLoadingPages || Boolean(errorMessage)) && pages.length === 0);

  // Proactive 3–5 page ahead prefetching via expo-image
  usePagePreloader({
    pages,
    currentIndex: currentPage,
    headers,
    preloadCount: localPreloadCount,
    enabled: !isLoadingPages && pages.length > 0,
  });

  const bgHex = useMemo(
    () => resolveBackgroundHex(backgroundColor),
    [backgroundColor]
  );

  const chapterLabel = useMemo(
    () => formatChapterLabel(chapter) ?? 'Chapter',
    [chapter]
  );

  const nextChapterLabel = useMemo(
    () => formatChapterLabel(nextChapter),
    [nextChapter]
  );

  const prevChapterLabel = useMemo(
    () => formatChapterLabel(prevChapter),
    [prevChapter]
  );

  const hasNextChapter = Boolean(nextChapter && onRequestNextChapter);
  const hasPrevChapter = Boolean(prevChapter && onRequestPrevChapter);

  const handlePageChange = useCallback(
    (pageIndex: number) => {
      setCurrentPage(pageIndex);
      onPageChange?.(pageIndex, pages.length);
    },
    [onPageChange, pages.length]
  );

  const handleToggleHud = useCallback(() => {
    setHudVisible((prev) => !prev);
  }, []);

  const handleSeekPage = useCallback(
    (pageIndex: number) => {
      if (pages.length === 0) {
        return;
      }
      const clamped = Math.max(0, Math.min(pages.length - 1, pageIndex));
      setCurrentPage(clamped);
      onPageChange?.(clamped, pages.length);
      if (localReadingMode === 'webtoon') {
        webtoonRef.current?.scrollToPage(clamped, false);
      } else {
        mangaRef.current?.scrollToPage(clamped, false);
      }
    },
    [pages.length, localReadingMode, onPageChange]
  );

  const handleChangeReadingMode = useCallback(
    (nextMode: ReadingMode) => {
      if (nextMode === localReadingMode) {
        return;
      }
      // Preserve current page when switching between Webtoon and Manga RTL mid-chapter
      setSeedState({ chapterId: chapter.id, page: currentPage });
      setLocalReadingMode(nextMode);
      onChangeReadingMode?.(nextMode);
    },
    [localReadingMode, chapter.id, currentPage, onChangeReadingMode]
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

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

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

  return (
    <View style={[styles.root, { backgroundColor: bgHex }]}>
      <StatusBar
        style="light"
        hidden={!effectiveHudVisible}
        animated
        hideTransitionAnimation="fade"
      />

      {/* Main Reader Canvas */}
      {isLoadingPages && pages.length === 0 ? (
        <Pressable
          style={styles.centerState}
          onPress={handleToggleHud}
        >
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.stateTitle}>Loading {chapterLabel}...</Text>
        </Pressable>
      ) : errorMessage && pages.length === 0 ? (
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
          key={`webtoon:${chapter.id}`}
          ref={webtoonRef}
          pages={pages}
          initialPageIndex={effectiveSeedPage}
          headers={headers}
          chapterLabel={chapterLabel}
          nextChapterLabel={nextChapterLabel}
          hasNextChapter={hasNextChapter}
          hasPrevChapter={hasPrevChapter}
          autoNextChapter={localAutoNext}
          tapZonesEnabled={localTapZones}
          backgroundColor={bgHex}
          sidePadding={webtoonSidePadding}
          panelGap={webtoonGap}
          isLoadingNextChapter={isLoadingNextChapter}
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
          isLoadingNextChapter={isLoadingNextChapter}
          onPageChange={handlePageChange}
          onToggleHud={handleToggleHud}
          onRequestNextChapter={onRequestNextChapter}
          onRequestPrevChapter={onRequestPrevChapter}
        />
      )}

      {/* Animated HUD Overlay */}
      <ReaderHud
        visible={effectiveHudVisible}
        mangaTitle={mangaTitle}
        chapterTitle={chapterLabel}
        currentPage={currentPage}
        totalPages={pages.length}
        readingMode={localReadingMode}
        showPageNumber={localShowPageNum}
        hasPrevChapter={hasPrevChapter}
        hasNextChapter={hasNextChapter}
        onBack={onBack}
        onToggleReadingMode={handleToggleReadingMode}
        onOpenSettings={handleOpenSettings}
        onSeekPage={handleSeekPage}
        onPrevChapter={handlePrevChapter}
        onNextChapter={handleNextChapter}
      />

      {/* iOS AMOLED Reader Settings Sheet */}
      <ReaderSettingsSheet
        visible={settingsOpen}
        readingMode={localReadingMode}
        preloadCount={localPreloadCount}
        autoNextChapter={localAutoNext}
        showPageNumber={localShowPageNum}
        tapZonesEnabled={localTapZones}
        onClose={handleCloseSettings}
        onChangeReadingMode={handleChangeReadingMode}
        onChangePreloadCount={handleChangePreloadCount}
        onChangeAutoNextChapter={handleChangeAutoNext}
        onChangeShowPageNumber={handleChangeShowPageNum}
        onChangeTapZonesEnabled={handleChangeTapZones}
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
