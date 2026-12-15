import React, {
  type ComponentRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import type { Category } from '../types/manga';
import {
  AnimatedPanel,
  AnimatedPressable,
  AnimatedSegmentedControl,
  AnimatedSheet,
  LAYOUT_SPRING,
  SpringCheckmark,
  type SegmentedOption,
} from './motion';

export interface AddToLibraryModalProps {
  visible: boolean;
  mode: 'add' | 'manage';
  mangaTitle: string;
  mangaCoverUrl?: string;
  mangaImageHeaders?: Record<string, string>;
  initialIsPrivate: boolean;
  isVaultUnlocked: boolean;
  initialCategoryIds: string[];
  normalCategories: Category[];
  privateCategories: Category[];
  onCreateCategory: (
    name: string,
    isPrivate: boolean,
  ) => Promise<Category | null>;
  onConfirm: (result: {
    isPrivate: boolean;
    categoryIds: string[];
  }) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  onRequestUnlockVault?: () => void;
  onClose: () => void;
}

type DestinationKey = 'normal' | 'private';

const DESTINATION_OPTIONS: readonly SegmentedOption<DestinationKey>[] = [
  {
    value: 'normal',
    label: 'Normal Library',
    icon: 'library-outline',
    activeIcon: 'library',
  },
  {
    value: 'private',
    label: 'Private Vault',
    icon: 'lock-closed-outline',
    activeIcon: 'lock-closed',
  },
];

export function AddToLibraryModal({
  visible,
  mode,
  mangaTitle,
  mangaCoverUrl,
  mangaImageHeaders,
  initialIsPrivate,
  isVaultUnlocked,
  initialCategoryIds,
  normalCategories,
  privateCategories,
  onCreateCategory,
  onConfirm,
  onRemove,
  onRequestUnlockVault,
  onClose,
}: AddToLibraryModalProps) {
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const wasVisibleRef = useRef(false);
  const hasHydratedNormalRef = useRef(false);
  const hasHydratedPrivateRef = useRef(false);

  const [selectedIsPrivate, setSelectedIsPrivate] = useState(initialIsPrivate);
  const [normalSelectedIds, setNormalSelectedIds] = useState<string[]>([]);
  const [privateSelectedIds, setPrivateSelectedIds] = useState<string[]>([]);

  const [isCreating, setIsCreating] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Hydrate clean destination-isolated selection state only on open/close transitions
  // so parent re-renders (e.g. after onCreateCategory updates store) never wipe picks.
  // Both normal & private selections are seeded by filtering initialCategoryIds against
  // their respective category sets — guaranteeing strict scope isolation while preserving
  // existing picks when toggling destinations in 'manage' mode.
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;

    if (!visible) {
      if (wasVisible) {
        hasHydratedNormalRef.current = false;
        hasHydratedPrivateRef.current = false;
        setIsCreating(false);
        setNewCategoryName('');
        setErrorMessage(null);
        setCreatingBusy(false);
        setSubmitting(false);
        setRemoving(false);
      }
      return;
    }

    if (!wasVisible) {
      const normalIdSet = new Set(normalCategories.map((c) => c.id));
      const privateIdSet = new Set(privateCategories.map((c) => c.id));

      setSelectedIsPrivate(initialIsPrivate);
      setNormalSelectedIds(
        initialCategoryIds.filter((id) => normalIdSet.has(id)),
      );
      setPrivateSelectedIds(
        isVaultUnlocked
          ? initialCategoryIds.filter((id) => privateIdSet.has(id))
          : [],
      );
      hasHydratedNormalRef.current = normalCategories.length > 0;
      hasHydratedPrivateRef.current =
        isVaultUnlocked && privateCategories.length > 0;
      setIsCreating(false);
      setNewCategoryName('');
      setErrorMessage(null);
    }
  }, [
    visible,
    initialIsPrivate,
    initialCategoryIds,
    isVaultUnlocked,
    normalCategories,
    privateCategories,
  ]);

  // Support async category hydration (e.g. warm quick-switch vault unlock while open)
  // and purge private selections immediately if the vault locks while open.
  useEffect(() => {
    if (!visible) return;

    if (!hasHydratedNormalRef.current && normalCategories.length > 0) {
      hasHydratedNormalRef.current = true;
      const normalIdSet = new Set(normalCategories.map((c) => c.id));
      const matchingNormal = initialCategoryIds.filter((id) =>
        normalIdSet.has(id),
      );
      if (matchingNormal.length > 0) {
        setNormalSelectedIds((prev) =>
          Array.from(new Set([...prev, ...matchingNormal])),
        );
      }
    }

    if (!isVaultUnlocked) {
      hasHydratedPrivateRef.current = false;
      setPrivateSelectedIds((prev) => (prev.length > 0 ? [] : prev));
    } else if (
      !hasHydratedPrivateRef.current &&
      privateCategories.length > 0
    ) {
      hasHydratedPrivateRef.current = true;
      const privateIdSet = new Set(privateCategories.map((c) => c.id));
      const matchingPrivate = initialCategoryIds.filter((id) =>
        privateIdSet.has(id),
      );
      if (matchingPrivate.length > 0) {
        setPrivateSelectedIds((prev) =>
          Array.from(new Set([...prev, ...matchingPrivate])),
        );
      }
    }
  }, [
    visible,
    isVaultUnlocked,
    normalCategories,
    privateCategories,
    initialCategoryIds,
  ]);

  const accent = selectedIsPrivate ? colors.vault : colors.accent;
  const accentMuted = selectedIsPrivate ? colors.vaultMuted : colors.accentMuted;
  const accentBorder = selectedIsPrivate
    ? colors.vaultBorder
    : colors.borderFocused;

  const isVaultViewLocked = selectedIsPrivate && !isVaultUnlocked;
  const activeCategories = selectedIsPrivate
    ? privateCategories
    : normalCategories;
  const activeSelectedIds = selectedIsPrivate
    ? privateSelectedIds
    : normalSelectedIds;

  const validSelectedCount = useMemo(() => {
    if (isVaultViewLocked) return 0;
    const validSet = new Set(activeCategories.map((c) => c.id));
    return activeSelectedIds.filter((id) => validSet.has(id)).length;
  }, [activeCategories, activeSelectedIds, isVaultViewLocked]);

  const coverSource = useMemo(() => {
    const trimmed = mangaCoverUrl?.trim();
    if (!trimmed) return null;
    return mangaImageHeaders
      ? { uri: trimmed, headers: mangaImageHeaders }
      : { uri: trimmed };
  }, [mangaCoverUrl, mangaImageHeaders]);

  const handleDestinationChange = useCallback((next: DestinationKey) => {
    setSelectedIsPrivate(next === 'private');
    setIsCreating(false);
    setNewCategoryName('');
    setErrorMessage(null);
  }, []);

  const handleToggleCategory = useCallback(
    (categoryId: string) => {
      setErrorMessage(null);
      if (selectedIsPrivate) {
        setPrivateSelectedIds((prev) =>
          prev.includes(categoryId)
            ? prev.filter((id) => id !== categoryId)
            : [...prev, categoryId],
        );
      } else {
        setNormalSelectedIds((prev) =>
          prev.includes(categoryId)
            ? prev.filter((id) => id !== categoryId)
            : [...prev, categoryId],
        );
      }
    },
    [selectedIsPrivate],
  );

  const handleOpenInlineCreate = useCallback(() => {
    setErrorMessage(null);
    setIsCreating(true);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
  }, []);

  const handleCancelInlineCreate = useCallback(() => {
    setIsCreating(false);
    setNewCategoryName('');
    setErrorMessage(null);
  }, []);

  const handleCreateCategory = useCallback(async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed || creatingBusy || isVaultViewLocked) return;

    setCreatingBusy(true);
    setErrorMessage(null);
    try {
      const created = await onCreateCategory(trimmed, selectedIsPrivate);
      if (!created) {
        setErrorMessage('Could not create category. Try another name.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }

      if (selectedIsPrivate) {
        setPrivateSelectedIds((prev) =>
          prev.includes(created.id) ? prev : [...prev, created.id],
        );
      } else {
        setNormalSelectedIds((prev) =>
          prev.includes(created.id) ? prev : [...prev, created.id],
        );
      }

      setNewCategoryName('');
      setIsCreating(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not create category.',
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setCreatingBusy(false);
    }
  }, [
    creatingBusy,
    isVaultViewLocked,
    newCategoryName,
    onCreateCategory,
    selectedIsPrivate,
  ]);

  const handleConfirm = useCallback(async () => {
    if (submitting || removing) return;
    setSubmitting(true);
    setErrorMessage(null);

    const validSet = new Set(activeCategories.map((c) => c.id));
    const cleanCategoryIds = isVaultViewLocked
      ? []
      : activeSelectedIds.filter((id) => validSet.has(id));

    try {
      await onConfirm({
        isPrivate: selectedIsPrivate,
        categoryIds: cleanCategoryIds,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to save library changes.',
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setSubmitting(false);
    }
  }, [
    activeCategories,
    activeSelectedIds,
    isVaultViewLocked,
    onClose,
    onConfirm,
    removing,
    selectedIsPrivate,
    submitting,
  ]);

  const handleRemove = useCallback(async () => {
    if (!onRemove || submitting || removing) return;
    setRemoving(true);
    setErrorMessage(null);
    try {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      await onRemove();
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to remove from library.',
      );
    } finally {
      setRemoving(false);
    }
  }, [onClose, onRemove, removing, submitting]);

  const primaryLabel =
    mode === 'manage'
      ? 'Save Changes'
      : selectedIsPrivate
        ? 'Add to Private Vault'
        : 'Add to Library';

  const primaryIcon: React.ComponentProps<typeof Ionicons>['name'] =
    mode === 'manage'
      ? 'checkmark-circle'
      : selectedIsPrivate
        ? 'lock-closed'
        : 'bookmark';

  const panelTransitionKey = selectedIsPrivate
    ? isVaultUnlocked
      ? 'private-unlocked'
      : 'private-locked'
    : 'normal';

  const busy = submitting || removing;

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={selectedIsPrivate ? colors.vaultBorder : undefined}
      maxHeight="88%"
    >
      {/* Compact Manga Mini-Header */}
      <View style={styles.header}>
        <View
          style={[
            styles.thumbWrap,
            { borderColor: selectedIsPrivate ? colors.vaultBorder : colors.border },
          ]}
        >
          {coverSource ? (
            <Image
              source={coverSource}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
            />
          ) : (
            <View style={styles.thumbPlaceholder}>
              <Ionicons name="book-outline" size={20} color={colors.textMuted} />
            </View>
          )}
        </View>

        <View style={styles.headerText}>
          <View style={styles.subtitleRow}>
            <Ionicons
              name={mode === 'add' ? 'sparkles' : 'library'}
              size={12}
              color={accent}
            />
            <Text style={[styles.headerSubtitle, { color: accent }]}>
              {mode === 'add' ? 'Add to Library' : 'Manage Library Entry'}
            </Text>
          </View>
          <Text style={styles.mangaTitle} numberOfLines={2}>
            {mangaTitle}
          </Text>
        </View>

        <AnimatedPressable
          onPress={onClose}
          hitSlop={layout.hitSlop}
          pressScale={0.9}
          haptic="selection"
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Ionicons name="close" size={19} color={colors.textSecondary} />
        </AnimatedPressable>
      </View>

      {/* Destination Selector */}
      <View style={styles.destinationSection}>
        <AnimatedSegmentedControl<DestinationKey>
          options={DESTINATION_OPTIONS}
          value={selectedIsPrivate ? 'private' : 'normal'}
          onChange={handleDestinationChange}
          accentColor={accent}
          disabled={busy}
        />
      </View>

      {/* Swapping Destination Categories Panel */}
      <AnimatedPanel transitionKey={panelTransitionKey} style={styles.panelWrap}>
        {isVaultViewLocked ? (
          <View style={styles.lockedCard}>
            <View style={styles.lockedIconWrap}>
              <Ionicons name="lock-closed" size={22} color={colors.vault} />
            </View>
            <Text style={styles.lockedTitle}>Private Vault is Locked</Text>
            <Text style={styles.lockedBody}>
              Saved hidden inside Private Vault — unlock Vault to view or assign
              private categories.
            </Text>
            {onRequestUnlockVault ? (
              <AnimatedPressable
                onPress={onRequestUnlockVault}
                pressScale={0.96}
                haptic="light"
                style={styles.unlockPill}
                accessibilityRole="button"
                accessibilityLabel="Unlock Private Vault"
              >
                <Ionicons
                  name="key-outline"
                  size={15}
                  color={colors.vault}
                  style={styles.unlockPillIcon}
                />
                <Text style={styles.unlockPillText}>Unlock Vault</Text>
              </AnimatedPressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.categoriesWrap}>
            {/* Section label + status pill */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Categories & Tags</Text>
              <View
                style={[
                  styles.countPill,
                  validSelectedCount > 0
                    ? { backgroundColor: accentMuted, borderColor: accentBorder }
                    : styles.countPillDefault,
                ]}
              >
                <Text
                  style={[
                    styles.countPillText,
                    validSelectedCount > 0
                      ? { color: accent }
                      : styles.countPillTextDefault,
                  ]}
                >
                  {validSelectedCount > 0
                    ? `${validSelectedCount} selected`
                    : 'Default (No category)'}
                </Text>
              </View>
            </View>

            {/* Category checklist */}
            <ScrollView
              style={styles.list}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {activeCategories.length === 0 ? (
                <View style={styles.emptyHint}>
                  <Ionicons
                    name="pricetag-outline"
                    size={18}
                    color={colors.textTertiary}
                  />
                  <Text style={styles.emptyHintText}>
                    {selectedIsPrivate
                      ? 'No private categories yet. Save to Default or create one below.'
                      : 'No categories yet. Save to Default (No category) or create your first tag below.'}
                  </Text>
                </View>
              ) : (
                activeCategories.map((category) => {
                  const isChecked = activeSelectedIds.includes(category.id);
                  return (
                    <Animated.View key={category.id} layout={LAYOUT_SPRING}>
                      <AnimatedPressable
                        onPress={() => handleToggleCategory(category.id)}
                        pressScale={0.98}
                        pressOpacity={0.92}
                        haptic="selection"
                        disabled={busy}
                        style={[
                          styles.categoryRow,
                          isChecked && {
                            backgroundColor: accentMuted,
                            borderColor: accentBorder,
                          },
                        ]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: isChecked }}
                        accessibilityLabel={category.name}
                      >
                        <SpringCheckmark
                          checked={isChecked}
                          accentColor={accent}
                        />
                        <Text
                          style={[
                            styles.categoryName,
                            isChecked && styles.categoryNameChecked,
                          ]}
                          numberOfLines={1}
                        >
                          {category.name}
                        </Text>
                        <Ionicons
                          name={isChecked ? 'pricetag' : 'pricetag-outline'}
                          size={15}
                          color={isChecked ? accent : colors.textMuted}
                        />
                      </AnimatedPressable>
                    </Animated.View>
                  );
                })
              )}

              {/* Inline "+ New Category / Tag" row */}
              <Animated.View layout={LAYOUT_SPRING}>
                {isCreating ? (
                  <View
                    style={[
                      styles.inlineCreateRow,
                      { borderColor: accentBorder },
                    ]}
                  >
                    <TextInput
                      ref={inputRef}
                      value={newCategoryName}
                      onChangeText={(text) => {
                        setNewCategoryName(text);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder={
                        selectedIsPrivate
                          ? 'Private tag (e.g. 18+ Favorites)...'
                          : 'Tag name (e.g. Action, Peak)...'
                      }
                      placeholderTextColor={colors.textTertiary}
                      style={styles.inlineInput}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleCreateCategory()}
                      maxLength={40}
                      editable={!creatingBusy}
                    />
                    <AnimatedPressable
                      onPress={() => void handleCreateCategory()}
                      disabled={!newCategoryName.trim() || creatingBusy}
                      pressScale={0.94}
                      style={[
                        styles.inlineAddBtn,
                        { backgroundColor: accent },
                        (!newCategoryName.trim() || creatingBusy) &&
                          styles.disabledControl,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Add category"
                    >
                      {creatingBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.inlineAddBtnText}>Add</Text>
                      )}
                    </AnimatedPressable>
                    <AnimatedPressable
                      onPress={handleCancelInlineCreate}
                      disabled={creatingBusy}
                      hitSlop={layout.hitSlop}
                      pressScale={0.9}
                      style={styles.inlineCancelBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Cancel new category"
                    >
                      <Ionicons
                        name="close"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </AnimatedPressable>
                  </View>
                ) : (
                  <AnimatedPressable
                    onPress={handleOpenInlineCreate}
                    disabled={busy}
                    pressScale={0.98}
                    haptic="light"
                    style={[
                      styles.newCategoryTrigger,
                      { borderColor: colors.border },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Create new category or tag"
                  >
                    <View
                      style={[
                        styles.newCategoryIconBadge,
                        { backgroundColor: accentMuted },
                      ]}
                    >
                      <Ionicons name="add" size={16} color={accent} />
                    </View>
                    <Text style={[styles.newCategoryLabel, { color: accent }]}>
                      New Category / Tag
                    </Text>
                  </AnimatedPressable>
                )}
              </Animated.View>
            </ScrollView>
          </View>
        )}
      </AnimatedPanel>

      {/* Inline error feedback */}
      {errorMessage ? (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle" size={15} color={colors.danger} />
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      {/* Thumb-Zone Footer Actions */}
      <View style={styles.footer}>
        <AnimatedPressable
          onPress={() => void handleConfirm()}
          disabled={busy}
          pressScale={0.975}
          haptic="medium"
          style={[
            styles.primaryBtn,
            { backgroundColor: accent },
            busy && styles.disabledControl,
          ]}
          accessibilityRole="button"
          accessibilityLabel={primaryLabel}
        >
          {submitting ? (
            <ActivityIndicator size="small" color={colors.textOnAccent} />
          ) : (
            <View style={styles.primaryBtnInner}>
              <Ionicons
                name={primaryIcon}
                size={18}
                color={colors.textOnAccent}
                style={styles.primaryBtnIcon}
              />
              <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
            </View>
          )}
        </AnimatedPressable>

        {mode === 'manage' && onRemove ? (
          <AnimatedPressable
            onPress={() => void handleRemove()}
            disabled={busy}
            pressScale={0.975}
            style={[styles.removeBtn, busy && styles.disabledControl]}
            accessibilityRole="button"
            accessibilityLabel="Remove from Library"
          >
            {removing ? (
              <ActivityIndicator size="small" color={colors.danger} />
            ) : (
              <View style={styles.primaryBtnInner}>
                <Ionicons
                  name="trash-outline"
                  size={16}
                  color={colors.danger}
                  style={styles.primaryBtnIcon}
                />
                <Text style={styles.removeBtnText}>Remove from Library</Text>
              </View>
            )}
          </AnimatedPressable>
        ) : null}
      </View>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  thumbWrap: {
    width: 44,
    height: 62,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
  },
  thumbPlaceholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  headerText: {
    flex: 1,
    gap: 3,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  headerSubtitle: {
    ...typography.caption1,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  mangaTitle: {
    ...typography.headline,
    fontSize: 16,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  destinationSection: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  panelWrap: {
    paddingHorizontal: spacing.lg,
  },
  lockedCard: {
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
    marginBottom: spacing.md,
  },
  lockedIconWrap: {
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  lockedTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: spacing.xs,
    textAlign: 'center',
  },
  lockedBody: {
    ...typography.footnote,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  unlockPill: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  unlockPillIcon: {
    marginRight: spacing.xs + 2,
  },
  unlockPillText: {
    ...typography.footnote,
    fontWeight: '600',
    color: colors.vault,
  },
  categoriesWrap: {
    marginBottom: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    ...typography.footnote,
    fontWeight: '600',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  countPill: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 3,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
  },
  countPillDefault: {
    backgroundColor: colors.card,
    borderColor: colors.borderSubtle,
  },
  countPillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  countPillTextDefault: {
    color: colors.textTertiary,
  },
  list: {
    maxHeight: 260,
  },
  listContent: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  emptyHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  emptyHintText: {
    ...typography.footnote,
    color: colors.textSecondary,
    flex: 1,
    lineHeight: 18,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    gap: spacing.md,
  },
  categoryName: {
    ...typography.callout,
    color: colors.textPrimary,
    flex: 1,
    fontWeight: '500',
  },
  categoryNameChecked: {
    fontWeight: '600',
  },
  newCategoryTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: spacing.md,
  },
  newCategoryIconBadge: {
    width: 26,
    height: 26,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newCategoryLabel: {
    ...typography.callout,
    fontWeight: '600',
  },
  inlineCreateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 50,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs + 2,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: 1,
    gap: spacing.sm,
  },
  inlineInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: spacing.xs + 2,
  },
  inlineAddBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 56,
  },
  inlineAddBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textOnAccent,
  },
  inlineCancelBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.dangerMuted,
  },
  errorText: {
    ...typography.footnote,
    color: colors.danger,
    flex: 1,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  primaryBtn: {
    height: 50,
    borderRadius: radii.md + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnIcon: {
    marginRight: spacing.xs + 3,
  },
  primaryBtnText: {
    ...typography.callout,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
  removeBtn: {
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.dangerMuted,
    borderWidth: layout.hairline,
    borderColor: 'rgba(239, 68, 68, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: {
    ...typography.subheadline,
    fontWeight: '600',
    color: colors.danger,
  },
  disabledControl: {
    opacity: 0.48,
  },
});
