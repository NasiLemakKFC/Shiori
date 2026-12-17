import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  type FlatListProps,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image, type ImageLoadEventData } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Chapter, PageImage } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';
import {
  isDefinitelyStaticImageUrl,
  isLikelyAnimatedImageUrl,
  markAnimatedImageUrl,
} from './readerMemory';

export type ChapterSummary = Pick<Chapter, 'id' | 'title' | 'chapterNumber'>;

export type CropBorderMode = 'off' | 'seamless' | 'strong';

export interface ReaderChapterChunk {
  chapter: ChapterSummary;
  pages: readonly PageImage[];
  headers?: Record<string, string>;
}

const DEFAULT_PANEL_ASPECT_RATIO = 1.45;
const SEAMLESS_VERTICAL_CROP_PX = 2;
const STRONG_HORIZONTAL_SCALE = 1.07;
const STRONG_VERTICAL_CROP_PX = 3;
const MIN_ZOOM = 1;
const MAX_ZOOM = 2.5;
const DOUBLE_TAP_ZOOM = 2;
const OVERSCROLL_TRIGGER_PX = 64;
const MAX_CACHED_RATIOS = 1000;
const MIN_AUTO_SCROLL_SPEED = 1;
const MAX_AUTO_SCROLL_SPEED = 10;

/**
 * Module-level aspect ratio cache keyed by image URL (height / width).
 * Prevents any vertical layout jump when scrolling back over previously loaded panels.
 */
const aspectRatioCache = new Map<string, number>();

function cacheAspectRatio(url: string, ratio: number): void {
  if (aspectRatioCache.size >= MAX_CACHED_RATIOS && !aspectRatioCache.has(url)) {
    const oldestKey = aspectRatioCache.keys().next().value;
    if (oldestKey !== undefined) {
      aspectRatioCache.delete(oldestKey);
    }
  }
  aspectRatioCache.set(url, ratio);
}

function getInitialRatio(page: PageImage): number {
  if (
    typeof page.width === 'number' &&
    typeof page.height === 'number' &&
    page.width > 0 &&
    page.height > 0
  ) {
    const exact = page.height / page.width;
    cacheAspectRatio(page.imageUrl, exact);
    return exact;
  }
  const cached = aspectRatioCache.get(page.imageUrl);
  if (cached !== undefined && cached > 0) {
    return cached;
  }
  return DEFAULT_PANEL_ASPECT_RATIO;
}

function mergeHeaders(
  shared?: Record<string, string>,
  perPage?: Record<string, string>
): Record<string, string> | undefined {
  if (!shared && !perPage) {
    return undefined;
  }
  if (!perPage) {
    return shared;
  }
  if (!shared) {
    return perPage;
  }
  return { ...shared, ...perPage };
}

function formatShortChapterLabel(chapter: ChapterSummary): string {
  if (Number.isFinite(chapter.chapterNumber)) {
    return `Ch. ${chapter.chapterNumber}`;
  }
  const trimmed = chapter.title?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : 'Chapter';
}

type WebtoonStreamItem =
  | {
      type: 'page';
      key: string;
      chapter: ChapterSummary;
      page: PageImage;
      pageIndex: number;
      totalPagesInChapter: number;
      headers?: Record<string, string>;
      isLastChunk: boolean;
    }
  | {
      type: 'divider';
      key: string;
      finishedChapter: ChapterSummary;
      nextChapter: ChapterSummary;
    };

export interface WebtoonReaderProps {
  pages: readonly PageImage[];
  /** Initial 0-based page index when opening or switching into Webtoon mode */
  initialPageIndex?: number;
  /** Shared fallback HTTP headers for image requests */
  headers?: Record<string, string>;
  /** Display label for the current chapter (e.g. "Chapter 42") */
  chapterLabel?: string;
  /** Display label for the next chapter (e.g. "Chapter 43") */
  nextChapterLabel?: string | null;
  hasNextChapter?: boolean;
  hasPrevChapter?: boolean;
  /** Automatically trigger next chapter when scrolling past the end footer (single-chapter mode) */
  autoNextChapter?: boolean;
  /** Enable true continuous multi-chapter streaming when chaptersStream is provided */
  continuousScroll?: boolean;
  /** Ordered list of loaded chapter chunks for continuous multi-chapter webtoon reading */
  chaptersStream?: readonly ReaderChapterChunk[];
  /** True while the next chapter is being preloaded in continuous mode */
  isPreloadingNextChapter?: boolean;
  /** Fired at >= 72% (or last 4 pages) of the last loaded chunk to seamlessly preload the next chapter */
  onPreloadNextChapter?: () => void;
  /** Fired as the user scrolls across chapter dividers or pages in continuous mode */
  onActiveChapterChange?: (
    chapter: ChapterSummary,
    pageIndex: number,
    totalPagesInChapter: number
  ) => void;
  /** Enable smooth webtoon auto-scroll */
  autoScrollEnabled?: boolean;
  /** Auto-scroll speed on a 1..10 scale (defaults to 3) */
  autoScrollSpeed?: number;
  /** Called when the user toggles or closes auto-scroll from the floating pill */
  onAutoScrollChange?: (enabled: boolean) => void;
  /** Called when the user adjusts auto-scroll speed from the floating pill */
  onAutoScrollSpeedChange?: (speed: number) => void;
  /** Enable top/bottom 25% tap zones to scroll by 75% viewport height */
  tapZonesEnabled?: boolean;
  /** Reader canvas background color (defaults to true OLED #000000) */
  backgroundColor?: string;
  /** Optional horizontal side padding in pixels (defaults to 0) */
  sidePadding?: number;
  /** Optional vertical gap between panels in pixels (defaults to 0) */
  panelGap?: number;
  /** Border crop & seamless webtoon stitch mode (defaults to 'seamless') */
  cropBorders?: CropBorderMode;
  /** True while the next chapter is actively being fetched */
  isLoadingNextChapter?: boolean;
  /** False when app is inactive/backgrounded — pauses animated GIF/WebP panels */
  isAppActive?: boolean;
  onPageChange?: (pageIndex: number) => void;
  onToggleHud?: () => void;
  onRequestNextChapter?: () => void;
  onRequestPrevChapter?: () => void;
}

export interface WebtoonReaderHandle {
  scrollToPage: (pageIndex: number, animated?: boolean) => void;
  resetZoom: () => void;
}

interface WebtoonPanelItemProps {
  page: PageImage;
  panelWidth: number;
  panelGap: number;
  cropBorders: CropBorderMode;
  sharedHeaders?: Record<string, string>;
  backgroundColor: string;
  isNearStatic: boolean;
  isNearAnimated: boolean;
  isAllowedAnimated: boolean;
  isAppActive: boolean;
}

