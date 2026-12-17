import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  GestureDetector,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { AnimatedPressable, SPRING_SNAPPY } from '../../components/motion';
import type { ReadingMode } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';

export interface ReaderHudProps {
  visible: boolean;
  mangaTitle: string;
  chapterTitle: string;
  /** Current 0-based page index */
  currentPage: number;
  totalPages: number;
  readingMode: ReadingMode;
  showPageNumber: boolean;
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  onBack: () => void;
  onToggleReadingMode: () => void;
  onOpenSettings: () => void;
  /** Optional handler to open the in-reader Chapters drawer */
  onOpenChapters?: () => void;
  /** Whether Webtoon auto-scroll is currently active */
  autoScrollEnabled?: boolean;
  /** Optional handler to toggle Webtoon auto-scroll */
  onToggleAutoScroll?: () => void;
  /** Called when the user scrubs or taps the page scrubber (0-based index) */
  onSeekPage: (pageIndex: number) => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
}

const THUMB_SIZE = 18;
const TRACK_HEIGHT = 4;
const HEADER_BUTTON_HIT_SLOP = { top: 12, bottom: 12, left: 10, right: 10 } as const;
const MODE_PILL_HIT_SLOP = { top: 10, bottom: 10, left: 6, right: 6 } as const;

export const ReaderHud: React.FC<ReaderHudProps> = ({
  visible,
  mangaTitle,
  chapterTitle,
  currentPage,
  totalPages,
  readingMode,
  showPageNumber,
  hasPrevChapter,
  hasNextChapter,
  onBack,
  onToggleReadingMode,
  onOpenSettings,
  onOpenChapters,
  autoScrollEnabled = false,
  onToggleAutoScroll,
  onSeekPage,
  onPrevChapter,
  onNextChapter,
}) => {
  const insets = useSafeAreaInsets();
  const isRtl = readingMode === 'manga_rtl';
  const maxPageIndex = Math.max(0, totalPages - 1);

  const hudProgress = useSharedValue(visible ? 1 : 0);
  const trackWidthShared = useSharedValue(0);
  const isScrubbingShared = useSharedValue(false);
  const scrubRatioShared = useSharedValue(
    maxPageIndex > 0 ? Math.min(1, Math.max(0, currentPage / maxPageIndex)) : 0,
  );

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPreviewPage, setScrubPreviewPage] = useState(currentPage);
  const lastHapticPageRef = useRef(currentPage);

  useEffect(() => {
    hudProgress.value = withTiming(visible ? 1 : 0, {
      duration: 210,
      easing: Easing.out(Easing.cubic),
    });
  }, [visible, hudProgress]);

  useEffect(() => {
    if (!isScrubbing) {
      const ratio =
        maxPageIndex > 0
          ? Math.min(1, Math.max(0, currentPage / maxPageIndex))
          : 0;
      scrubRatioShared.value = ratio;
      setScrubPreviewPage(currentPage);
    }
  }, [currentPage, maxPageIndex, isScrubbing, scrubRatioShared]);

  const handleTrackLayout = useCallback(
    (e: LayoutChangeEvent) => {
      trackWidthShared.value = e.nativeEvent.layout.width;
    },
    [trackWidthShared],
  );

  const notifyScrubStart = useCallback((pageIdx: number) => {
    setIsScrubbing(true);
    setScrubPreviewPage(pageIdx);
    lastHapticPageRef.current = pageIdx;
    void Haptics.selectionAsync();
  }, []);

  const notifyScrubMove = useCallback((pageIdx: number) => {
    setScrubPreviewPage(pageIdx);
    if (lastHapticPageRef.current !== pageIdx) {
      lastHapticPageRef.current = pageIdx;
      void Haptics.selectionAsync();
    }
  }, []);

  const notifyScrubCommit = useCallback(
    (pageIdx: number) => {
      setIsScrubbing(false);
      setScrubPreviewPage(pageIdx);
      onSeekPage(pageIdx);
    },
    [onSeekPage],
  );

  const notifyScrubCancel = useCallback(() => {
    setIsScrubbing(false);
  }, []);

  const panGesture = usePanGesture({
    minDistance: 0,
    onBegin: (event) => {
      'worklet';
      const width = trackWidthShared.value;
      if (width <= 0 || maxPageIndex <= 0) {
        return;
      }
      isScrubbingShared.value = true;
      const clampedX = Math.max(0, Math.min(width, event.x));
      const rawRatio = clampedX / width;
      const pageRatio = isRtl ? 1 - rawRatio : rawRatio;
      scrubRatioShared.value = pageRatio;
      const targetPage = Math.round(pageRatio * maxPageIndex);
      scheduleOnRN(notifyScrubStart, targetPage);
    },
    onUpdate: (event) => {
      'worklet';
      const width = trackWidthShared.value;
      if (width <= 0 || maxPageIndex <= 0) {
        return;
      }
      const clampedX = Math.max(0, Math.min(width, event.x));
      const rawRatio = clampedX / width;
      const pageRatio = isRtl ? 1 - rawRatio : rawRatio;
      scrubRatioShared.value = pageRatio;
      const targetPage = Math.round(pageRatio * maxPageIndex);
      scheduleOnRN(notifyScrubMove, targetPage);
    },
    onFinalize: (event) => {
      'worklet';
      isScrubbingShared.value = false;
      const width = trackWidthShared.value;
      if (width <= 0 || maxPageIndex <= 0) {
        scheduleOnRN(notifyScrubCancel);
        return;
      }
      const clampedX = Math.max(0, Math.min(width, event.x));
      const rawRatio = clampedX / width;
      const pageRatio = isRtl ? 1 - rawRatio : rawRatio;
      scrubRatioShared.value = pageRatio;
      const targetPage = Math.round(pageRatio * maxPageIndex);
      scheduleOnRN(notifyScrubCommit, targetPage);
    },
  });

  const tapGesture = useTapGesture({
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) {
        return;
      }
      const width = trackWidthShared.value;
      if (width <= 0 || maxPageIndex <= 0) {
        return;
      }
      const clampedX = Math.max(0, Math.min(width, event.x));
      const rawRatio = clampedX / width;
      const pageRatio = isRtl ? 1 - rawRatio : rawRatio;
      scrubRatioShared.value = pageRatio;
      const targetPage = Math.round(pageRatio * maxPageIndex);
      scheduleOnRN(notifyScrubCommit, targetPage);
    },
  });

  const scrubberGesture = useSimultaneousGestures(panGesture, tapGesture);

  const topBarAnimStyle = useAnimatedStyle(() => ({
    opacity: hudProgress.value,
    transform: [
      {
        translateY: interpolate(hudProgress.value, [0, 1], [-180, 0]),
      },
    ],
  }));

  const bottomBarAnimStyle = useAnimatedStyle(() => ({
    opacity: hudProgress.value,
    transform: [
      {
        translateY: interpolate(hudProgress.value, [0, 1], [130, 0]),
      },
    ],
  }));

  const badgeAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(hudProgress.value, [0, 0.35], [1, 0]),
  }));

  const activeFillAnimStyle = useAnimatedStyle(() => {
    const width = trackWidthShared.value;
    const fillWidth = Math.max(
      0,
      Math.min(width, scrubRatioShared.value * width),
    );
    if (isRtl) {
      return {
        width: fillWidth,
        right: 0,
        left: undefined,
      };
    }
    return {
      width: fillWidth,
      left: 0,
      right: undefined,
    };
  });

  const thumbAnimStyle = useAnimatedStyle(() => {
    const width = trackWidthShared.value;
    const visualRatio = isRtl
      ? 1 - scrubRatioShared.value
      : scrubRatioShared.value;
    const xPos = visualRatio * width - THUMB_SIZE / 2;
    return {
      transform: [
        { translateX: xPos },
        {
          scale: withSpring(isScrubbingShared.value ? 1.28 : 1, SPRING_SNAPPY),
        },
      ],
    };
  });

  const displayedPage = isScrubbing ? scrubPreviewPage : currentPage;
  const displayHumanPage =
    totalPages > 0 ? Math.min(totalPages, displayedPage + 1) : 0;

  const handlePrevChapterPress = useCallback(() => {
    if (!hasPrevChapter) {
      return;
    }
    onPrevChapter();
  }, [hasPrevChapter, onPrevChapter]);

  const handleNextChapterPress = useCallback(() => {
    if (!hasNextChapter) {
      return;
    }
    onNextChapter();
  }, [hasNextChapter, onNextChapter]);

  return (
    <View style={styles.root} pointerEvents="box-none">
      {/* Top Bar */}
      <Animated.View
        style={[styles.topBarWrapper, topBarAnimStyle]}
        pointerEvents={visible ? 'auto' : 'none'}
      >
        <BlurView intensity={70} tint="dark" style={styles.blurFill}>
          <View
            onStartShouldSetResponder={() => true}
            style={[
              styles.topBarInner,
              { paddingTop: insets.top + spacing.lg },
            ]}
          >
            <AnimatedPressable
              onPress={onBack}
              hitSlop={HEADER_BUTTON_HIT_SLOP}
              pressScale={0.92}
              haptic="light"
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons
                name="chevron-back"
                size={26}
                color={colors.textPrimary}
              />
            </AnimatedPressable>

            <View style={styles.titleBlock}>
              <Text style={styles.mangaTitle} numberOfLines={1}>
                {mangaTitle}
              </Text>
              <Text style={styles.chapterTitle} numberOfLines={1}>
                {chapterTitle}
              </Text>
            </View>

            <AnimatedPressable
              onPress={onToggleReadingMode}
              hitSlop={MODE_PILL_HIT_SLOP}
              pressScale={0.92}
              haptic="light"
              style={styles.modePill}
              accessibilityRole="button"
              accessibilityLabel={`Switch reading mode, current: ${readingMode === 'webtoon' ? 'Webtoon' : 'Manga RTL'}`}
            >
              <Ionicons
                name={
                  readingMode === 'webtoon' ? 'swap-vertical' : 'book-outline'
                }
                size={14}
                color={colors.accent}
              />
              <Text style={styles.modePillText}>
                {readingMode === 'webtoon' ? 'Webtoon' : 'Manga RTL'}
              </Text>
            </AnimatedPressable>

            <AnimatedPressable
              onPress={onOpenSettings}
              hitSlop={HEADER_BUTTON_HIT_SLOP}
              pressScale={0.92}
              haptic="light"
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Reader settings"
            >
              <Ionicons
                name="settings-outline"
                size={23}
                color={colors.textPrimary}
              />
            </AnimatedPressable>
          </View>
        </BlurView>
      </Animated.View>

      {/* Subtle Floating Page Badge (visible only when HUD is hidden) */}
      {showPageNumber && totalPages > 0 ? (
        <Animated.View
          style={[
            styles.floatingBadgeWrap,
            { bottom: Math.max(insets.bottom, spacing.sm) + spacing.xs },
            badgeAnimStyle,
          ]}
          pointerEvents="none"
        >
          <View style={styles.floatingBadge}>
            <Text style={styles.floatingBadgeText}>
              {displayHumanPage} / {totalPages}
            </Text>
          </View>
        </Animated.View>
      ) : null}

      {/* Bottom Bar */}
      <Animated.View
        style={[styles.bottomBarWrapper, bottomBarAnimStyle]}
        pointerEvents={visible ? 'auto' : 'none'}
      >
        {isScrubbing && totalPages > 0 ? (
          <View style={styles.scrubTooltipRow} pointerEvents="none">
            <View style={styles.scrubTooltip}>
              <Text style={styles.scrubTooltipText}>
                Page {displayHumanPage} / {totalPages}
              </Text>
            </View>
          </View>
        ) : null}

        <BlurView intensity={70} tint="dark" style={styles.blurFill}>
          <View
            style={[
              styles.bottomBarInner,
              {
                paddingBottom:
                  Math.max(insets.bottom, spacing.md) + spacing.xs,
              },
            ]}
          >
            <View style={styles.controlsRow}>
              {/* Prev Chapter */}
              <AnimatedPressable
                onPress={handlePrevChapterPress}
                disabled={!hasPrevChapter}
                hitSlop={layout.hitSlop}
                pressScale={0.92}
                haptic="light"
                style={[
                  styles.chapterNavButton,
                  !hasPrevChapter && styles.disabledButton,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Previous chapter"
              >
                <Ionicons
                  name="play-skip-back"
                  size={18}
                  color={
                    hasPrevChapter ? colors.textPrimary : colors.textMuted
                  }
                />
              </AnimatedPressable>

              {/* Scrubber Bar */}
              <View style={styles.scrubberWrap}>
                <GestureDetector gesture={scrubberGesture}>
                  <View
                    style={styles.scrubberTouchArea}
                    onLayout={handleTrackLayout}
                  >
                    <View style={styles.scrubberTrack}>
                      <Animated.View
                        style={[styles.scrubberFill, activeFillAnimStyle]}
                      />
                    </View>
                    {totalPages > 0 ? (
                      <Animated.View
                        style={[styles.scrubberThumb, thumbAnimStyle]}
                      />
                    ) : null}
                  </View>
                </GestureDetector>
              </View>

              {/* Next Chapter */}
              <AnimatedPressable
                onPress={handleNextChapterPress}
                disabled={!hasNextChapter}
                hitSlop={layout.hitSlop}
                pressScale={0.92}
                haptic="light"
                style={[
                  styles.chapterNavButton,
                  !hasNextChapter && styles.disabledButton,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Next chapter"
              >
                <Ionicons
                  name="play-skip-forward"
                  size={18}
                  color={
                    hasNextChapter ? colors.textPrimary : colors.textMuted
                  }
                />
              </AnimatedPressable>
            </View>

            {/* Page Readout + Direction Indicator + Quick Actions */}
            <View style={styles.readoutRow}>
              <Text style={styles.directionHint}>
                {isRtl ? 'RTL  ←' : 'Webtoon  ↓'}
              </Text>
              <Text style={styles.pageReadout}>
                {totalPages > 0
                  ? `${displayHumanPage} / ${totalPages}`
                  : '-- / --'}
              </Text>
              <View style={styles.readoutActions}>
                {readingMode === 'webtoon' && onToggleAutoScroll ? (
                  <AnimatedPressable
                    onPress={onToggleAutoScroll}
                    hitSlop={layout.hitSlop}
                    pressScale={0.9}
                    haptic="light"
                    style={[
                      styles.readoutActionBtn,
                      autoScrollEnabled && styles.readoutActionBtnActive,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      autoScrollEnabled
                        ? 'Stop auto-scroll'
                        : 'Start auto-scroll'
                    }
                  >
                    <Ionicons
                      name={
                        autoScrollEnabled
                          ? 'pause-circle'
                          : 'play-circle-outline'
                      }
                      size={19}
                      color={
                        autoScrollEnabled
                          ? colors.accent
                          : colors.textSecondary
                      }
                    />
                  </AnimatedPressable>
                ) : null}

                {onOpenChapters ? (
                  <AnimatedPressable
                    onPress={onOpenChapters}
                    hitSlop={layout.hitSlop}
                    pressScale={0.9}
                    haptic="light"
                    style={styles.readoutActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Open chapters list"
                  >
                    <Ionicons
                      name="list-outline"
                      size={19}
                      color={colors.textPrimary}
                    />
                  </AnimatedPressable>
                ) : null}
              </View>
            </View>
          </View>
        </BlurView>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
  },
  blurFill: {
    backgroundColor: '#0D0D0FCC',
  },
  topBarWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
    overflow: 'hidden',
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md + 2,
    gap: spacing.sm,
  },
  iconButton: {
    width: 46,
    height: 46,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    marginRight: spacing.xs,
  },
  mangaTitle: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  chapterTitle: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textSecondary,
    marginTop: 2,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    borderWidth: layout.hairline,
    borderColor: 'rgba(91, 141, 239, 0.4)',
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 0.1,
  },
  floatingBadgeWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  floatingBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  floatingBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.78)',
    fontVariant: ['tabular-nums'],
  },
  bottomBarWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  scrubTooltipRow: {
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  scrubTooltip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(13, 13, 15, 0.92)',
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  scrubTooltipText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  bottomBarInner: {
    borderTopWidth: layout.hairline,
    borderTopColor: colors.border,
    paddingTop: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  chapterNavButton: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.35,
  },
  scrubberWrap: {
    flex: 1,
    paddingHorizontal: spacing.xs,
  },
  scrubberTouchArea: {
    height: 36,
    justifyContent: 'center',
  },
  scrubberTrack: {
    height: TRACK_HEIGHT,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  scrubberFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  scrubberThumb: {
    position: 'absolute',
    left: 0,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: colors.textPrimary,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  readoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  directionHint: {
    width: 72,
    fontSize: 11,
    fontWeight: '600',
    color: colors.textTertiary,
  },
  pageReadout: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  readoutActions: {
    minWidth: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  readoutActionBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  readoutActionBtnActive: {
    backgroundColor: colors.accentMuted,
    borderColor: 'rgba(91, 141, 239, 0.4)',
  },
});
