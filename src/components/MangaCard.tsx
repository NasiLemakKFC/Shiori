import React, { memo, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { getSourceById } from '../sources';
import { colors, layout, radii, spacing } from '../theme/tokens';
import { AnimatedPressable } from './motion';

const SOURCE_MONOGRAM_MAP: Record<string, string> = {
  asurascans: 'AS',
  omegascans: 'OS',
  mgeko: 'MG',
  mangadistrict: 'MD',
  mangakakalot: 'MK',
  mangaforfree: 'MF',
};

function getSourceMonogram(sourceId: string, sourceName?: string): string {
  const preset = SOURCE_MONOGRAM_MAP[sourceId];
  if (preset) return preset;
  const label = sourceName?.trim() || sourceId;
  const initials = label
    .split(/[\s_-]+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return initials || 'MS';
}

export interface MangaCardProps {
  title: string;
  coverUrl: string;
  sourceId: string;
  sourceName?: string;
  unreadCount?: number;
  downloadedCount?: number;
  showDownloadedBadge?: boolean;
  isPrivate?: boolean;
  showPrivateBadge?: boolean;
  showSourceBadge?: boolean;
  showQuickResume?: boolean;
  onQuickResume?: () => void;
  badgeLabel?: string;
  onPress: () => void;
  onLongPress?: () => void;
  width?: number;
  style?: StyleProp<ViewStyle>;
}

function MangaCardBase({
  title,
  coverUrl,
  sourceId,
  sourceName,
  unreadCount = 0,
  downloadedCount = 0,
  showDownloadedBadge = false,
  isPrivate = false,
  showPrivateBadge = false,
  showSourceBadge = false,
  showQuickResume = false,
  onQuickResume,
  badgeLabel,
  onPress,
  onLongPress,
  width,
  style,
}: MangaCardProps) {
  const imageSource = useMemo(() => {
    const trimmed = coverUrl.trim();
    if (!trimmed) {
      return null;
    }
    const headers = getSourceById(sourceId)?.getImageHeaders(trimmed);
    return headers ? { uri: trimmed, headers } : { uri: trimmed };
  }, [coverUrl, sourceId]);

  const formattedUnread = unreadCount > 999 ? '999+' : String(unreadCount);
  const showDownloadedPill = showDownloadedBadge && downloadedCount > 0;
  const formattedDownloaded =
    downloadedCount > 999 ? '999+' : String(downloadedCount);
  const sourceMonogram = useMemo(
    () => (showSourceBadge ? getSourceMonogram(sourceId, sourceName) : ''),
    [showSourceBadge, sourceId, sourceName],
  );
  const hasQuickResume = Boolean(showQuickResume && onQuickResume);

  return (
    <AnimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={260}
      pressScale={0.96}
      pressOpacity={0.92}
      haptic="selection"
      longPressHaptic="medium"
      style={[
        styles.card,
        width !== undefined ? { width } : styles.cardFluid,
        isPrivate && styles.cardPrivateBorder,
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={styles.posterContainer}>
        {imageSource ? (
          <Image
            source={imageSource}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={180}
          />
        ) : (
          <View style={styles.placeholder}>
            <Ionicons name="book-outline" size={28} color={colors.textMuted} />
          </View>
        )}

        {/* Crisp inner border sheen for premium AMOLED card separation */}
        <View
          pointerEvents="none"
          style={[
            styles.innerFrame,
            isPrivate && styles.innerFramePrivate,
          ]}
        />

        {/* Top-left badges: unread count & downloaded count */}
        {unreadCount > 0 || showDownloadedPill ? (
          <View style={styles.topLeftStack}>
            {unreadCount > 0 ? (
              <View
                style={[
                  styles.unreadBadge,
                  isPrivate
                    ? styles.unreadBadgePrivate
                    : styles.unreadBadgeNormal,
                ]}
              >
                <Text style={styles.unreadBadgeText}>{formattedUnread}</Text>
              </View>
            ) : null}
            {showDownloadedPill ? (
              <View style={styles.downloadedBadge}>
                <Text style={styles.downloadedBadgeText}>
                  {formattedDownloaded}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Top-right badges: source monogram, private lock, or custom label */}
        {(isPrivate && showPrivateBadge) || showSourceBadge || badgeLabel ? (
          <View style={styles.topRightStack}>
            {showSourceBadge && !badgeLabel ? (
              <View style={styles.sourceBadge}>
                <Text style={styles.sourceBadgeText}>{sourceMonogram}</Text>
              </View>
            ) : null}
            {isPrivate && showPrivateBadge ? (
              <View style={styles.lockBadge}>
                <Ionicons name="lock-closed" size={11} color="#FFFFFF" />
              </View>
            ) : badgeLabel ? (
              <View style={styles.labelBadge}>
                <Text style={styles.labelBadgeText} numberOfLines={1}>
                  {badgeLabel}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Layered bottom scrim for crisp title legibility over bright covers */}
        <View pointerEvents="none" style={styles.scrimOuter}>
          <View style={styles.scrimTop} />
          <View style={styles.scrimMid} />
          <View style={styles.scrimBottom} />
        </View>

        <View
          pointerEvents="none"
          style={[
            styles.titleOverlay,
            hasQuickResume && styles.titleOverlayWithPlay,
          ]}
        >
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
        </View>

        {/* Docked bottom-right translucent Quick-Resume Play button */}
        {hasQuickResume ? (
          <AnimatedPressable
            onPress={(e) => {
              e.stopPropagation();
              onQuickResume?.();
            }}
            pressScale={0.88}
            haptic="light"
            hitSlop={layout.hitSlop}
            style={[
              styles.quickResumeBtn,
              isPrivate && styles.quickResumeBtnPrivate,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Quick resume ${title}`}
          >
            <Ionicons
              name="play"
              size={12}
              color="#FFFFFF"
              style={styles.quickResumeIcon}
            />
          </AnimatedPressable>
        ) : null}
      </View>
    </AnimatedPressable>
  );
}

export const MangaCard = memo(MangaCardBase);

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  cardFluid: {
    flex: 1,
  },
  cardPrivateBorder: {
    borderColor: colors.vaultBorder,
  },
  posterContainer: {
    width: '100%',
    aspectRatio: layout.coverAspectRatio,
    backgroundColor: colors.surfaceElevated,
    position: 'relative',
  },
  placeholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  innerFrame: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  innerFramePrivate: {
    borderColor: 'rgba(168, 85, 247, 0.25)',
  },
  topLeftStack: {
    position: 'absolute',
    top: spacing.xs + 2,
    left: spacing.xs + 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  unreadBadge: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radii.sm - 2,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 2,
    elevation: 2,
  },
  unreadBadgeNormal: {
    backgroundColor: colors.unreadBadgeBg,
  },
  unreadBadgePrivate: {
    backgroundColor: colors.vault,
  },
  unreadBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.unreadBadgeText,
    fontVariant: ['tabular-nums'],
  },
  downloadedBadge: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radii.sm - 2,
    backgroundColor: colors.downloadedBadgeBg,
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 2,
    elevation: 2,
  },
  downloadedBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.downloadedBadgeText,
    fontVariant: ['tabular-nums'],
  },
  topRightStack: {
    position: 'absolute',
    top: spacing.xs + 2,
    right: spacing.xs + 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sourceBadge: {
    height: 20,
    minWidth: 24,
    paddingHorizontal: 5,
    borderRadius: radii.sm - 2,
    backgroundColor: 'rgba(10, 10, 14, 0.78)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.3,
    color: colors.textPrimary,
  },
  lockBadge: {
    width: 22,
    height: 20,
    borderRadius: radii.sm - 2,
    backgroundColor: 'rgba(168, 85, 247, 0.92)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 2,
    elevation: 2,
  },
  labelBadge: {
    maxWidth: 74,
    paddingHorizontal: 6,
    height: 20,
    borderRadius: radii.sm - 2,
    backgroundColor: 'rgba(10, 10, 12, 0.82)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  scrimOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '48%',
    justifyContent: 'flex-end',
  },
  scrimTop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
  },
  scrimMid: {
    flex: 1.2,
    backgroundColor: 'rgba(0, 0, 0, 0.44)',
  },
  scrimBottom: {
    flex: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.84)',
  },
  titleOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    paddingTop: spacing.xs,
  },
  titleOverlayWithPlay: {
    paddingRight: 38,
  },
  quickResumeBtn: {
    position: 'absolute',
    right: spacing.xs + 2,
    bottom: spacing.xs + 2,
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(91, 141, 239, 0.88)',
    borderWidth: layout.hairline,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 4,
    elevation: 3,
  },
  quickResumeBtnPrivate: {
    backgroundColor: 'rgba(168, 85, 247, 0.88)',
  },
  quickResumeIcon: {
    marginLeft: 1.5,
  },
  title: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
