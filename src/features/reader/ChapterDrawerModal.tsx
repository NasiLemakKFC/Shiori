import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  type ListRenderItemInfo,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedPressable, AnimatedSheet } from '../../components/motion';
import type { Chapter } from '../../types/manga';
import { colors, layout, radii, spacing } from '../../theme/tokens';

export interface ChapterDrawerModalProps {
  visible: boolean;
  chapters: readonly Chapter[];
  currentChapterId: string;
  onSelectChapter: (chapter: Chapter) => void;
  onClose: () => void;
}

const ROW_HEIGHT = 64;

function formatChapterHeading(chapter: Chapter): string {
  const trimmed = chapter.title?.trim() ?? '';
  if (trimmed.length > 0) {
    const hasNumber = /\bch(\.|apter)?\s*\d/i.test(trimmed);
    if (hasNumber || !Number.isFinite(chapter.chapterNumber)) {
      return trimmed;
    }
    return `Ch. ${chapter.chapterNumber} · ${trimmed}`;
  }
  if (Number.isFinite(chapter.chapterNumber)) {
    return `Chapter ${chapter.chapterNumber}`;
  }
  return 'Chapter';
}

function formatChapterMeta(chapter: Chapter): string {
  const parts: string[] = [];

  if (chapter.dateText && chapter.dateText.trim().length > 0) {
    parts.push(chapter.dateText.trim());
  } else if (typeof chapter.uploadedAt === 'number' && chapter.uploadedAt > 0) {
    const date = new Date(chapter.uploadedAt);
    if (!Number.isNaN(date.getTime())) {
      parts.push(
        date.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      );
    }
  }

  if (chapter.scanlator && chapter.scanlator.trim().length > 0) {
    parts.push(chapter.scanlator.trim());
  }

  if (
    !chapter.isRead &&
    typeof chapter.lastPageRead === 'number' &&
    chapter.lastPageRead > 0
  ) {
    const pageDisplay = chapter.lastPageRead + 1;
    parts.push(
      typeof chapter.totalPages === 'number' && chapter.totalPages > 0
        ? `Page ${pageDisplay}/${chapter.totalPages}`
        : `Page ${pageDisplay}`
    );
  }

  return parts.join(' · ');
}

interface ChapterRowProps {
  chapter: Chapter;
  isCurrent: boolean;
  onPress: (chapter: Chapter) => void;
}

