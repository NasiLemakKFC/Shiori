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
import type { CropBorderMode } from './WebtoonReader';
import {
  clearReaderImageMemoryCache,
  isDefinitelyStaticImageUrl,
  isLikelyAnimatedImageUrl,
  markAnimatedImageUrl,
} from './readerMemory';

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const DOUBLE_TAP_ZOOM = 2.25;
const PREV_OVERSCROLL_TRIGGER_PX = 60;

type MangaSlideItem =
  | { kind: 'page'; key: string; page: PageImage }
  | { kind: 'transition'; key: string };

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

export interface MangaRtlReaderProps {
  pages: readonly PageImage[];
  /** Initial 0-based page index when opening or switching into Manga RTL mode */
  initialPageIndex?: number;
  /** Shared fallback HTTP headers for image requests */
  headers?: Record<string, string>;
  /** Display label for the current chapter (e.g. "Chapter 42") */
  chapterLabel?: string;
  /** Display label for the next chapter (e.g. "Chapter 43") */
  nextChapterLabel?: string | null;
  /** Display label for the previous chapter (e.g. "Chapter 41") */
  prevChapterLabel?: string | null;
  hasNextChapter?: boolean;
  hasPrevChapter?: boolean;
  /** Automatically trigger next chapter when swiping/tapping past the last page */
  autoNextChapter?: boolean;
  /** Enable RTL tap zones: left 30% next, right 30% prev, center 40% HUD */
  tapZonesEnabled?: boolean;
  /** Reader canvas background color (defaults to true OLED #000000) */
  backgroundColor?: string;
  /** Border crop mode for trimming page margins (defaults to 'seamless') */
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

export interface MangaRtlReaderHandle {
  scrollToPage: (pageIndex: number, animated?: boolean) => void;
  resetZoom: () => void;
}

interface ZoomableMangaPageProps {
  page: PageImage;
  width: number;
  height: number;
  isActive: boolean;
  isAppActive: boolean;
  resetToken: number;
  sharedHeaders?: Record<string, string>;
  backgroundColor: string;
  cropBorders: CropBorderMode;
  tapZonesEnabled: boolean;
  onZoomStateChange: (zoomed: boolean) => void;
  onTapNext: () => void;
  onTapPrev: () => void;
  onToggleHud: () => void;
}

const ZoomableMangaPage = React.memo<ZoomableMangaPageProps>(
  ({
    page,
    width,
    height,
    isActive,
    isAppActive,
    resetToken,
    sharedHeaders,
    backgroundColor,
    cropBorders,
    tapZonesEnabled,
    onZoomStateChange,
    onTapNext,
    onTapPrev,
    onToggleHud,
  }) => {
    const [isLoaded, setIsLoaded] = useState(false);
    const [hasError, setHasError] = useState(false);
    const [retryToken, setRetryToken] = useState(0);
    const [isAnimated, setIsAnimated] = useState<boolean>(() =>
      isLikelyAnimatedImageUrl(page.imageUrl)
    );
    const wasAnimatedMountedRef = useRef(false);

    // Strict RAM policy: animated panels AND non-static URLs (.webp / extensionless)
    // mount <Image> ONLY while active & foregrounded so off-screen animated pages
    // never decode into iOS RAM before the user reaches them.
    const isStaticUrl = isDefinitelyStaticImageUrl(page.imageUrl);
    const shouldMountImage =
      isAnimated || !isStaticUrl ? isActive && isAppActive : true;

    const scale = useSharedValue(MIN_ZOOM);
    const savedScale = useSharedValue(MIN_ZOOM);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);
    const savedTranslateX = useSharedValue(0);
    const savedTranslateY = useSharedValue(0);
    const isZoomedShared = useSharedValue(false);

    const notifyZoomJS = useCallback(
      (zoomed: boolean) => {
        onZoomStateChange(zoomed);
      },
      [onZoomStateChange]
    );

    const resetTransform = useCallback(() => {
      scale.value = MIN_ZOOM;
      savedScale.value = MIN_ZOOM;
      translateX.value = 0;
      translateY.value = 0;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
      if (isZoomedShared.value) {
        isZoomedShared.value = false;
        onZoomStateChange(false);
      }
    }, [
      scale,
      savedScale,
      translateX,
      translateY,
      savedTranslateX,
      savedTranslateY,
      isZoomedShared,
      onZoomStateChange,
    ]);

    // Reset zoom whenever page becomes inactive or explicit resetToken bumps
    useEffect(() => {
      if (!isActive) {
        resetTransform();
      }
    }, [isActive, resetTransform]);

    useEffect(() => {
      if (resetToken > 0) {
        resetTransform();
      }
    }, [resetToken, resetTransform]);

    useEffect(() => {
      setIsLoaded(false);
      setHasError(false);
      setIsAnimated(isLikelyAnimatedImageUrl(page.imageUrl));
    }, [page.imageUrl]);

    // When an animated page unmounts offscreen or on background, reset load state
    // and flush SDWebImage's memory cache (throttled) to reclaim frame buffers.
    useEffect(() => {
      if (isAnimated && shouldMountImage) {
        wasAnimatedMountedRef.current = true;
      } else if (wasAnimatedMountedRef.current) {
        wasAnimatedMountedRef.current = false;
        setIsLoaded(false);
        clearReaderImageMemoryCache();
      }
    }, [isAnimated, shouldMountImage]);

    useEffect(() => {
      return () => {
        if (wasAnimatedMountedRef.current) {
          wasAnimatedMountedRef.current = false;
          clearReaderImageMemoryCache();
        }
      };
    }, [page.imageUrl]);

    const handleLoad = useCallback(
      (event: ImageLoadEventData) => {
        setIsLoaded(true);
        setHasError(false);
        const { isAnimated: sourceAnimated, mediaType } = event.source;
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

    const handleSingleTapJS = useCallback(
      (absoluteX: number) => {
        if (!tapZonesEnabled) {
          onToggleHud();
          return;
        }
        const leftZone = width * 0.3;
        const rightZone = width * 0.7;
        if (absoluteX < leftZone) {
          // RTL: Left 30% advances to next page
          onTapNext();
        } else if (absoluteX > rightZone) {
          // RTL: Right 30% goes to previous page
          onTapPrev();
        } else {
          // Center 40% toggles HUD
          onToggleHud();
        }
      },
      [tapZonesEnabled, width, onTapNext, onTapPrev, onToggleHud]
    );

    const pinchGesture = usePinchGesture({
      onBegin: () => {
        'worklet';
        savedScale.value = scale.value;
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
      },
      onUpdate: (event) => {
        'worklet';
        const nextScale = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, savedScale.value * event.scale)
        );
        scale.value = nextScale;

        const maxX = (width * (nextScale - 1)) / 2;
        const maxY = (height * (nextScale - 1)) / 2;
        translateX.value = Math.max(-maxX, Math.min(maxX, savedTranslateX.value));
        translateY.value = Math.max(-maxY, Math.min(maxY, savedTranslateY.value));

        const zoomed = nextScale > 1.02;
        if (isZoomedShared.value !== zoomed) {
          isZoomedShared.value = zoomed;
          scheduleOnRN(notifyZoomJS, zoomed);
        }
      },
      onDeactivate: () => {
        'worklet';
        if (scale.value <= 1.04) {
          scale.value = withSpring(MIN_ZOOM, { damping: 20, stiffness: 260 });
          translateX.value = withSpring(0, { damping: 20, stiffness: 260 });
          translateY.value = withSpring(0, { damping: 20, stiffness: 260 });
          savedScale.value = MIN_ZOOM;
          savedTranslateX.value = 0;
          savedTranslateY.value = 0;
          if (isZoomedShared.value) {
            isZoomedShared.value = false;
            scheduleOnRN(notifyZoomJS, false);
          }
        } else {
          savedScale.value = scale.value;
          savedTranslateX.value = translateX.value;
          savedTranslateY.value = translateY.value;
        }
      },
    });

    // Full 2D pan active ONLY while zoomed in; disabled at 1x so horizontal paging stays native
    const panGesture = usePanGesture({
      enabled: isZoomedShared,
      onBegin: () => {
        'worklet';
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
      },
      onUpdate: (event) => {
        'worklet';
        const maxX = (width * (scale.value - 1)) / 2;
        const maxY = (height * (scale.value - 1)) / 2;
        translateX.value = Math.max(
          -maxX,
          Math.min(maxX, savedTranslateX.value + event.translationX)
        );
        translateY.value = Math.max(
          -maxY,
          Math.min(maxY, savedTranslateY.value + event.translationY)
        );
      },
      onDeactivate: () => {
        'worklet';
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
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
          translateY.value = withTiming(0, { duration: 200 });
          savedScale.value = MIN_ZOOM;
          savedTranslateX.value = 0;
          savedTranslateY.value = 0;
          if (isZoomedShared.value) {
            isZoomedShared.value = false;
            scheduleOnRN(notifyZoomJS, false);
          }
        } else {
          const targetScale = DOUBLE_TAP_ZOOM;
          const maxX = (width * (targetScale - 1)) / 2;
          const maxY = (height * (targetScale - 1)) / 2;
          const targetX = Math.max(
            -maxX,
            Math.min(maxX, (width / 2 - event.x) * (targetScale - 1))
          );
          const targetY = Math.max(
            -maxY,
            Math.min(maxY, (height / 2 - event.y) * (targetScale - 1))
          );
          scale.value = withTiming(targetScale, { duration: 200 });
          translateX.value = withTiming(targetX, { duration: 200 });
          translateY.value = withTiming(targetY, { duration: 200 });
          savedScale.value = targetScale;
          savedTranslateX.value = targetX;
          savedTranslateY.value = targetY;
          if (!isZoomedShared.value) {
            isZoomedShared.value = true;
            scheduleOnRN(notifyZoomJS, true);
          }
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
        // Use absoluteX (physical screen coordinate) so inverted FlatList never flips tap zones
        scheduleOnRN(handleSingleTapJS, event.absoluteX);
      },
    });

    const tapGestures = useExclusiveGestures(doubleTapGesture, singleTapGesture);
    const composedGesture = useSimultaneousGestures(
      pinchGesture,
      panGesture,
      tapGestures
    );

    const animatedStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    }));

    const handleRetry = useCallback(() => {
      void Haptics.selectionAsync();
      setHasError(false);
      setIsLoaded(false);
      setRetryToken((n) => n + 1);
    }, []);

    const cropScale =
      cropBorders === 'strong' ? 1.06 : cropBorders === 'seamless' ? 1.02 : 1;

    return (
      <View style={[styles.pageFrame, { width, height, backgroundColor }]}>
        <GestureDetector gesture={composedGesture}>
          <Animated.View style={[styles.pageCanvas, animatedStyle]}>
            {hasError ? (
              <Pressable
                onPress={handleRetry}
                style={styles.errorContainer}
                accessibilityRole="button"
                accessibilityLabel={`Retry loading page ${page.index + 1}`}
              >
                <Ionicons
                  name="refresh-circle-outline"
                  size={34}
                  color={colors.textSecondary}
                />
                <Text style={styles.errorTitle}>
                  Failed to load page {page.index + 1}
                </Text>
                <Text style={styles.errorHint}>Tap to retry</Text>
              </Pressable>
            ) : (
              <>
                <View style={styles.pageCropViewport}>
                  {shouldMountImage ? (
                    <Image
                      key={retryToken}
                      source={imageSource}
                      style={[
                        styles.pageImage,
                        cropScale !== 1
                          ? { transform: [{ scale: cropScale }] }
                          : null,
                      ]}
                      contentFit="contain"
                      cachePolicy="disk"
                      autoplay
                      allowDownscaling
                      useAppleWebpCodec
                      enforceEarlyResizing={
                        !isAnimated && isDefinitelyStaticImageUrl(page.imageUrl)
                      }
                      decodeFormat={isAnimated ? 'argb' : 'rgb'}
                      recyclingKey={page.imageUrl}
                      transition={0}
                      onLoad={handleLoad}
                      onError={() => {
                        setIsLoaded(true);
                        setHasError(true);
                      }}
                    />
                  ) : null}
                </View>
                {shouldMountImage && !isLoaded ? (
                  <View style={styles.loadingOverlay} pointerEvents="none">
                    <ActivityIndicator size="small" color={colors.textMuted} />
                    <Text style={styles.loadingPageNum}>{page.index + 1}</Text>
                  </View>
                ) : null}
              </>
            )}
          </Animated.View>
        </GestureDetector>
      </View>
    );
  }
);