const WebtoonPanelItem = React.memo<WebtoonPanelItemProps>(
  ({
    page,
    panelWidth,
    panelGap,
    cropBorders,
    sharedHeaders,
    backgroundColor,
    isNearStatic,
    isNearAnimated,
    isAllowedAnimated,
    isAppActive,
  }) => {
    const [ratio, setRatio] = useState<number>(() => getInitialRatio(page));
    const [isLoaded, setIsLoaded] = useState<boolean>(false);
    const [hasError, setHasError] = useState(false);
    const [retryToken, setRetryToken] = useState(0);
    const [isAnimated, setIsAnimated] = useState<boolean>(() =>
      isLikelyAnimatedImageUrl(page.imageUrl)
    );
    const wasAnimatedMountedRef = useRef(false);

    const isStaticUrl = isDefinitelyStaticImageUrl(page.imageUrl);
    const hasKnownDimensions =
      (typeof page.width === 'number' &&
        typeof page.height === 'number' &&
        page.width > 0 &&
        page.height > 0) ||
      aspectRatioCache.has(page.imageUrl);

    // Smooth + bounded RAM mounting policy:
    // - Static .jpg/.jpeg/.png/.bmp panels: pre-mount ±2 around visible viewport.
    // - Animated / .webp / extensionless panels: pre-mount ±1 around visible viewport while
    //   foregrounded (capped to at most 2 concurrent known-animated panels) so panels are
    //   already loaded before entering view with zero pop-in stutter and unmount 2+ panels away.
    //   SDAnimatedImageView's clearBufferWhenStopped = true frees each panel's own frame buffer
    //   on unmount without evicting surrounding static panels from memory cache.
    const shouldMountImage = isAnimated
      ? isNearAnimated && isAppActive && isAllowedAnimated
      : !isStaticUrl
        ? isNearAnimated && isAppActive
        : isNearStatic;

    // Sync state if recycled cell receives a different page URL
    useEffect(() => {
      setRatio(getInitialRatio(page));
      setIsLoaded(false);
      setHasError(false);
      setIsAnimated(isLikelyAnimatedImageUrl(page.imageUrl));
    }, [page.imageUrl, page.width, page.height]);

    // Reset load state when an animated panel unmounts offscreen or on background
    useEffect(() => {
      if (isAnimated && shouldMountImage) {
        wasAnimatedMountedRef.current = true;
      } else if (wasAnimatedMountedRef.current) {
        wasAnimatedMountedRef.current = false;
        setIsLoaded(false);
      }
    }, [isAnimated, shouldMountImage]);

    const effectiveHeaders = useMemo(
      () => mergeHeaders(sharedHeaders, page.headers),
      [sharedHeaders, page.headers]
    );

    const imageSource = useMemo(
      () => ({
        uri: page.imageUrl,
        ...(effectiveHeaders ? { headers: effectiveHeaders } : {}),
      }),
      [page.imageUrl, effectiveHeaders]
    );

    const handleLoad = useCallback(
      (event: ImageLoadEventData) => {
        setIsLoaded(true);
        setHasError(false);
        const { width, height, isAnimated: sourceAnimated, mediaType } =
          event.source;
        if (width > 0 && height > 0) {
          const exactRatio = height / width;
          cacheAspectRatio(page.imageUrl, exactRatio);
          setRatio((prev) =>
            Math.abs(exactRatio - prev) > 0.004 ? exactRatio : prev
          );
        }
        const detectedAnimated =
          Boolean(sourceAnimated) ||
          mediaType === 'image/gif' ||
          mediaType === 'image/apng' ||
          isLikelyAnimatedImageUrl(page.imageUrl);
        if (detectedAnimated) {
          markAnimatedImageUrl(page.imageUrl);
          setIsAnimated(true);
        }
      },
      [page.imageUrl]
    );

    const handleError = useCallback(() => {
      setHasError(true);
      setIsLoaded(true);
    }, []);

    const handleRetry = useCallback(() => {
      void Haptics.selectionAsync();
      setHasError(false);
      setIsLoaded(false);
      setRetryToken((n) => n + 1);
    }, []);

    const layoutMetrics = useMemo(() => {
      if (cropBorders === 'off') {
        const height = Math.max(1, Math.round(panelWidth * ratio));
        return {
          containerHeight: height,
          marginBottom: panelGap,
          contentFit: 'contain' as const,
          imageStyle: styles.panelImage,
        };
      }

      if (cropBorders === 'strong') {
        const overscanWidth = PixelRatio.roundToNearestPixel(
          panelWidth * STRONG_HORIZONTAL_SCALE
        );
        const snappedImageHeight = Math.max(
          1,
          Math.floor(PixelRatio.roundToNearestPixel(overscanWidth * ratio))
        );
        const verticalTrim =
          snappedImageHeight > STRONG_VERTICAL_CROP_PX * 8
            ? STRONG_VERTICAL_CROP_PX
            : 0;
        const containerHeight = Math.max(
          1,
          snappedImageHeight - verticalTrim * 2
        );
        const leftOffset = -PixelRatio.roundToNearestPixel(
          (overscanWidth - panelWidth) / 2
        );
        return {
          containerHeight,
          marginBottom: panelGap === 0 && !hasError ? -2 : panelGap,
          contentFit: 'cover' as const,
          imageStyle: {
            position: 'absolute' as const,
            top: -verticalTrim,
            left: leftOffset,
            width: overscanWidth,
            height: snappedImageHeight,
          },
        };
      }

      // 'seamless': pixel-snapped integer height + 2px top/bottom trim + -1px stitch overlap
      const snappedBaseHeight = Math.max(
        1,
        Math.floor(PixelRatio.roundToNearestPixel(panelWidth * ratio))
      );
      const verticalTrim =
        snappedBaseHeight > SEAMLESS_VERTICAL_CROP_PX * 8
          ? SEAMLESS_VERTICAL_CROP_PX
          : 0;
      const containerHeight = Math.max(
        1,
        snappedBaseHeight - verticalTrim * 2
      );
      return {
        containerHeight,
        marginBottom: panelGap === 0 && !hasError ? -1 : panelGap,
        contentFit: (panelGap === 0 ? 'cover' : 'contain') as
          | 'cover'
          | 'contain',
        imageStyle: {
          position: 'absolute' as const,
          top: -verticalTrim,
          left: 0,
          width: panelWidth,
          height: snappedBaseHeight,
        },
      };
    }, [cropBorders, panelWidth, ratio, panelGap, hasError]);

    return (
      <View
        style={[
          styles.panelContainer,
          {
            width: panelWidth,
            height: layoutMetrics.containerHeight,
            marginBottom: layoutMetrics.marginBottom,
            backgroundColor,
          },
        ]}
      >
        {hasError ? (
          <Pressable
            onPress={handleRetry}
            style={styles.errorTile}
            accessibilityRole="button"
            accessibilityLabel={`Retry loading page ${page.index + 1}`}
          >
            <Ionicons
              name="refresh-circle-outline"
              size={30}
              color={colors.textSecondary}
            />
            <Text style={styles.errorTitle}>
              Failed to load page {page.index + 1}
            </Text>
            <Text style={styles.errorHint}>Tap to retry</Text>
          </Pressable>
        ) : (
          <>
            <View style={styles.panelCropFrame}>
              {shouldMountImage ? (
                <Image
                  key={retryToken}
                  source={imageSource}
                  style={layoutMetrics.imageStyle}
                  contentFit={layoutMetrics.contentFit}
                  cachePolicy="disk"
                  autoplay
                  allowDownscaling
                  useAppleWebpCodec
                  enforceEarlyResizing={
                    !isAnimated &&
                    hasKnownDimensions &&
                    isDefinitelyStaticImageUrl(page.imageUrl)
                  }
                  decodeFormat={isAnimated ? 'argb' : 'rgb'}
                  recyclingKey={page.imageUrl}
                  transition={0}
                  onLoad={handleLoad}
                  onError={handleError}
                />
              ) : null}
            </View>
            {shouldMountImage && !isLoaded ? (
              <View style={styles.panelPlaceholder} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.textMuted} />
                <Text style={styles.placeholderPageText}>
                  {page.index + 1}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </View>
    );
  }
);

WebtoonPanelItem.displayName = 'WebtoonPanelItem';

interface WebtoonChapterDividerProps {
  finishedChapter: ChapterSummary;
  nextChapter: ChapterSummary;
  backgroundColor: string;
}

const WebtoonChapterDivider = React.memo<WebtoonChapterDividerProps>(
  ({ finishedChapter, nextChapter, backgroundColor }) => {
    const finishedLabel = formatShortChapterLabel(finishedChapter);
    const nextLabel = formatShortChapterLabel(nextChapter);

    return (
      <View style={[styles.dividerWrap, { backgroundColor }]}>
        <View style={styles.dividerHairline} />
        <View style={styles.dividerPill}>
          <Text style={styles.dividerText} numberOfLines={1}>
            Finished {finishedLabel} • Continuing to {nextLabel}
          </Text>
        </View>
        <View style={styles.dividerHairline} />
      </View>
    );
  }
);

WebtoonChapterDivider.displayName = 'WebtoonChapterDivider';

export const WebtoonReader = forwardRef<WebtoonReaderHandle, WebtoonReaderProps>(
  (
    {
      pages,
      initialPageIndex = 0,
      headers,
      chapterLabel = 'Current Chapter',
      nextChapterLabel,
      hasNextChapter = false,
      autoNextChapter = true,
      continuousScroll = false,
      chaptersStream,
      isPreloadingNextChapter = false,
      onPreloadNextChapter,
      onActiveChapterChange,
      autoScrollEnabled = false,
      autoScrollSpeed = 3,
      onAutoScrollChange,
      onAutoScrollSpeedChange,
      tapZonesEnabled = true,
      backgroundColor = colors.readerBlack,
      sidePadding = 0,
      panelGap = 0,
      cropBorders = 'seamless',
      isLoadingNextChapter = false,
      isAppActive = true,
      onPageChange,
      onToggleHud,
      onRequestNextChapter,
    },
    ref
  ) => {
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const panelWidth = Math.max(
      1,
      PixelRatio.roundToNearestPixel(screenWidth - sidePadding * 2)
    );

    const isContinuousMode = Boolean(
      continuousScroll && chaptersStream && chaptersStream.length > 0
    );

    const clampedAutoScrollSpeed = Math.max(
      MIN_AUTO_SCROLL_SPEED,
      Math.min(MAX_AUTO_SCROLL_SPEED, Math.round(autoScrollSpeed))
    );

    const [autoScrollPaused, setAutoScrollPaused] = useState(false);

    // Unpause automatically whenever auto-scroll is freshly enabled
    useEffect(() => {
      if (autoScrollEnabled) {
        setAutoScrollPaused(false);
      }
    }, [autoScrollEnabled]);

    // Build unified stream items for continuous multi-chapter or single-chapter mode
    const streamItems = useMemo<readonly WebtoonStreamItem[]>(() => {
      if (isContinuousMode && chaptersStream) {
        const items: WebtoonStreamItem[] = [];
        const lastChunkIndex = chaptersStream.length - 1;
        for (let i = 0; i < chaptersStream.length; i++) {
          const chunk = chaptersStream[i];
          if (i > 0) {
            const prev = chaptersStream[i - 1];
            items.push({
              type: 'divider',
              key: `div:${prev.chapter.id}->${chunk.chapter.id}`,
              finishedChapter: prev.chapter,
              nextChapter: chunk.chapter,
            });
          }
          const totalInChapter = chunk.pages.length;
          const chunkHeaders = chunk.headers ?? headers;
          const isLastChunk = i === lastChunkIndex;
          for (let idx = 0; idx < totalInChapter; idx++) {
            const page = chunk.pages[idx];
            items.push({
              type: 'page',
              key: `${chunk.chapter.id}:${page.index}`,
              chapter: chunk.chapter,
              page,
              pageIndex: idx,
              totalPagesInChapter: totalInChapter,
              headers: chunkHeaders,
              isLastChunk,
            });
          }
        }
        return items;
      }

      const singleChapter: ChapterSummary = {
        id: '__single__',
        title: chapterLabel,
        chapterNumber: 0,
      };
      return pages.map((page, idx) => ({
        type: 'page' as const,
        key: `${page.index}:${page.imageUrl}`,
        chapter: singleChapter,
        page,
        pageIndex: idx,
        totalPagesInChapter: pages.length,
        headers,
        isLastChunk: true,
      }));
    }, [isContinuousMode, chaptersStream, pages, headers, chapterLabel]);

    // Seed initial visibility state so opening-screen panels mount immediately
    // without waiting for the first scroll/viewability callback.
    const buildInitialVisibility = (
      items: readonly WebtoonStreamItem[],
      startIdx: number
    ) => {
      const keys = new Set<string>();
      let minVisibleIndex = 0;
      let maxVisibleIndex = 0;
      let primaryAnimatedKey: string | null = null;
      if (items.length > 0) {
        const start = Math.max(0, Math.min(items.length - 1, startIdx));
        const end = Math.min(items.length - 1, start + 1);
        minVisibleIndex = start;
        maxVisibleIndex = end;
        for (let i = start; i <= end; i++) {
          const item = items[i];
          if (item?.type === 'page') {
            keys.add(item.key);
            if (
              primaryAnimatedKey === null &&
              isLikelyAnimatedImageUrl(item.page.imageUrl)
            ) {
              primaryAnimatedKey = item.key;
            }
          }
        }
      }
      return {
        visibleKeys: keys as ReadonlySet<string>,
        minVisibleIndex,
        maxVisibleIndex,
        primaryAnimatedKey,
      };
    };

    const [visibility, setVisibility] = useState(() =>
      buildInitialVisibility(streamItems, initialPageIndex)
    );
    const visibilityRef = useRef(visibility);
    const hasViewabilityFiredRef = useRef(false);

    useEffect(() => {
      if (
        !hasViewabilityFiredRef.current &&
        visibilityRef.current.visibleKeys.size === 0 &&
        streamItems.length > 0
      ) {
        const next = buildInitialVisibility(streamItems, initialPageIndex);
        if (next.visibleKeys.size > 0) {
          visibilityRef.current = next;
          setVisibility(next);
        }
      }
    }, [streamItems, initialPageIndex]);

    const flatListRef = useRef<FlatList<WebtoonStreamItem>>(null);
    const scrollOffsetRef = useRef(0);
    const contentHeightRef = useRef(0);
    const layoutHeightRef = useRef(screenHeight);
    const atBottomOnDragStartRef = useRef(false);
    const autoTransitionFiredRef = useRef(false);
    const initialScrollDoneRef = useRef(false);
    const activeChapterIdRef = useRef<string>(
      chaptersStream?.[0]?.chapter.id ?? '__single__'
    );
    const lastReportedRef = useRef<{ chapterId: string; pageIndex: number }>({
      chapterId: '',
      pageIndex: -1,
    });
    const preloadedForChunkIdRef = useRef<string | null>(null);

    // Keep latest props/callbacks in refs for stable FlatList/worklet/RAF bindings
    const onPageChangeRef = useRef(onPageChange);
    onPageChangeRef.current = onPageChange;

    const onToggleHudRef = useRef(onToggleHud);
    onToggleHudRef.current = onToggleHud;

    const onRequestNextChapterRef = useRef(onRequestNextChapter);
    onRequestNextChapterRef.current = onRequestNextChapter;

    const onPreloadNextChapterRef = useRef(onPreloadNextChapter);
    onPreloadNextChapterRef.current = onPreloadNextChapter;

    const onActiveChapterChangeRef = useRef(onActiveChapterChange);
    onActiveChapterChangeRef.current = onActiveChapterChange;

    const isContinuousModeRef = useRef(isContinuousMode);
    isContinuousModeRef.current = isContinuousMode;

    const hasNextChapterRef = useRef(hasNextChapter);
    hasNextChapterRef.current = hasNextChapter;

    const isPreloadingNextChapterRef = useRef(
      isPreloadingNextChapter || isLoadingNextChapter
    );
    isPreloadingNextChapterRef.current =
      isPreloadingNextChapter || isLoadingNextChapter;

    const autoScrollEnabledRef = useRef(autoScrollEnabled);
    autoScrollEnabledRef.current = autoScrollEnabled;

    const autoScrollPausedRef = useRef(autoScrollPaused);
    autoScrollPausedRef.current = autoScrollPaused;

    const autoScrollSpeedRef = useRef(clampedAutoScrollSpeed);
    autoScrollSpeedRef.current = clampedAutoScrollSpeed;

    // Reset preload guard whenever the tail chunk of chaptersStream changes
    const lastStreamChunkId =
      chaptersStream && chaptersStream.length > 0
        ? chaptersStream[chaptersStream.length - 1].chapter.id
        : null;

    useEffect(() => {
      if (preloadedForChunkIdRef.current !== lastStreamChunkId) {
        preloadedForChunkIdRef.current = null;
      }
    }, [lastStreamChunkId]);

    // Reset auto-transition guard whenever chapter/pages change in single-chapter mode
    useEffect(() => {
      autoTransitionFiredRef.current = false;
    }, [pages, chapterLabel]);

    useEffect(() => {
      if (!isLoadingNextChapter) {
        autoTransitionFiredRef.current = false;
      }
    }, [isLoadingNextChapter]);

    // Smooth requestAnimationFrame Webtoon Auto-Scroll loop
    useEffect(() => {
      if (!autoScrollEnabled || autoScrollPaused || streamItems.length === 0) {
        return;
      }

      let rafId: number | null = null;
      let lastTime = 0;
      let active = true;

      const step = (now: number) => {
        if (!active) {
          return;
        }
        if (lastTime === 0) {
          lastTime = now;
        }
        const dtSec = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
        lastTime = now;

        const maxOffset = Math.max(
          0,
          contentHeightRef.current - layoutHeightRef.current
        );
        if (maxOffset > 0 && dtSec > 0) {
          // Speed 1..10 maps smoothly to ~36..288 px/sec
          const pxPerSec = 36 + (autoScrollSpeedRef.current - 1) * 28;
          const nextOffset = Math.min(
            maxOffset,
            scrollOffsetRef.current + pxPerSec * dtSec
          );
          if (nextOffset !== scrollOffsetRef.current) {
            scrollOffsetRef.current = nextOffset;
            flatListRef.current?.scrollToOffset({
              offset: nextOffset,
              animated: false,
            });
          }
          if (nextOffset >= maxOffset - 1 && !hasNextChapterRef.current) {
            setAutoScrollPaused(true);
            return;
          }
        }

        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);

      return () => {
        active = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
        }
      };
    }, [autoScrollEnabled, autoScrollPaused, streamItems.length]);

    // Zoom & horizontal pan shared values
    const scale = useSharedValue(MIN_ZOOM);
    const savedScale = useSharedValue(MIN_ZOOM);
    const translateX = useSharedValue(0);
    const savedTranslateX = useSharedValue(0);
    const isZoomedShared = useSharedValue(false);
    const pullProgressShared = useSharedValue(0);

    const resetZoom = useCallback(() => {
      scale.value = withTiming(MIN_ZOOM, { duration: 180 });
      savedScale.value = MIN_ZOOM;
      translateX.value = withTiming(0, { duration: 180 });
      savedTranslateX.value = 0;
      isZoomedShared.value = false;
    }, [scale, savedScale, translateX, savedTranslateX, isZoomedShared]);

    const scrollToPage = useCallback(
      (pageIndex: number, animated = false) => {
        if (streamItems.length === 0) {
          return;
        }
        if (isContinuousMode) {
          const targetChapterId = activeChapterIdRef.current;
          let targetFlatIndex = -1;
          let chapterFirstIndex = -1;
          let chapterLastIndex = -1;

          for (let i = 0; i < streamItems.length; i++) {
            const item = streamItems[i];
            if (item.type === 'page' && item.chapter.id === targetChapterId) {
              if (chapterFirstIndex === -1) {
                chapterFirstIndex = i;
              }
              chapterLastIndex = i;
              if (item.pageIndex === pageIndex) {
                targetFlatIndex = i;
                break;
              }
            }
          }

          const resolvedIndex =
            targetFlatIndex !== -1
              ? targetFlatIndex
              : chapterFirstIndex !== -1
                ? Math.max(
                    chapterFirstIndex,
                    Math.min(chapterLastIndex, chapterFirstIndex + pageIndex)
                  )
                : Math.max(0, Math.min(streamItems.length - 1, pageIndex));

          flatListRef.current?.scrollToIndex({
            index: resolvedIndex,
            animated,
            viewPosition: 0,
          });
          return;
        }

        const clamped = Math.max(0, Math.min(streamItems.length - 1, pageIndex));
        flatListRef.current?.scrollToIndex({
          index: clamped,
          animated,
          viewPosition: 0,
        });
      },
      [streamItems, isContinuousMode]
    );

    useImperativeHandle(
      ref,
      () => ({
        scrollToPage,
        resetZoom,
      }),
      [scrollToPage, resetZoom]
    );

    // Jump to initialPageIndex once on mount if resuming mid-chapter
    useEffect(() => {
      if (
        !initialScrollDoneRef.current &&
        initialPageIndex > 0 &&
        streamItems.length > 0
      ) {
        initialScrollDoneRef.current = true;
        const clamped = Math.min(initialPageIndex, streamItems.length - 1);
        const timer = setTimeout(() => {
          flatListRef.current?.scrollToIndex({
            index: clamped,
            animated: false,
            viewPosition: 0,
          });
        }, 30);
        return () => clearTimeout(timer);
      }
      return undefined;
    }, [initialPageIndex, streamItems.length]);

    const handleScrollByViewport = useCallback(
      (direction: 'up' | 'down') => {
        const step = screenHeight * 0.75;
        const maxOffset = Math.max(
          0,
          contentHeightRef.current - layoutHeightRef.current
        );
        const nextOffset =
          direction === 'down'
            ? Math.min(maxOffset, scrollOffsetRef.current + step)
            : Math.max(0, scrollOffsetRef.current - step);

        flatListRef.current?.scrollToOffset({
          offset: nextOffset,
          animated: true,
        });
      },
      [screenHeight]
    );

    const handleSingleTapJS = useCallback(
      (tapY: number) => {
        if (!tapZonesEnabled) {
          onToggleHudRef.current?.();
          return;
        }
        const topThreshold = screenHeight * 0.25;
        const bottomThreshold = screenHeight * 0.75;
        if (tapY < topThreshold) {
          handleScrollByViewport('up');
        } else if (tapY > bottomThreshold) {
          handleScrollByViewport('down');
        } else {
          onToggleHudRef.current?.();
        }
      },
      [tapZonesEnabled, screenHeight, handleScrollByViewport]
    );

    // Gestures (RNGH v3 hooks)
    const pinchGesture = usePinchGesture({
      onBegin: () => {
        'worklet';
        savedScale.value = scale.value;
        savedTranslateX.value = translateX.value;
      },
      onUpdate: (event) => {
        'worklet';
        const nextScale = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, savedScale.value * event.scale)
        );
        scale.value = nextScale;
        const maxPanX = (screenWidth * (nextScale - 1)) / 2;
        translateX.value = Math.max(
          -maxPanX,
          Math.min(maxPanX, savedTranslateX.value)
        );
        isZoomedShared.value = nextScale > 1.02;
      },
      onDeactivate: () => {
        'worklet';
        if (scale.value <= 1.04) {
          scale.value = withSpring(MIN_ZOOM, { damping: 20, stiffness: 260 });
          translateX.value = withSpring(0, { damping: 20, stiffness: 260 });
          savedScale.value = MIN_ZOOM;
          savedTranslateX.value = 0;
          isZoomedShared.value = false;
        } else {
          savedScale.value = scale.value;
          savedTranslateX.value = translateX.value;
          isZoomedShared.value = true;
        }
      },
    });

    // Horizontal pan only activates when zoomed in — vertical scroll stays 100% native at zoom === 1
    const panGesture = usePanGesture({
      enabled: isZoomedShared,
      activeOffsetX: [-10, 10],
      onBegin: () => {
        'worklet';
        savedTranslateX.value = translateX.value;
      },
      onUpdate: (event) => {
        'worklet';
        const maxPanX = (screenWidth * (scale.value - 1)) / 2;
        if (maxPanX <= 0) {
          translateX.value = 0;
          return;
        }
        const nextX = savedTranslateX.value + event.translationX;
        translateX.value = Math.max(-maxPanX, Math.min(maxPanX, nextX));
      },
      onDeactivate: () => {
        'worklet';
        savedTranslateX.value = translateX.value;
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
          scale.value = withTiming(MIN_ZOOM, { duration: 200 });
          translateX.value = withTiming(0, { duration: 200 });
          savedScale.value = MIN_ZOOM;
          savedTranslateX.value = 0;
          isZoomedShared.value = false;
        } else {
          const targetScale = DOUBLE_TAP_ZOOM;
          const maxPanX = (screenWidth * (targetScale - 1)) / 2;
          const focalOffset = (screenWidth / 2 - event.x) * (targetScale - 1);
          const clampedX = Math.max(-maxPanX, Math.min(maxPanX, focalOffset));
          scale.value = withTiming(targetScale, { duration: 200 });
          translateX.value = withTiming(clampedX, { duration: 200 });
          savedScale.value = targetScale;
          savedTranslateX.value = clampedX;
          isZoomedShared.value = true;
        }
      },
    });

    const singleTapGesture = useTapGesture({
      numberOfTaps: 1,
      maxDistance: 12,
      onDeactivate: (event) => {
        'worklet';
        if (event.canceled) {
          return;
        }
        scheduleOnRN(handleSingleTapJS, event.y);
      },
    });

    const tapGestures = useExclusiveGestures(doubleTapGesture, singleTapGesture);
    const composedGesture = useSimultaneousGestures(
      pinchGesture,
      panGesture,
      tapGestures
    );

    const zoomAnimatedStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: translateX.value },
        { scale: scale.value },
      ],
    }));

    const pullProgressStyle = useAnimatedStyle(() => ({
      width: `${Math.round(pullProgressShared.value * 100)}%`,
    }));

    // Stable viewability tracking: 1% threshold + 0ms delay ensures BOTH ultra-tall
    // strips and short animated GIF panels mount immediately on entry and unmount on exit
    const viewabilityConfig = useRef({
      viewAreaCoveragePercentThreshold: 1,
      minimumViewTime: 0,
    }).current;

    const onViewableItemsChanged = useRef<
      NonNullable<FlatListProps<WebtoonStreamItem>['onViewableItemsChanged']>
    >(({ viewableItems }) => {
      hasViewabilityFiredRef.current = true;
      if (viewableItems.length === 0) {
        if (visibilityRef.current.visibleKeys.size > 0) {
          const empty = {
            visibleKeys: new Set<string>() as ReadonlySet<string>,
            minVisibleIndex: visibilityRef.current.minVisibleIndex,
            maxVisibleIndex: visibilityRef.current.maxVisibleIndex,
            primaryAnimatedKey: null,
          };
          visibilityRef.current = empty;
          setVisibility(empty);
        }
        return;
      }

      let firstVisiblePage: Extract<WebtoonStreamItem, { type: 'page' }> | null =
        null;
      let deepestLastChunkPage: Extract<
        WebtoonStreamItem,
        { type: 'page' }
      > | null = null;
      const nextVisibleKeys = new Set<string>();
      let minVisibleIndex = Number.POSITIVE_INFINITY;
      let maxVisibleIndex = -1;
      let primaryAnimatedKey: string | null = null;

      for (const token of viewableItems) {
        const item = token.item as WebtoonStreamItem | undefined;
        if (typeof token.index === 'number') {
          if (token.index < minVisibleIndex) {
            minVisibleIndex = token.index;
          }
          if (token.index > maxVisibleIndex) {
            maxVisibleIndex = token.index;
          }
        }
        if (!item || item.type !== 'page') {
          continue;
        }
        nextVisibleKeys.add(item.key);
        if (
          primaryAnimatedKey === null &&
          isLikelyAnimatedImageUrl(item.page.imageUrl)
        ) {
          primaryAnimatedKey = item.key;
        }
        if (firstVisiblePage === null) {
          firstVisiblePage = item;
        }
        if (item.isLastChunk) {
          if (
            deepestLastChunkPage === null ||
            item.pageIndex > deepestLastChunkPage.pageIndex
          ) {
            deepestLastChunkPage = item;
          }
        }
      }

      if (!Number.isFinite(minVisibleIndex)) {
        minVisibleIndex = visibilityRef.current.minVisibleIndex;
      }
      if (maxVisibleIndex < 0) {
        maxVisibleIndex = visibilityRef.current.maxVisibleIndex;
      }

      // Only update visibility state when keys, index bounds, or primary animated key change
      const prev = visibilityRef.current;
      let changed =
        prev.visibleKeys.size !== nextVisibleKeys.size ||
        prev.minVisibleIndex !== minVisibleIndex ||
        prev.maxVisibleIndex !== maxVisibleIndex ||
        prev.primaryAnimatedKey !== primaryAnimatedKey;
      if (!changed) {
        for (const key of nextVisibleKeys) {
          if (!prev.visibleKeys.has(key)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        const nextVisibility = {
          visibleKeys: nextVisibleKeys as ReadonlySet<string>,
          minVisibleIndex,
          maxVisibleIndex,
          primaryAnimatedKey,
        };
        visibilityRef.current = nextVisibility;
        setVisibility(nextVisibility);
      }

      if (firstVisiblePage) {
        if (isContinuousModeRef.current) {
          activeChapterIdRef.current = firstVisiblePage.chapter.id;
          if (
            lastReportedRef.current.chapterId !== firstVisiblePage.chapter.id ||
            lastReportedRef.current.pageIndex !== firstVisiblePage.pageIndex
          ) {
            lastReportedRef.current = {
              chapterId: firstVisiblePage.chapter.id,
              pageIndex: firstVisiblePage.pageIndex,
            };
            onPageChangeRef.current?.(firstVisiblePage.pageIndex);
            onActiveChapterChangeRef.current?.(
              firstVisiblePage.chapter,
              firstVisiblePage.pageIndex,
              firstVisiblePage.totalPagesInChapter
            );
          }
        } else {
          onPageChangeRef.current?.(firstVisiblePage.pageIndex);
        }
      }

      // 75% (0.72+ or within last 4 pages) Auto-Preload Trigger for continuous streaming
      if (
        isContinuousModeRef.current &&
        deepestLastChunkPage &&
        hasNextChapterRef.current &&
        !isPreloadingNextChapterRef.current &&
        preloadedForChunkIdRef.current !== deepestLastChunkPage.chapter.id
      ) {
        const total = deepestLastChunkPage.totalPagesInChapter;
        const progress =
          total <= 1
            ? 1
            : deepestLastChunkPage.pageIndex / Math.max(1, total - 1);
        const withinLastFour = total - 1 - deepestLastChunkPage.pageIndex <= 3;

        if (progress >= 0.72 || withinLastFour) {
          preloadedForChunkIdRef.current = deepestLastChunkPage.chapter.id;
          onPreloadNextChapterRef.current?.();
        }
      }
    }).current;

    const triggerNextChapter = useCallback(() => {
      if (
        !hasNextChapter ||
        isLoadingNextChapter ||
        autoTransitionFiredRef.current
      ) {
        return;
      }
      autoTransitionFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onRequestNextChapterRef.current?.();
    }, [hasNextChapter, isLoadingNextChapter]);

    const handleManualPreloadTrigger = useCallback(() => {
      if (!hasNextChapter || isPreloadingNextChapter || isLoadingNextChapter) {
        return;
      }
      void Haptics.selectionAsync();
      if (onPreloadNextChapterRef.current) {
        onPreloadNextChapterRef.current();
      } else {
        onRequestNextChapterRef.current?.();
      }
    }, [hasNextChapter, isPreloadingNextChapter, isLoadingNextChapter]);

    const handleScroll = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } =
          event.nativeEvent;
        scrollOffsetRef.current = contentOffset.y;
        contentHeightRef.current = contentSize.height;
        layoutHeightRef.current = layoutMeasurement.height;

        // Continuous mode relies on 75% auto-preload rather than overscroll pull-up
        if (isContinuousMode) {
          pullProgressShared.value = 0;
          return;
        }

        if (
          !autoNextChapter ||
          !hasNextChapter ||
          isLoadingNextChapter ||
          pages.length === 0
        ) {
          pullProgressShared.value = 0;
          return;
        }

        const overscroll =
          contentOffset.y + layoutMeasurement.height - contentSize.height;

        if (overscroll > 0 && contentSize.height > layoutMeasurement.height * 0.4) {
          const progress = Math.min(1, overscroll / OVERSCROLL_TRIGGER_PX);
          pullProgressShared.value = progress;
          if (overscroll >= OVERSCROLL_TRIGGER_PX) {
            triggerNextChapter();
          }
        } else {
          pullProgressShared.value = 0;
        }
      },
      [
        isContinuousMode,
        autoNextChapter,
        hasNextChapter,
        isLoadingNextChapter,
        pages.length,
        pullProgressShared,
        triggerNextChapter,
      ]
    );

    const handleScrollBeginDrag = useCallback(() => {
      // Pause auto-scroll gracefully whenever the user manually touches/drags
      if (autoScrollEnabledRef.current && !autoScrollPausedRef.current) {
        setAutoScrollPaused(true);
      }

      const distanceFromBottom =
        contentHeightRef.current -
        (scrollOffsetRef.current + layoutHeightRef.current);
      atBottomOnDragStartRef.current =
        contentHeightRef.current > 0 && distanceFromBottom <= 8;
    }, []);

    const handleScrollEndDrag = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (
          isContinuousMode ||
          !autoNextChapter ||
          !hasNextChapter ||
          isLoadingNextChapter ||
          pages.length === 0
        ) {
          return;
        }
        const { contentOffset, contentSize, layoutMeasurement } =
          event.nativeEvent;
        const overscroll =
          contentOffset.y + layoutMeasurement.height - contentSize.height;
        // Fallback for non-bouncing scroll containers (e.g. Android): second downward pull at bottom
        if (atBottomOnDragStartRef.current && overscroll >= -4) {
          triggerNextChapter();
        }
      },
      [
        isContinuousMode,
        autoNextChapter,
        hasNextChapter,
        isLoadingNextChapter,
        pages.length,
        triggerNextChapter,
      ]
    );

    const handleScrollToIndexFailed = useCallback(
      (info: {
        index: number;
        highestMeasuredFrameIndex: number;
        averageItemLength: number;
      }) => {
        const estimatedOffset = Math.max(0, info.averageItemLength * info.index);
        flatListRef.current?.scrollToOffset({
          offset: estimatedOffset,
          animated: false,
        });
        setTimeout(() => {
          flatListRef.current?.scrollToIndex({
            index: info.index,
            animated: false,
            viewPosition: 0,
          });
        }, 120);
      },
      []
    );

    const keyExtractor = useCallback((item: WebtoonStreamItem) => item.key, []);

    // Cap concurrent mounted known-animated panels to at most 2 within ±1 of visible,
    // prioritizing currently visible animated panels first, then adjacent ±1 neighbors.
    const allowedAnimatedKeys = useMemo<ReadonlySet<string>>(() => {
      const allowed = new Set<string>();
      if (streamItems.length === 0) {
        return allowed;
      }
      const lo = Math.max(0, visibility.minVisibleIndex - 1);
      const hi = Math.min(streamItems.length - 1, visibility.maxVisibleIndex + 1);
      // Pass 1: currently visible known-animated panels
      for (let i = lo; i <= hi && allowed.size < 2; i++) {
        const item = streamItems[i];
        if (
          item?.type === 'page' &&
          visibility.visibleKeys.has(item.key) &&
          isLikelyAnimatedImageUrl(item.page.imageUrl)
        ) {
          allowed.add(item.key);
        }
      }
      // Pass 2: ±1 adjacent known-animated panels for seamless pre-mount
      for (let i = lo; i <= hi && allowed.size < 2; i++) {
        const item = streamItems[i];
        if (
          item?.type === 'page' &&
          !allowed.has(item.key) &&
          isLikelyAnimatedImageUrl(item.page.imageUrl)
        ) {
          allowed.add(item.key);
        }
      }
      return allowed;
    }, [streamItems, visibility]);

    const renderItem = useCallback(
      ({ item, index }: ListRenderItemInfo<WebtoonStreamItem>) => {
        if (item.type === 'divider') {
          return (
            <WebtoonChapterDivider
              finishedChapter={item.finishedChapter}
              nextChapter={item.nextChapter}
              backgroundColor={backgroundColor}
            />
          );
        }
        const isNearStatic =
          index >= visibility.minVisibleIndex - 2 &&
          index <= visibility.maxVisibleIndex + 2;
        const isNearAnimated =
          index >= visibility.minVisibleIndex - 1 &&
          index <= visibility.maxVisibleIndex + 1;
        const isAllowedAnimated =
          allowedAnimatedKeys.size < 2 || allowedAnimatedKeys.has(item.key);

        return (
          <WebtoonPanelItem
            page={item.page}
            panelWidth={panelWidth}
            panelGap={panelGap}
            cropBorders={cropBorders}
            sharedHeaders={item.headers}
            backgroundColor={backgroundColor}
            isNearStatic={isNearStatic}
            isNearAnimated={isNearAnimated}
            isAllowedAnimated={isAllowedAnimated}
            isAppActive={isAppActive}
          />
        );
      },
      [
        panelWidth,
        panelGap,
        cropBorders,
        backgroundColor,
        visibility,
        allowedAnimatedKeys,
        isAppActive,
      ]
    );

    const handleToggleAutoScrollPause = useCallback(() => {
      void Haptics.selectionAsync();
      setAutoScrollPaused((prev) => !prev);
    }, []);

    const handleDecreaseSpeed = useCallback(() => {
      const next = Math.max(MIN_AUTO_SCROLL_SPEED, clampedAutoScrollSpeed - 1);
      if (next !== clampedAutoScrollSpeed) {
        void Haptics.selectionAsync();
        onAutoScrollSpeedChange?.(next);
      }
    }, [clampedAutoScrollSpeed, onAutoScrollSpeedChange]);

    const handleIncreaseSpeed = useCallback(() => {
      const next = Math.min(MAX_AUTO_SCROLL_SPEED, clampedAutoScrollSpeed + 1);
      if (next !== clampedAutoScrollSpeed) {
        void Haptics.selectionAsync();
        onAutoScrollSpeedChange?.(next);
      }
    }, [clampedAutoScrollSpeed, onAutoScrollSpeedChange]);

    const handleCloseAutoScroll = useCallback(() => {
      void Haptics.selectionAsync();
      onAutoScrollChange?.(false);
    }, [onAutoScrollChange]);

    const renderFooter = useCallback(() => {
      if (streamItems.length === 0) {
        return null;
      }

      if (isContinuousMode) {
        const busyLoading = isPreloadingNextChapter || isLoadingNextChapter;
        return (
          <View
            style={[
              styles.continuousFooterWrap,
              {
                paddingBottom:
                  Math.max(insets.bottom, spacing.xl) + spacing.xl,
                backgroundColor,
              },
            ]}
          >
            {busyLoading ? (
              <View style={styles.continuousStatusRow}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.continuousStatusText}>
                  Loading {nextChapterLabel ?? 'next chapter'}...
                </Text>
              </View>
            ) : hasNextChapter ? (
              <Pressable
                onPress={handleManualPreloadTrigger}
                style={({ pressed }) => [
                  styles.continuousLoadPill,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Load next chapter"
              >
                <Text style={styles.continuousLoadPillText}>
                  Load {nextChapterLabel ?? 'Next Chapter'}
                </Text>
                <Ionicons
                  name="arrow-down"
                  size={14}
                  color={colors.textPrimary}
                />
              </Pressable>
            ) : (
              <View style={styles.continuousStatusRow}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={18}
                  color={colors.textTertiary}
                />
                <Text style={styles.continuousEndText}>
                  No newer chapters available
                </Text>
              </View>
            )}
          </View>
        );
      }

      return (
        <View
          style={[
            styles.footerContainer,
            { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.xxl },
          ]}
        >
          <View style={styles.footerCard}>
            <Text style={styles.footerFinishedLabel}>
              Finished {chapterLabel}
            </Text>

            {hasNextChapter ? (
              <>
                <Text style={styles.footerNextTitle} numberOfLines={2}>
                  Next: {nextChapterLabel ?? 'Next Chapter'}
                </Text>

                {autoNextChapter ? (
                  <View style={styles.pullTrack}>
                    <Animated.View style={[styles.pullFill, pullProgressStyle]} />
                  </View>
                ) : null}

                <Pressable
                  onPress={triggerNextChapter}
                  disabled={isLoadingNextChapter}
                  style={({ pressed }) => [
                    styles.nextChapterButton,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Continue to next chapter"
                >
                  {isLoadingNextChapter ? (
                    <>
                      <ActivityIndicator
                        size="small"
                        color={colors.textPrimary}
                      />
                      <Text style={styles.nextChapterButtonText}>
                        Loading next chapter...
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.nextChapterButtonText}>
                        Continue to Next Chapter
                      </Text>
                      <Ionicons
                        name="arrow-forward"
                        size={16}
                        color={colors.textPrimary}
                      />
                    </>
                  )}
                </Pressable>

                {autoNextChapter && !isLoadingNextChapter ? (
                  <Text style={styles.footerAutoHint}>
                    Pull up to auto-continue seamlessly
                  </Text>
                ) : null}
              </>
            ) : (
              <View style={styles.endOfSeriesWrap}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={24}
                  color={colors.textTertiary}
                />
                <Text style={styles.endOfSeriesText}>
                  No newer chapters available
                </Text>
              </View>
            )}
          </View>
        </View>
      );
    }, [
      streamItems.length,
      isContinuousMode,
      isPreloadingNextChapter,
      isLoadingNextChapter,
      insets.bottom,
      backgroundColor,
      nextChapterLabel,
      hasNextChapter,
      handleManualPreloadTrigger,
      chapterLabel,
      autoNextChapter,
      pullProgressStyle,
      triggerNextChapter,
    ]);

    return (
      <View style={[styles.container, { backgroundColor }]}>
        <GestureDetector gesture={composedGesture}>
          <Animated.View style={[styles.canvas, zoomAnimatedStyle]}>
            <FlatList
              ref={flatListRef}
              data={streamItems}
              renderItem={renderItem}
              keyExtractor={keyExtractor}
              contentContainerStyle={
                sidePadding > 0
                  ? { paddingHorizontal: sidePadding, backgroundColor }
                  : { backgroundColor }
              }
              showsVerticalScrollIndicator={false}
              scrollsToTop={false}
              contentInsetAdjustmentBehavior="never"
              overScrollMode="always"
              bounces
              windowSize={3}
              initialNumToRender={3}
              maxToRenderPerBatch={2}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews={false}
              viewabilityConfig={viewabilityConfig}
              onViewableItemsChanged={onViewableItemsChanged}
              onScroll={handleScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              scrollEventThrottle={16}
              onScrollToIndexFailed={handleScrollToIndexFailed}
              ListFooterComponent={renderFooter}
            />
          </Animated.View>
        </GestureDetector>

        {/* Floating Webtoon Auto-Scroll Control Pill */}
        {autoScrollEnabled ? (
          <View
            style={[
              styles.autoScrollPillWrap,
              { bottom: Math.max(insets.bottom, spacing.md) + 46 },
            ]}
            pointerEvents="box-none"
          >
            <View style={styles.autoScrollPill}>
              <Pressable
                onPress={handleToggleAutoScrollPause}
                style={({ pressed }) => [
                  styles.autoScrollIconBtn,
                  !autoScrollPaused && styles.autoScrollIconBtnActive,
                  pressed && styles.pressed,
                ]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={
                  autoScrollPaused ? 'Resume auto-scroll' : 'Pause auto-scroll'
                }
              >
                <Ionicons
                  name={autoScrollPaused ? 'play' : 'pause'}
                  size={14}
                  color={colors.textPrimary}
                />
              </Pressable>

              <Pressable
                onPress={handleDecreaseSpeed}
                disabled={clampedAutoScrollSpeed <= MIN_AUTO_SCROLL_SPEED}
                style={({ pressed }) => [
                  styles.autoScrollStepBtn,
                  clampedAutoScrollSpeed <= MIN_AUTO_SCROLL_SPEED &&
                    styles.autoScrollDisabled,
                  pressed && styles.pressed,
                ]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Decrease auto-scroll speed"
              >
                <Ionicons name="remove" size={14} color={colors.textSecondary} />
              </Pressable>

              <Text style={styles.autoScrollSpeedText}>
                {clampedAutoScrollSpeed}x
              </Text>

              <Pressable
                onPress={handleIncreaseSpeed}
                disabled={clampedAutoScrollSpeed >= MAX_AUTO_SCROLL_SPEED}
                style={({ pressed }) => [
                  styles.autoScrollStepBtn,
                  clampedAutoScrollSpeed >= MAX_AUTO_SCROLL_SPEED &&
                    styles.autoScrollDisabled,
                  pressed && styles.pressed,
                ]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Increase auto-scroll speed"
              >
                <Ionicons name="add" size={14} color={colors.textSecondary} />
              </Pressable>

              <View style={styles.autoScrollDivider} />

              <Pressable
                onPress={handleCloseAutoScroll}
                style={({ pressed }) => [
                  styles.autoScrollStepBtn,
                  pressed && styles.pressed,
                ]}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Stop auto-scroll"
              >
                <Ionicons name="close" size={14} color={colors.textTertiary} />
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    );
  }
);

WebtoonReader.displayName = 'WebtoonReader';

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  canvas: {
    flex: 1,
  },
  panelContainer: {
    overflow: 'hidden',
    alignSelf: 'center',
  },
  panelCropFrame: {
    flex: 1,
    overflow: 'hidden',
  },
  panelImage: {
    width: '100%',
    height: '100%',
  },
  panelPlaceholder: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#060608',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  placeholderPageText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  errorTile: {
    flex: 1,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderTopWidth: layout.hairline,
    borderBottomWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  errorHint: {
    fontSize: 12,
    color: colors.accent,
  },
  dividerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  dividerHairline: {
    flex: 1,
    height: layout.hairline,
    backgroundColor: colors.border,
  },
  dividerPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    maxWidth: '82%',
  },
  dividerText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    letterSpacing: 0.2,
  },
  continuousFooterWrap: {
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continuousStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  continuousStatusText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  continuousEndText: {
    fontSize: 13,
    color: colors.textTertiary,
  },
  continuousLoadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  continuousLoadPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  footerContainer: {
    paddingTop: spacing.xxxl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  footerCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
  },
  footerFinishedLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: colors.textTertiary,
  },
  footerNextTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: spacing.xs + 2,
  },
  pullTrack: {
    width: '100%',
    height: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    overflow: 'hidden',
    marginTop: spacing.md,
  },
  pullFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
  },
  nextChapterButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: 12,
    borderRadius: radii.pill,
    width: '100%',
  },
  nextChapterButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.72,
  },
  footerAutoHint: {
    marginTop: spacing.sm + 2,
    fontSize: 12,
    color: colors.textTertiary,
  },
  endOfSeriesWrap: {
    marginTop: spacing.md,
    alignItems: 'center',
    gap: spacing.xs,
  },
  endOfSeriesText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  autoScrollPillWrap: {
    position: 'absolute',
    right: spacing.md,
    zIndex: 8,
  },
  autoScrollPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(13, 13, 15, 0.88)',
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  autoScrollIconBtn: {
    width: 26,
    height: 26,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoScrollIconBtnActive: {
    backgroundColor: colors.accent,
  },
  autoScrollStepBtn: {
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoScrollDisabled: {
    opacity: 0.32,
  },
  autoScrollSpeedText: {
    minWidth: 24,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  autoScrollDivider: {
    width: layout.hairline,
    height: 14,
    backgroundColor: colors.border,
    marginHorizontal: 2,
  },
});
