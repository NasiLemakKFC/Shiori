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

export interface MangaCardProps {
  title: string;
  coverUrl: string;
  sourceId: string;
  unreadCount?: number;
  isPrivate?: boolean;
  showPrivateBadge?: boolean;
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
  unreadCount = 0,
  isPrivate = false,
  showPrivateBadge = false,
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

        {/* Top-left unread badge */}
        {unreadCount > 0 ? (
          <View
            style={[
              styles.unreadBadge,
              isPrivate ? styles.unreadBadgePrivate : styles.unreadBadgeNormal,
            ]}
          >
            <Text style={styles.unreadBadgeText}>{formattedUnread}</Text>
          </View>
        ) : null}

        {/* Top-right private lock badge or optional label */}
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

        {/* Layered bottom scrim for crisp title legibility over bright covers */}
        <View pointerEvents="none" style={styles.scrimOuter}>
          <View style={styles.scrimTop} />
          <View style={styles.scrimMid} />
          <View style={styles.scrimBottom} />
        </View>

        <View pointerEvents="none" style={styles.titleOverlay}>
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
        </View>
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
  unreadBadge: {
    position: 'absolute',
    top: spacing.xs + 2,
    left: spacing.xs + 2,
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
  lockBadge: {
    position: 'absolute',
    top: spacing.xs + 2,
    right: spacing.xs + 2,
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
    position: 'absolute',
    top: spacing.xs + 2,
    right: spacing.xs + 2,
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