ZoomableMangaPage.displayName = 'ZoomableMangaPage';

export const MangaRtlReader = forwardRef<
  MangaRtlReaderHandle,
  MangaRtlReaderProps
>(
  (
    {
      pages,
      initialPageIndex = 0,
      headers,
      chapterLabel = 'Current Chapter',
      nextChapterLabel,
      hasNextChapter = false,
      hasPrevChapter = false,
      autoNextChapter = true,
      tapZonesEnabled = true,
      backgroundColor = colors.readerBlack,
      cropBorders = 'seamless',
      isLoadingNextChapter = false,
      isAppActive = true,
      onPageChange,
      onToggleHud,
      onRequestNextChapter,
      onRequestPrevChapter,
    },
    ref
  ) => {
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();
    const flatListRef = useRef<FlatList<MangaSlideItem>>(null);

    const clampedInitial =
      pages.length > 0
        ? Math.max(0, Math.min(pages.length - 1, initialPageIndex))
        : 0;

    const [activePageIndex, setActivePageIndex] = useState(clampedInitial);
    const [isPageZoomed, setIsPageZoomed] = useState(false);
    const [zoomResetToken, setZoomResetToken] = useState(0);

    const activePageRef = useRef(clampedInitial);
    const nextTransitionFiredRef = useRef(false);
    const prevTransitionFiredRef = useRef(false);

    const onPageChangeRef = useRef(onPageChange);
    onPageChangeRef.current = onPageChange;

    const onToggleHudRef = useRef(onToggleHud);
    onToggleHudRef.current = onToggleHud;

    const onRequestNextChapterRef = useRef(onRequestNextChapter);
    onRequestNextChapterRef.current = onRequestNextChapter;

    const onRequestPrevChapterRef = useRef(onRequestPrevChapter);
    onRequestPrevChapterRef.current = onRequestPrevChapter;

    const autoNextChapterRef = useRef(autoNextChapter);
    autoNextChapterRef.current = autoNextChapter;

    const hasNextChapterRef = useRef(hasNextChapter);
    hasNextChapterRef.current = hasNextChapter;

    const isLoadingNextRef = useRef(isLoadingNextChapter);
    isLoadingNextRef.current = isLoadingNextChapter;

    useEffect(() => {
      nextTransitionFiredRef.current = false;
      prevTransitionFiredRef.current = false;
    }, [pages, chapterLabel]);

    useEffect(() => {
      if (!isLoadingNextChapter) {
        nextTransitionFiredRef.current = false;
      }
    }, [isLoadingNextChapter]);

    const slides = useMemo<MangaSlideItem[]>(() => {
      const items: MangaSlideItem[] = pages.map((page) => ({
        kind: 'page',
        key: `${page.index}:${page.imageUrl}`,
        page,
      }));
      if (pages.length > 0) {
        items.push({ kind: 'transition', key: '__chapter_transition__' });
      }
      return items;
    }, [pages]);

    const triggerNextChapter = useCallback(() => {
      if (
        !hasNextChapterRef.current ||
        isLoadingNextRef.current ||
        nextTransitionFiredRef.current
      ) {
        return;
      }
      nextTransitionFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onRequestNextChapterRef.current?.();
    }, []);

    const triggerPrevChapter = useCallback(() => {
      if (!hasPrevChapter || prevTransitionFiredRef.current) {
        return;
      }
      prevTransitionFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onRequestPrevChapterRef.current?.();
    }, [hasPrevChapter]);

    const resetZoom = useCallback(() => {
      setIsPageZoomed(false);
      setZoomResetToken((n) => n + 1);
    }, []);

    const scrollToPage = useCallback(
      (pageIndex: number, animated = false) => {
        if (pages.length === 0) {
          return;
        }
        const clamped = Math.max(0, Math.min(pages.length - 1, pageIndex));
        activePageRef.current = clamped;
        setActivePageIndex(clamped);
        setIsPageZoomed(false);
        flatListRef.current?.scrollToIndex({
          index: clamped,
          animated,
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

    const handleTapNext = useCallback(() => {
      if (pages.length === 0) {
        return;
      }
      const nextIndex = activePageRef.current + 1;
      if (nextIndex < pages.length) {
        scrollToPage(nextIndex, true);
        onPageChangeRef.current?.(nextIndex);
      } else if (hasNextChapterRef.current) {
        if (autoNextChapterRef.current) {
          triggerNextChapter();
        } else {
          flatListRef.current?.scrollToIndex({
            index: pages.length,
            animated: true,
          });
        }
      } else {
        flatListRef.current?.scrollToIndex({
          index: pages.length,
          animated: true,
        });
      }
    }, [pages.length, scrollToPage, triggerNextChapter]);

    const handleTapPrev = useCallback(() => {
      if (pages.length === 0) {
        return;
      }
      const prevIndex = activePageRef.current - 1;
      if (prevIndex >= 0) {
        scrollToPage(prevIndex, true);
        onPageChangeRef.current?.(prevIndex);
      } else if (hasPrevChapter) {
        triggerPrevChapter();
      }
    }, [pages.length, scrollToPage, hasPrevChapter, triggerPrevChapter]);

    const handleToggleHud = useCallback(() => {
      onToggleHudRef.current?.();
    }, []);

    const handleScroll = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        // In inverted horizontal FlatList, overscrolling past index 0 yields negative contentOffset.x
        const offsetX = event.nativeEvent.contentOffset.x;
        if (
          hasPrevChapter &&
          offsetX < -PREV_OVERSCROLL_TRIGGER_PX &&
          !prevTransitionFiredRef.current
        ) {
          triggerPrevChapter();
        }
      },
      [hasPrevChapter, triggerPrevChapter]
    );

    const viewabilityConfig = useRef({
      itemVisiblePercentThreshold: 60,
    }).current;

    const onViewableItemsChanged = useRef<
      NonNullable<FlatListProps<MangaSlideItem>['onViewableItemsChanged']>
    >(({ viewableItems }) => {
      const primary = viewableItems[0];
      if (!primary || typeof primary.index !== 'number') {
        return;
      }
      const slide = primary.item;
      if (slide.kind === 'transition') {
        setIsPageZoomed(false);
        if (autoNextChapterRef.current && hasNextChapterRef.current) {
          triggerNextChapter();
        }
        return;
      }

      const pageIdx = slide.page.index;
      if (activePageRef.current !== pageIdx) {
        activePageRef.current = pageIdx;
        setActivePageIndex(pageIdx);
        onPageChangeRef.current?.(pageIdx);
      }
    }).current;

    const getItemLayout = useCallback(
      (_data: ArrayLike<MangaSlideItem> | null | undefined, index: number) => ({
        length: screenWidth,
        offset: screenWidth * index,
        index,
      }),
      [screenWidth]
    );

    const keyExtractor = useCallback((item: MangaSlideItem) => item.key, []);

    const handleReturnToLastPage = useCallback(() => {
      if (pages.length > 0) {
        scrollToPage(pages.length - 1, true);
      }
    }, [pages.length, scrollToPage]);

    const renderItem = useCallback(
      ({ item }: ListRenderItemInfo<MangaSlideItem>) => {
        if (item.kind === 'transition') {
          return (
            <Pressable
              onPress={handleToggleHud}
              style={[
                styles.transitionSlide,
                {
                  width: screenWidth,
                  height: screenHeight,
                  backgroundColor,
                },
              ]}
            >
              <View style={styles.transitionCard}>
                <Text style={styles.transitionFinishedLabel}>
                  Finished {chapterLabel}
                </Text>

                {hasNextChapter ? (
                  <>
                    <Text style={styles.transitionNextTitle} numberOfLines={2}>
                      Next: {nextChapterLabel ?? 'Next Chapter'}
                    </Text>

                    <Pressable
                      onPress={triggerNextChapter}
                      disabled={isLoadingNextChapter}
                      style={({ pressed }) => [
                        styles.transitionPrimaryButton,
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
                          <Text style={styles.transitionPrimaryText}>
                            Loading next chapter...
                          </Text>
                        </>
                      ) : (
                        <>
                          <Ionicons
                            name="arrow-back"
                            size={16}
                            color={colors.textPrimary}
                          />
                          <Text style={styles.transitionPrimaryText}>
                            Continue to Next Chapter
                          </Text>
                        </>
                      )}
                    </Pressable>
                  </>
                ) : (
                  <View style={styles.endWrap}>
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={28}
                      color={colors.textTertiary}
                    />
                    <Text style={styles.endText}>
                      No newer chapters available
                    </Text>
                  </View>
                )}

                <Pressable
                  onPress={handleReturnToLastPage}
                  style={({ pressed }) => [
                    styles.returnButton,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Return to last page"
                >
                  <Text style={styles.returnButtonText}>Back to last page</Text>
                  <Ionicons
                    name="arrow-forward"
                    size={14}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
            </Pressable>
          );
        }

        return (
          <ZoomableMangaPage
            page={item.page}
            width={screenWidth}
            height={screenHeight}
            isActive={activePageIndex === item.page.index}
            isAppActive={isAppActive}
            resetToken={zoomResetToken}
            sharedHeaders={headers}
            backgroundColor={backgroundColor}
            cropBorders={cropBorders}
            tapZonesEnabled={tapZonesEnabled}
            onZoomStateChange={setIsPageZoomed}
            onTapNext={handleTapNext}
            onTapPrev={handleTapPrev}
            onToggleHud={handleToggleHud}
          />
        );
      },
      [
        screenWidth,
        screenHeight,
        backgroundColor,
        cropBorders,
        chapterLabel,
        hasNextChapter,
        nextChapterLabel,
        isLoadingNextChapter,
        triggerNextChapter,
        handleReturnToLastPage,
        handleToggleHud,
        activePageIndex,
        isAppActive,
        zoomResetToken,
        headers,
        tapZonesEnabled,
        handleTapNext,
        handleTapPrev,
      ]
    );

    return (
      <View style={[styles.container, { backgroundColor }]}>
        <FlatList
          ref={flatListRef}
          data={slides}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          horizontal
          pagingEnabled
          inverted
          scrollEnabled={!isPageZoomed}
          showsHorizontalScrollIndicator={false}
          scrollsToTop={false}
          contentInsetAdjustmentBehavior="never"
          initialScrollIndex={clampedInitial}
          getItemLayout={getItemLayout}
          windowSize={2}
          initialNumToRender={1}
          maxToRenderPerBatch={1}
          removeClippedSubviews={false}
          viewabilityConfig={viewabilityConfig}
          onViewableItemsChanged={onViewableItemsChanged}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          decelerationRate="fast"
        />
      </View>
    );
  }
);

MangaRtlReader.displayName = 'MangaRtlReader';

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  pageFrame: {
    overflow: 'hidden',
  },
  pageCanvas: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageCropViewport: {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageImage: {
    width: '100%',
    height: '100%',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  loadingPageNum: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  errorContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.xs,
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  errorHint: {
    fontSize: 13,
    color: colors.accent,
  },
  transitionSlide: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  transitionCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
  },
  transitionFinishedLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: colors.textTertiary,
  },
  transitionNextTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  transitionPrimaryButton: {
    marginTop: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: 13,
    borderRadius: radii.pill,
    width: '100%',
  },
  transitionPrimaryText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.72,
  },
  endWrap: {
    marginTop: spacing.lg,
    alignItems: 'center',
    gap: spacing.xs,
  },
  endText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  returnButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  returnButtonText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
});
