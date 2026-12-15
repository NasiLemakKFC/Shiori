import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CategoryModal, EmptyState, MangaCard } from '../../src/components';
import { getSourceById } from '../../src/sources';
import { useLibraryStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { LibraryManga } from '../../src/types/manga';

const GRID_COLUMNS = 3;
const GRID_PADDING = spacing.md;
const GRID_GAP = spacing.sm + 2;

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);
  const openAuthModal = useVaultStore((s) => s.openAuthModal);
  const lockVault = useVaultStore((s) => s.lock);

  const normalManga = useLibraryStore((s) => s.normalManga);
  const privateManga = useLibraryStore((s) => s.privateManga);
  const normalCategories = useLibraryStore((s) => s.normalCategories);
  const privateCategories = useLibraryStore((s) => s.privateCategories);
  const activeCategoryId = useLibraryStore((s) => s.activeCategoryId);
  const privateActiveCategoryId = useLibraryStore(
    (s) => s.privateActiveCategoryId,
  );
  const loading = useLibraryStore((s) => s.loading);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const setActiveCategory = useLibraryStore((s) => s.setActiveCategory);
  const moveToVault = useLibraryStore((s) => s.moveToVault);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionManga, setActionManga] = useState<LibraryManga | null>(null);
  const [categoryModalMode, setCategoryModalMode] = useState<
    'manage' | 'assign' | null
  >(null);
  const [assignTargetManga, setAssignTargetManga] =
    useState<LibraryManga | null>(null);

  // Strict privacy isolation: never mix normal and private arrays
  const currentManga = isUnlocked ? privateManga : normalManga;
  const currentCategories = isUnlocked ? privateCategories : normalCategories;
  const currentCategoryId = isUnlocked
    ? privateActiveCategoryId
    : activeCategoryId;
  const accent = isUnlocked ? colors.vault : colors.accent;
  const accentMuted = isUnlocked ? colors.vaultMuted : colors.accentMuted;

  const cardWidth = useMemo(() => {
    const usable = width - GRID_PADDING * 2 - GRID_GAP * (GRID_COLUMNS - 1);
    return Math.floor(usable / GRID_COLUMNS);
  }, [width]);

  // Reload whenever screen focuses or vault unlock state changes
  useFocusEffect(
    useCallback(() => {
      void loadLibrary(isUnlocked);
    }, [isUnlocked, loadLibrary]),
  );

  useEffect(() => {
    void loadLibrary(isUnlocked);
    // Close any open manga/category modals when vault locks to avoid leaking private data
    if (!isUnlocked) {
      setActionManga((prev) => (prev?.isPrivate ? null : prev));
      setAssignTargetManga((prev) => (prev?.isPrivate ? null : prev));
      setCategoryModalMode(null);
    }
  }, [isUnlocked, loadLibrary]);

  const filteredManga = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return currentManga.filter((item) => {
      if (
        currentCategoryId !== null &&
        !item.categoryIds.includes(currentCategoryId)
      ) {
        return false;
      }
      if (query.length > 0 && !item.title.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });
  }, [currentManga, currentCategoryId, searchQuery]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadLibrary(isUnlocked);
    } finally {
      setRefreshing(false);
    }
  }, [isUnlocked, loadLibrary]);

  const handlePrivacyEyePress = useCallback(() => {
    if (isUnlocked) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      lockVault();
      setSearchOpen(false);
      setSearchQuery('');
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    openAuthModal(isPinConfigured ? 'unlock' : 'setup');
  }, [isUnlocked, isPinConfigured, lockVault, openAuthModal]);

  const handleOpenManga = useCallback((manga: LibraryManga) => {
    router.push({
      pathname: '/manga/[sourceId]/[mangaId]',
      params: {
        sourceId: manga.sourceId,
        mangaId: encodeURIComponent(manga.sourceMangaId),
        title: manga.title,
        coverUrl: manga.coverUrl,
        url: manga.url,
      },
    });
  }, []);

  const handleLongPressManga = useCallback((manga: LibraryManga) => {
    setActionManga(manga);
  }, []);

  const handleMoveToVault = useCallback(async () => {
    if (!actionManga) return;
    const target = actionManga;
    const nextPrivate = !target.isPrivate;
    setActionManga(null);

    try {
      await moveToVault(target.sourceId, target.sourceMangaId, nextPrivate);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert(
        'Action Failed',
        err instanceof Error ? err.message : 'Unable to move manga.',
      );
    }
  }, [actionManga, moveToVault]);

  const handleOpenAssignCategories = useCallback(() => {
    if (!actionManga) return;
    const target = actionManga;
    setActionManga(null);
    setAssignTargetManga(target);
    setCategoryModalMode('assign');
  }, [actionManga]);

  const handleRemoveFromLibrary = useCallback(() => {
    if (!actionManga) return;
    const target = actionManga;
    setActionManga(null);

    Alert.alert(
      'Remove from Library',
      `Remove "${target.title}" from your ${target.isPrivate ? 'Private Vault' : 'Library'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await toggleFavorite(
                {
                  id: target.id,
                  sourceId: target.sourceId,
                  sourceMangaId: target.sourceMangaId,
                  url: target.url,
                  title: target.title,
                  coverUrl: target.coverUrl,
                },
                target.isPrivate,
              );
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            })();
          },
        },
      ],
    );
  }, [actionManga, toggleFavorite]);

  const renderMangaItem = useCallback(
    ({ item }: { item: LibraryManga }) => (
      <MangaCard
        title={item.title}
        coverUrl={item.coverUrl}
        sourceId={item.sourceId}
        unreadCount={item.unreadCount}
        isPrivate={item.isPrivate}
        showPrivateBadge={isUnlocked}
        width={cardWidth}
        onPress={() => handleOpenManga(item)}
        onLongPress={() => handleLongPressManga(item)}
      />
    ),
    [cardWidth, handleLongPressManga, handleOpenManga, isUnlocked],
  );

  const actionCoverHeaders = useMemo(() => {
    if (!actionManga?.coverUrl) return undefined;
    return getSourceById(actionManga.sourceId)?.getImageHeaders(
      actionManga.coverUrl,
    );
  }, [actionManga]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Top Bar */}
      <View
        style={[
          styles.header,
          isUnlocked && { borderBottomColor: colors.vaultBorder },
        ]}
      >
        <View style={styles.headerLeft}>
          {isUnlocked ? (
            <View style={styles.vaultTitleBadge}>
              <Ionicons name="lock-open" size={18} color={colors.vault} />
              <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
                Private Vault
              </Text>
            </View>
          ) : (
            <Text style={styles.headerTitle}>Library</Text>
          )}
          <View
            style={[
              styles.countBadge,
              { backgroundColor: accentMuted },
            ]}
          >
            <Text style={[styles.countBadgeText, { color: accent }]}>
              {filteredManga.length}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          {/* Inline search toggle */}
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setSearchOpen((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.iconBtn,
              searchOpen && { backgroundColor: accentMuted },
              pressed && styles.pressed,
            ]}
            accessibilityLabel="Search library"
          >
            <Ionicons
              name={searchOpen ? 'close' : 'search'}
              size={20}
              color={searchOpen ? accent : colors.textSecondary}
            />
          </Pressable>

          {/* Signature Privacy Eye Icon (and quick Lock button when unlocked) */}
          {isUnlocked ? (
            <>
              <Pressable
                onPress={handlePrivacyEyePress}
                hitSlop={layout.hitSlop}
                style={({ pressed }) => [
                  styles.eyeBtnUnlocked,
                  pressed && styles.pressed,
                ]}
                accessibilityLabel="Lock Private Vault"
              >
                <Ionicons name="eye" size={20} color={colors.vault} />
              </Pressable>
              <Pressable
                onPress={handlePrivacyEyePress}
                hitSlop={layout.hitSlop}
                style={({ pressed }) => [
                  styles.lockNowBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityLabel="Lock Private Vault Immediately"
              >
                <Ionicons name="lock-closed" size={16} color="#FFFFFF" />
              </Pressable>
            </>
          ) : (
            <Pressable
              onPress={handlePrivacyEyePress}
              hitSlop={layout.hitSlop}
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Unlock Private Vault"
            >
              <Ionicons
                name="eye-off-outline"
                size={21}
                color={colors.textTertiary}
              />
            </Pressable>
          )}
        </View>
      </View>

      {/* Expandable Inline Search Bar */}
      {searchOpen ? (
        <View style={styles.searchWrap}>
          <View
            style={[
              styles.searchBar,
              isUnlocked && { borderColor: colors.vaultBorder },
            ]}
          >
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                isUnlocked ? 'Filter Private Vault...' : 'Filter Library...'
              }
              placeholderTextColor={colors.textTertiary}
              style={styles.searchInput}
              autoFocus
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery('')}
                hitSlop={layout.hitSlop}
              >
                <Ionicons
                  name="close-circle"
                  size={17}
                  color={colors.textTertiary}
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Horizontal Category Pills */}
      <View style={styles.categoriesWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesContent}
        >
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setActiveCategory(null, isUnlocked);
            }}
            style={[
              styles.categoryPill,
              currentCategoryId === null && {
                backgroundColor: accent,
                borderColor: accent,
              },
            ]}
          >
            <Text
              style={[
                styles.categoryPillText,
                currentCategoryId === null && styles.categoryPillTextActive,
              ]}
            >
              All
            </Text>
          </Pressable>

          {currentCategories.map((cat) => {
            const active = currentCategoryId === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveCategory(cat.id, isUnlocked);
                }}
                onLongPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setAssignTargetManga(null);
                  setCategoryModalMode('manage');
                }}
                style={[
                  styles.categoryPill,
                  active && {
                    backgroundColor: accent,
                    borderColor: accent,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    active && styles.categoryPillTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {cat.name}
                </Text>
              </Pressable>
            );
          })}

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setAssignTargetManga(null);
              setCategoryModalMode('manage');
            }}
            style={({ pressed }) => [
              styles.categoryAddPill,
              isUnlocked && { borderColor: colors.vaultBorder },
              pressed && styles.pressed,
            ]}
            accessibilityLabel="Manage categories"
          >
            <Ionicons name="add" size={16} color={accent} />
          </Pressable>
        </ScrollView>
      </View>

      {/* 3-Column Library Grid */}
      <FlatList
        data={filteredManga}
        keyExtractor={(item) => item.id}
        numColumns={GRID_COLUMNS}
        renderItem={renderMangaItem}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={[
          styles.gridContent,
          { paddingBottom: layout.tabBarHeight + insets.bottom + spacing.xl },
          filteredManga.length === 0 && styles.gridEmptyContent,
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || (loading && currentManga.length > 0)}
            onRefresh={() => void handleRefresh()}
            tintColor={accent}
          />
        }
        ListEmptyComponent={
          <EmptyState
            icon={isUnlocked ? 'lock-closed-outline' : 'library-outline'}
            accentColor={accent}
            title={
              searchQuery.trim().length > 0
                ? 'No matching series'
                : isUnlocked
                  ? 'Private Vault is empty'
                  : 'Your library is empty'
            }
            subtitle={
              searchQuery.trim().length > 0
                ? `No titles matched "${searchQuery.trim()}".`
                : isUnlocked
                  ? 'Long-press any manga in your library or toggle Private Vault on a manga page to hide it securely here.'
                  : 'Discover manga from Asura Scans, Omega Scans, Mgeko, and Manga District in Browse.'
            }
            actionLabel={
              searchQuery.trim().length > 0
                ? 'Clear Filter'
                : 'Explore Sources'
            }
            onAction={() => {
              if (searchQuery.trim().length > 0) {
                setSearchQuery('');
              } else {
                router.navigate('/(tabs)/browse');
              }
            }}
          />
        }
      />

      {/* iOS AMOLED Long-Press Action Sheet */}
      <Modal
        visible={actionManga !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActionManga(null)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setActionManga(null)}
          />
          {actionManga ? (
            <View
              style={[
                styles.actionSheet,
                { paddingBottom: Math.max(insets.bottom, spacing.lg) },
                actionManga.isPrivate && { borderColor: colors.vaultBorder },
              ]}
            >
              <BlurView
                intensity={85}
                tint="dark"
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.actionSheetTint} />

              <View style={styles.sheetHandle} />

              <View style={styles.sheetMangaHeader}>
                <View style={styles.sheetThumb}>
                  {actionManga.coverUrl ? (
                    <Image
                      source={
                        actionCoverHeaders
                          ? {
                              uri: actionManga.coverUrl,
                              headers: actionCoverHeaders,
                            }
                          : { uri: actionManga.coverUrl }
                      }
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  ) : (
                    <Ionicons
                      name="book-outline"
                      size={20}
                      color={colors.textTertiary}
                    />
                  )}
                </View>
                <View style={styles.sheetMangaMeta}>
                  <Text style={styles.sheetMangaTitle} numberOfLines={2}>
                    {actionManga.title}
                  </Text>
                  <Text style={styles.sheetMangaSub}>
                    {getSourceById(actionManga.sourceId)?.name ??
                      actionManga.sourceId}
                    {actionManga.unreadCount > 0
                      ? ` · ${actionManga.unreadCount} unread`
                      : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.sheetDivider} />

              <Pressable
                onPress={() => void handleMoveToVault()}
                style={({ pressed }) => [
                  styles.sheetActionRow,
                  pressed && styles.sheetActionPressed,
                ]}
              >
                <View
                  style={[
                    styles.sheetActionIcon,
                    { backgroundColor: colors.vaultMuted },
                  ]}
                >
                  <Ionicons
                    name={
                      actionManga.isPrivate
                        ? 'lock-open-outline'
                        : 'eye-off-outline'
                    }
                    size={19}
                    color={colors.vault}
                  />
                </View>
                <View style={styles.sheetActionTextWrap}>
                  <Text style={styles.sheetActionTitle}>
                    {actionManga.isPrivate
                      ? 'Move to Normal Library'
                      : 'Move to Private Vault'}
                  </Text>
                  <Text style={styles.sheetActionSub}>
                    {actionManga.isPrivate
                      ? 'Makes this series & its history visible normally'
                      : 'Hides series & history behind Face ID / PIN'}
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={handleOpenAssignCategories}
                style={({ pressed }) => [
                  styles.sheetActionRow,
                  pressed && styles.sheetActionPressed,
                ]}
              >
                <View
                  style={[
                    styles.sheetActionIcon,
                    { backgroundColor: accentMuted },
                  ]}
                >
                  <Ionicons name="pricetags-outline" size={19} color={accent} />
                </View>
                <View style={styles.sheetActionTextWrap}>
                  <Text style={styles.sheetActionTitle}>Assign Categories</Text>
                  <Text style={styles.sheetActionSub}>
                    Organize inside{' '}
                    {actionManga.isPrivate ? 'Private Vault' : 'Library'}
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={handleRemoveFromLibrary}
                style={({ pressed }) => [
                  styles.sheetActionRow,
                  pressed && styles.sheetActionPressed,
                ]}
              >
                <View
                  style={[
                    styles.sheetActionIcon,
                    { backgroundColor: colors.dangerMuted },
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={19}
                    color={colors.danger}
                  />
                </View>
                <View style={styles.sheetActionTextWrap}>
                  <Text
                    style={[styles.sheetActionTitle, { color: colors.danger }]}
                  >
                    Remove from Library
                  </Text>
                  <Text style={styles.sheetActionSub}>
                    Removes saved bookmark from your library
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => setActionManga(null)}
                style={({ pressed }) => [
                  styles.sheetCancelBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Category Create / Rename / Delete / Assign Modal */}
      <CategoryModal
        visible={categoryModalMode !== null}
        mode={categoryModalMode ?? 'manage'}
        isPrivate={
          categoryModalMode === 'assign' && assignTargetManga
            ? assignTargetManga.isPrivate
            : isUnlocked
        }
        manga={assignTargetManga}
        onClose={() => {
          setCategoryModalMode(null);
          setAssignTargetManga(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  vaultTitleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  countBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeBtnUnlocked: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: 1,
    borderColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.vault,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 8,
  },
  lockNowBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.vault,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
  searchWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: 0,
  },
  categoriesWrap: {
    paddingVertical: spacing.sm,
  },
  categoriesContent: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
    alignItems: 'center',
  },
  categoryPill: {
    paddingHorizontal: spacing.md + 2,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 160,
  },
  categoryPillText: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
  },
  categoryAddPill: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridContent: {
    paddingHorizontal: GRID_PADDING,
    paddingTop: spacing.xs,
    gap: GRID_GAP,
  },
  gridEmptyContent: {
    flexGrow: 1,
  },
  gridRow: {
    gap: GRID_GAP,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  actionSheet: {
    borderTopLeftRadius: radii.xl + 4,
    borderTopRightRadius: radii.xl + 4,
    overflow: 'hidden',
    borderTopWidth: layout.hairline,
    borderLeftWidth: layout.hairline,
    borderRightWidth: layout.hairline,
    borderColor: colors.border,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  actionSheetTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(13, 13, 15, 0.86)',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.textMuted,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  sheetMangaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  sheetThumb: {
    width: 44,
    height: 64,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetMangaMeta: {
    flex: 1,
    gap: spacing.xxs,
  },
  sheetMangaTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  sheetMangaSub: {
    ...typography.footnote,
    color: colors.textSecondary,
  },
  sheetDivider: {
    height: layout.hairline,
    backgroundColor: colors.border,
    marginBottom: spacing.sm,
  },
  sheetActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.md,
  },
  sheetActionPressed: {
    backgroundColor: colors.cardPressed,
  },
  sheetActionIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActionTextWrap: {
    flex: 1,
    gap: 2,
  },
  sheetActionTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  sheetActionSub: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  sheetCancelBtn: {
    marginTop: spacing.sm,
    height: 46,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelText: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