const ChapterRow = React.memo<ChapterRowProps>(
  ({ chapter, isCurrent, onPress }) => {
    const heading = useMemo(() => formatChapterHeading(chapter), [chapter]);
    const meta = useMemo(() => formatChapterMeta(chapter), [chapter]);
    const isRead = Boolean(chapter.isRead);
    const isLocked = Boolean(chapter.isLocked);

    const handlePress = useCallback(() => {
      onPress(chapter);
    }, [onPress, chapter]);

    return (
      <AnimatedPressable
        onPress={handlePress}
        pressScale={0.985}
        haptic="light"
        style={[
          styles.row,
          isCurrent && styles.rowCurrent,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${heading}${isCurrent ? ', currently reading' : ''}${isRead ? ', read' : ''}${isLocked ? ', locked' : ''}`}
      >
        {isCurrent ? <View style={styles.activeAccentBar} /> : null}

        <View style={styles.rowBody}>
          <View style={styles.rowTitleLine}>
            <Text
              style={[
                styles.rowTitle,
                isRead && !isCurrent && styles.rowTitleRead,
                isCurrent && styles.rowTitleCurrent,
              ]}
              numberOfLines={1}
            >
              {heading}
            </Text>

            {isCurrent ? (
              <View style={styles.readingPill}>
                <Text style={styles.readingPillText}>Reading</Text>
              </View>
            ) : null}
          </View>

          {meta.length > 0 ? (
            <Text
              style={[
                styles.rowMeta,
                isRead && !isCurrent && styles.rowMetaRead,
              ]}
              numberOfLines={1}
            >
              {meta}
            </Text>
          ) : null}
        </View>

        <View style={styles.rowTrailing}>
          {isLocked ? (
            <Ionicons
              name="lock-closed"
              size={15}
              color={colors.warning}
              accessibilityLabel="Locked chapter"
            />
          ) : null}

          {isRead && !isCurrent ? (
            <Ionicons
              name="checkmark-circle"
              size={17}
              color={colors.textMuted}
              accessibilityLabel="Read"
            />
          ) : null}
        </View>
      </AnimatedPressable>
    );
  }
);

ChapterRow.displayName = 'ChapterRow';

/**
 * Komikku-style in-reader chapter list drawer built on AnimatedSheet.
 * Supports quick sort toggle, jump-to-current, read checkmarks, and locked badges.
 */
export const ChapterDrawerModal: React.FC<ChapterDrawerModalProps> = ({
  visible,
  chapters,
  currentChapterId,
  onSelectChapter,
  onClose,
}) => {
  const [sortDesc, setSortDesc] = useState(true);
  const flatListRef = useRef<FlatList<Chapter>>(null);

  const sortedChapters = useMemo(() => {
    const copy = [...chapters];
    copy.sort((a, b) =>
      sortDesc
        ? b.chapterNumber - a.chapterNumber
        : a.chapterNumber - b.chapterNumber
    );
    return copy;
  }, [chapters, sortDesc]);

  const currentIndex = useMemo(
    () => sortedChapters.findIndex((c) => c.id === currentChapterId),
    [sortedChapters, currentChapterId]
  );

  const scrollToCurrent = useCallback(
    (animated: boolean) => {
      if (currentIndex < 0) {
        return;
      }
      flatListRef.current?.scrollToIndex({
        index: currentIndex,
        animated,
        viewPosition: 0.35,
      });
    },
    [currentIndex]
  );

  // Auto-scroll to the active chapter whenever the drawer opens
  useEffect(() => {
    if (!visible || currentIndex < 0) {
      return;
    }
    const timer = setTimeout(() => {
      scrollToCurrent(false);
    }, 80);
    return () => clearTimeout(timer);
  }, [visible, currentIndex, scrollToCurrent]);

  const handleToggleSort = useCallback(() => {
    void Haptics.selectionAsync();
    setSortDesc((prev) => !prev);
  }, []);

  const handleJumpToCurrent = useCallback(() => {
    void Haptics.selectionAsync();
    scrollToCurrent(true);
  }, [scrollToCurrent]);

  const handleSelect = useCallback(
    (chapter: Chapter) => {
      onSelectChapter(chapter);
      onClose();
    },
    [onSelectChapter, onClose]
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<Chapter> | null | undefined, index: number) => ({
      length: ROW_HEIGHT,
      offset: ROW_HEIGHT * index,
      index,
    }),
    []
  );

  const keyExtractor = useCallback((item: Chapter) => item.id, []);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<Chapter>) => (
      <ChapterRow
        chapter={item}
        isCurrent={item.id === currentChapterId}
        onPress={handleSelect}
      />
    ),
    [currentChapterId, handleSelect]
  );

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      flatListRef.current?.scrollToOffset({
        offset: Math.max(0, info.index * ROW_HEIGHT),
        animated: false,
      });
    },
    []
  );

  return (
    <AnimatedSheet visible={visible} onClose={onClose} maxHeight="82%">
      <View style={styles.sheetContainer}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>Chapters</Text>
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{chapters.length}</Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            {currentIndex >= 0 ? (
              <AnimatedPressable
                onPress={handleJumpToCurrent}
                hitSlop={layout.hitSlop}
                pressScale={0.9}
                haptic="selection"
                style={styles.actionButton}
                accessibilityRole="button"
                accessibilityLabel="Jump to current chapter"
              >
                <Ionicons
                  name="locate-outline"
                  size={18}
                  color={colors.accent}
                />
              </AnimatedPressable>
            ) : null}

            <AnimatedPressable
              onPress={handleToggleSort}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.actionButton}
              accessibilityRole="button"
              accessibilityLabel={`Sort chapters ${sortDesc ? 'ascending' : 'descending'}`}
            >
              <Ionicons
                name={sortDesc ? 'arrow-down-outline' : 'arrow-up-outline'}
                size={17}
                color={colors.textPrimary}
              />
            </AnimatedPressable>

            <AnimatedPressable
              onPress={onClose}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.actionButton}
              accessibilityRole="button"
              accessibilityLabel="Close chapters"
            >
              <Ionicons name="close" size={19} color={colors.textSecondary} />
            </AnimatedPressable>
          </View>
        </View>

        <View style={styles.headerDivider} />

        {/* Chapter List */}
        {sortedChapters.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons
              name="document-text-outline"
              size={28}
              color={colors.textMuted}
            />
            <Text style={styles.emptyText}>No chapters available</Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={sortedChapters}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            getItemLayout={getItemLayout}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            initialNumToRender={16}
            maxToRenderPerBatch={16}
            windowSize={7}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
            ItemSeparatorComponent={RowSeparator}
          />
        )}
      </View>
    </AnimatedSheet>
  );
};

const RowSeparator: React.FC = () => <View style={styles.separator} />;

const styles = StyleSheet.create({
  sheetContainer: {
    flexShrink: 1,
    minHeight: 280,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  actionButton: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
  },
  listContent: {
    paddingBottom: spacing.md,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    position: 'relative',
  },
  rowCurrent: {
    backgroundColor: colors.accentMuted,
  },
  activeAccentBar: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderTopRightRadius: radii.xs,
    borderBottomRightRadius: radii.xs,
    backgroundColor: colors.accent,
  },
  rowBody: {
    flex: 1,
    marginRight: spacing.sm,
    justifyContent: 'center',
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowTitle: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  rowTitleCurrent: {
    fontWeight: '700',
    color: colors.textPrimary,
  },
  rowTitleRead: {
    color: colors.textTertiary,
  },
  readingPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  readingPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textOnAccent,
    letterSpacing: 0.2,
  },
  rowMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
  },
  rowMetaRead: {
    color: colors.textMuted,
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  separator: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.lg,
  },
  emptyWrap: {
    paddingVertical: spacing.xxxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textTertiary,
  },
});
