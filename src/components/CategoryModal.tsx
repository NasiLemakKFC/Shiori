import React, {
  type ComponentRef,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useLibraryStore } from '../store';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import type { Category, LibraryManga } from '../types/manga';
import {
  AnimatedPressable,
  AnimatedSheet,
  LAYOUT_SPRING,
  SpringCheckmark,
} from './motion';

export type CategoryModalMode = 'manage' | 'assign';

export interface CategoryModalProps {
  visible: boolean;
  mode: CategoryModalMode;
  isPrivate: boolean;
  manga?: LibraryManga | null;
  onClose: () => void;
}

export function CategoryModal({
  visible,
  mode,
  isPrivate,
  manga,
  onClose,
}: CategoryModalProps) {
  const normalCategories = useLibraryStore((s) => s.normalCategories);
  const privateCategories = useLibraryStore((s) => s.privateCategories);
  const createCategory = useLibraryStore((s) => s.createCategory);
  const renameCategory = useLibraryStore((s) => s.renameCategory);
  const deleteCategory = useLibraryStore((s) => s.deleteCategory);
  const assignCategories = useLibraryStore((s) => s.assignCategories);

  const renameInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const wasVisibleRef = useRef(false);

  const categories = isPrivate ? privateCategories : normalCategories;
  const accent = isPrivate ? colors.vault : colors.accent;
  const accentMuted = isPrivate ? colors.vaultMuted : colors.accentMuted;
  const accentBorder = isPrivate ? colors.vaultBorder : colors.borderFocused;

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;

    if (!visible) {
      if (wasVisible) {
        setNewName('');
        setEditingId(null);
        setEditingName('');
      }
      return;
    }

    if (!wasVisible) {
      if (mode === 'assign' && manga) {
        setSelectedIds([...manga.categoryIds]);
      } else {
        setSelectedIds([]);
      }
    }
  }, [visible, mode, manga]);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const created = await createCategory(trimmed, isPrivate);
      setNewName('');
      if (mode === 'assign') {
        setSelectedIds((prev) =>
          prev.includes(created.id) ? prev : [...prev, created.id],
        );
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert(
        'Could not create category',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStartRename = (category: Category) => {
    setEditingId(category.id);
    setEditingName(category.name);
    setTimeout(() => {
      renameInputRef.current?.focus();
    }, 40);
  };

  const handleCommitRename = async () => {
    if (!editingId || busy) return;
    const trimmed = editingName.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusy(true);
    try {
      await renameCategory(editingId, trimmed, isPrivate);
      setEditingId(null);
      setEditingName('');
      void Haptics.selectionAsync();
    } catch (err) {
      Alert.alert(
        'Could not rename category',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (category: Category) => {
    Alert.alert(
      'Delete Category',
      `Remove "${category.name}"? Manga in this category will remain in your ${isPrivate ? 'Private Vault' : 'Library'}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await deleteCategory(category.id, isPrivate);
              setSelectedIds((prev) => prev.filter((id) => id !== category.id));
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Warning,
              );
            })();
          },
        },
      ],
    );
  };

  const toggleSelection = (categoryId: string) => {
    setSelectedIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId],
    );
  };

  const handleSaveAssignment = async () => {
    if (!manga || busy) return;
    setBusy(true);
    try {
      await assignCategories(manga.id, selectedIds);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      Alert.alert(
        'Failed to assign categories',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const title =
    mode === 'assign'
      ? 'Assign Categories'
      : isPrivate
        ? 'Private Vault Categories'
        : 'Library Categories';

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={isPrivate ? colors.vaultBorder : undefined}
      maxHeight="84%"
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          {isPrivate ? (
            <Ionicons
              name="lock-closed"
              size={16}
              color={colors.vault}
              style={styles.headerIcon}
            />
          ) : null}
          <Text style={styles.headerTitle} numberOfLines={1}>
            {title}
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

      {mode === 'assign' && manga ? (
        <Text style={styles.mangaSubtitle} numberOfLines={1}>
          {manga.title}
        </Text>
      ) : null}

      {/* Add new category input */}
      <View style={styles.addRow}>
        <TextInput
          value={newName}
          onChangeText={setNewName}
          placeholder={
            isPrivate ? 'New private category...' : 'New category name...'
          }
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
          returnKeyType="done"
          onSubmitEditing={() => void handleCreate()}
          maxLength={40}
        />
        <AnimatedPressable
          onPress={() => void handleCreate()}
          disabled={!newName.trim() || busy}
          pressScale={0.93}
          haptic="light"
          style={[
            styles.addButton,
            { backgroundColor: accent },
            (!newName.trim() || busy) && styles.disabledBtn,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Add category"
        >
          <Ionicons name="add" size={20} color="#FFFFFF" />
        </AnimatedPressable>
      </View>

      {/* Categories list */}
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {categories.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons
              name="folder-open-outline"
              size={24}
              color={colors.textTertiary}
            />
            <Text style={styles.emptyText}>
              {isPrivate
                ? 'No private categories yet. Create one above.'
                : 'No categories yet. Create one above to organize your library.'}
            </Text>
          </View>
        ) : (
          categories.map((cat) => {
            const isSelected = selectedIds.includes(cat.id);
            const isEditing = editingId === cat.id;

            if (mode === 'assign') {
              return (
                <Animated.View key={cat.id} layout={LAYOUT_SPRING}>
                  <AnimatedPressable
                    onPress={() => toggleSelection(cat.id)}
                    pressScale={0.98}
                    pressOpacity={0.92}
                    haptic="selection"
                    style={[
                      styles.row,
                      isSelected && {
                        backgroundColor: accentMuted,
                        borderColor: accentBorder,
                      },
                    ]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    accessibilityLabel={cat.name}
                  >
                    <SpringCheckmark
                      checked={isSelected}
                      accentColor={accent}
                    />
                    <Text
                      style={[
                        styles.rowText,
                        isSelected && styles.rowTextSelected,
                      ]}
                      numberOfLines={1}
                    >
                      {cat.name}
                    </Text>
                  </AnimatedPressable>
                </Animated.View>
              );
            }

            return (
              <Animated.View
                key={cat.id}
                layout={LAYOUT_SPRING}
                style={styles.row}
              >
                {isEditing ? (
                  <>
                    <TextInput
                      ref={renameInputRef}
                      value={editingName}
                      onChangeText={setEditingName}
                      autoFocus
                      style={[styles.inlineInput, { borderBottomColor: accent }]}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleCommitRename()}
                      maxLength={40}
                    />
                    <AnimatedPressable
                      onPress={() => void handleCommitRename()}
                      hitSlop={layout.hitSlop}
                      pressScale={0.88}
                      haptic="light"
                      style={styles.iconAction}
                      accessibilityRole="button"
                      accessibilityLabel="Save rename"
                    >
                      <Ionicons
                        name="checkmark"
                        size={20}
                        color={colors.success}
                      />
                    </AnimatedPressable>
                    <AnimatedPressable
                      onPress={() => setEditingId(null)}
                      hitSlop={layout.hitSlop}
                      pressScale={0.88}
                      haptic="selection"
                      style={styles.iconAction}
                      accessibilityRole="button"
                      accessibilityLabel="Cancel rename"
                    >
                      <Ionicons
                        name="close"
                        size={20}
                        color={colors.textTertiary}
                      />
                    </AnimatedPressable>
                  </>
                ) : (
                  <>
                    <Ionicons
                      name="pricetag-outline"
                      size={18}
                      color={accent}
                    />
                    <Text style={styles.rowText} numberOfLines={1}>
                      {cat.name}
                    </Text>
                    <AnimatedPressable
                      onPress={() => handleStartRename(cat)}
                      hitSlop={layout.hitSlop}
                      pressScale={0.88}
                      haptic="selection"
                      style={styles.iconAction}
                      accessibilityRole="button"
                      accessibilityLabel={`Rename ${cat.name}`}
                    >
                      <Ionicons
                        name="pencil-outline"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </AnimatedPressable>
                    <AnimatedPressable
                      onPress={() => handleDelete(cat)}
                      hitSlop={layout.hitSlop}
                      pressScale={0.88}
                      haptic="light"
                      style={styles.iconAction}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${cat.name}`}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={colors.danger}
                      />
                    </AnimatedPressable>
                  </>
                )}
              </Animated.View>
            );
          })
        )}
      </ScrollView>

      {/* Footer CTA */}
      <View style={styles.footer}>
        {mode === 'assign' ? (
          <AnimatedPressable
            onPress={() => void handleSaveAssignment()}
            disabled={busy}
            pressScale={0.975}
            haptic="medium"
            style={[
              styles.primaryBtn,
              { backgroundColor: accent },
              busy && styles.disabledBtn,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Save Categories"
          >
            <Text style={styles.primaryBtnText}>Save Categories</Text>
          </AnimatedPressable>
        ) : (
          <AnimatedPressable
            onPress={onClose}
            pressScale={0.975}
            haptic="selection"
            style={styles.secondaryBtn}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={styles.secondaryBtnText}>Done</Text>
          </AnimatedPressable>
        )}
      </View>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: spacing.sm,
  },
  headerIcon: {
    marginRight: spacing.xs + 2,
  },
  headerTitle: {
    ...typography.headline,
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
  },
  mangaSubtitle: {
    ...typography.footnote,
    color: colors.textSecondary,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  input: {
    flex: 1,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
    fontSize: 15,
  },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.42,
  },
  list: {
    maxHeight: 290,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    gap: spacing.sm,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    gap: spacing.sm,
  },
  emptyText: {
    ...typography.footnote,
    color: colors.textTertiary,
    textAlign: 'center',
    maxWidth: 250,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  rowText: {
    ...typography.callout,
    color: colors.textPrimary,
    flex: 1,
    fontWeight: '500',
  },
  rowTextSelected: {
    fontWeight: '600',
  },
  inlineInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.accent,
  },
  iconAction: {
    padding: spacing.xs + 2,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
  },
  primaryBtn: {
    height: 48,
    borderRadius: radii.md + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    ...typography.callout,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryBtn: {
    height: 46,
    borderRadius: radii.md + 2,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
