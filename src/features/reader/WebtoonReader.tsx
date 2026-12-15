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
import type { PageImage } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';

const DEFAULT_PANEL_ASPECT_RATIO = 1.45;
const MIN_ZOOM = 1;
const MAX_ZOOM = 2.5;
const DOUBLE_TAP_ZOOM = 2;
const OVERSCROLL_TRIGGER_PX = 64;
const MAX_CACHED_RATIOS = 1000;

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
  /** Automatically trigger next chapter when scrolling past the end footer */
  autoNextChapter?: boolean;
  /** Enable top/bottom 25% tap zones to scroll by 75% viewport height */
  tapZonesEnabled?: boolean;
  /** Reader canvas background color (defaults to true OLED #000000) */
  backgroundColor?: string;
  /** Optional horizontal side padding in pixels (defaults to 0) */
  sidePadding?: number;
  /** Optional vertical gap between panels in pixels (defaults to 0) */
  panelGap?: number;
  /** True while the next chapter is actively being fetched */
  isLoadingNextChapter?: boolean;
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
  sharedHeaders?: Record<string, string>;
  backgroundColor: string;
}

const WebtoonPanelItem = React.memo<WebtoonPanelItemProps>(
  ({ page, panelWidth, panelGap, sharedHeaders, backgroundColor }) => {
    const [ratio, setRatio] = useState<number>(() => getInitialRatio(page));
    const [isLoaded, setIsLoaded] = useState<boolean>(
      () =>
        (typeof page.width === 'number' &&
          typeof page.height === 'number' &&
          page.width > 0 &&
          page.height > 0 &&
          aspectRatioCache.has(page.imageUrl)) ||
        false
    );
    const [hasError, setHasError] = useState(false);
    const [retryToken, setRetryToken] = useState(0);

    // Sync ratio if recycled cell receives a different page URL
    useEffect(() => {
      setRatio(getInitialRatio(page));
      setHasError(false);
    }, [page.imageUrl, page.width, page.height]);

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
        const { width, height } = event.source;
        if (width > 0 && height > 0) {
          const exactRatio = height / width;
          cacheAspectRatio(page.imageUrl, exactRatio);
          setRatio((prev) =>
            Math.abs(exactRatio - prev) > 0.004 ? exactRatio : prev
          );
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

    const panelHeight = Math.max(1, Math.round(panelWidth * ratio));

    return (
      <View
        style={[
          styles.panelContainer,
          {
            width: panelWidth,
            height: panelHeight,
            marginBottom: panelGap,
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
            <Image
              key={retryToken}
              source={imageSource}
              style={styles.panelImage}
              contentFit="contain"
              cachePolicy="memory-disk"
              recyclingKey={page.imageUrl}
              transition={0}
              onLoad={handleLoad}
              onError={handleError}
            />
            {!isLoaded ? (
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
      tapZonesEnabled = true,
      backgroundColor = colors.readerBlack,
      sidePadding = 0,
      panelGap = 0,
      isLoadingNextChapter = false,
      onPageChange,
      onToggleHud,
      onRequestNextChapter,
    },
    ref
  ) => {
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const panelWidth = Math.max(1, screenWidth - sidePadding * 2);

    const flatListRef = useRef<FlatList<PageImage>>(null);
    const scrollOffsetRef = useRef(0);
    const contentHeightRef = useRef(0);
    const layoutHeightRef = useRef(screenHeight);
    const atBottomOnDragStartRef = useRef(false);
    const autoTransitionFiredRef = useRef(false);
    const initialScrollDoneRef = useRef(false);

    // Keep latest callbacks in refs for stable FlatList/worklet bindings
    const onPageChangeRef = useRef(onPageChange);
    onPageChangeRef.current = onPageChange;

    const onToggleHudRef = useRef(onToggleHud);
    onToggleHudRef.current = onToggleHud;

    const onRequestNextChapterRef = useRef(onRequestNextChapter);
    onRequestNextChapterRef.current = onRequestNextChapter;

    // Reset auto-transition guard whenever chapter/pages change
    useEffect(() => {
      autoTransitionFiredRef.current = false;
    }, [pages, chapterLabel]);

    useEffect(() => {
      if (!isLoadingNextChapter) {
        autoTransitionFiredRef.current = false;
      }
    }, [isLoadingNextChapter]);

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
        if (pages.length === 0) {
          return;
        }
        const clamped = Math.max(0, Math.min(pages.length - 1, pageIndex));
        flatListRef.current?.scrollToIndex({
          index: clamped,
          animated,
          viewPosition: 0,
        });
      },
      [pages.length]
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
        pages.length > 0
      ) {
        initialScrollDoneRef.current = true;
        const clamped = Math.min(initialPageIndex, pages.length - 1);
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
    }, [initialPageIndex, pages.length]);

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

    // Stable viewability tracking (viewAreaCoverage handles ultra-tall webtoon strips)
    const viewabilityConfig = useRef({
      viewAreaCoveragePercentThreshold: 25,
      minimumViewTime: 50,
    }).current;

    const onViewableItemsChanged = useRef<
      NonNullable<FlatListProps<PageImage>['onViewableItemsChanged']>
    >(({ viewableItems }) => {
      if (viewableItems.length === 0) {
        return;
      }
      const firstVisible = viewableItems[0];
      if (typeof firstVisible?.index === 'number') {
        onPageChangeRef.current?.(firstVisible.index);
      }
    }).current;

    const triggerNextChapter = useCallback(() => {
      if (!hasNextChapter || isLoadingNextChapter || autoTransitionFiredRef.current) {
        return;
      }
      autoTransitionFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onRequestNextChapterRef.current?.();
    }, [hasNextChapter, isLoadingNextChapter]);

    const handleScroll = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } =
          event.nativeEvent;
        scrollOffsetRef.current = contentOffset.y;
        contentHeightRef.current = contentSize.height;
        layoutHeightRef.current = layoutMeasurement.height;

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
        autoNextChapter,
        hasNextChapter,
        isLoadingNextChapter,
        pages.length,
        pullProgressShared,
        triggerNextChapter,
      ]
    );

    const handleScrollBeginDrag = useCallback(() => {
      const distanceFromBottom =
        contentHeightRef.current -
        (scrollOffsetRef.current + layoutHeightRef.current);
      atBottomOnDragStartRef.current =
        contentHeightRef.current > 0 && distanceFromBottom <= 8;
    }, []);

    const handleScrollEndDrag = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (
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

    const keyExtractor = useCallback(
      (item: PageImage) => `${item.index}:${item.imageUrl}`,
      []
    );

    const renderItem = useCallback(
      ({ item }: ListRenderItemInfo<PageImage>) => (
        <WebtoonPanelItem
          page={item}
          panelWidth={panelWidth}
          panelGap={panelGap}
          sharedHeaders={headers}
          backgroundColor={backgroundColor}
        />
      ),
      [panelWidth, panelGap, headers, backgroundColor]
    );

    const renderFooter = useCallback(() => {
      if (pages.length === 0) {
        return null;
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
      pages.length,
      insets.bottom,
      chapterLabel,
      hasNextChapter,
      nextChapterLabel,
      autoNextChapter,
      pullProgressStyle,
      triggerNextChapter,
      isLoadingNextChapter,
    ]);

    return (
      <View style={[styles.container, { backgroundColor }]}>
        <GestureDetector gesture={composedGesture}>
          <Animated.View style={[styles.canvas, zoomAnimatedStyle]}>
            <FlatList
              ref={flatListRef}
              data={pages}
              renderItem={renderItem}
              keyExtractor={keyExtractor}
              contentContainerStyle={
                sidePadding > 0
                  ? { paddingHorizontal: sidePadding, backgroundColor }
                  : { backgroundColor }
              }
              showsVerticalScrollIndicator={false}
              contentInsetAdjustmentBehavior="never"
              overScrollMode="always"
              bounces
              windowSize={7}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              updateCellsBatchingPeriod={30}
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
    opacity: 0.75,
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
});
