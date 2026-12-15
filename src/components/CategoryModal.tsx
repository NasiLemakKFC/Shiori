import React, { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useLibraryStore } from '../store';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import type { Category, LibraryManga } from '../types/manga';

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

  const categories = isPrivate ? privateCategories : normalCategories;
  const accent = isPrivate ? colors.vault : colors.accent;
  const accentMuted = isPrivate ? colors.vaultMuted : colors.accentMuted;

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) {
      setNewName('');
      setEditingId(null);
      setEditingName('');
      return;
    }
    if (mode === 'assign' && manga) {
      setSelectedIds([...manga.categoryIds]);
    } else {
      setSelectedIds([]);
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
    void Haptics.selectionAsync();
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
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            isPrivate && { borderColor: colors.vaultBorder },
          ]}
        >
          <BlurView
            intensity={75}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.sheetTint} />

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
            <Pressable
              onPress={onClose}
              hitSlop={layout.hitSlop}
              style={styles.closeBtn}
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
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
            <Pressable
              onPress={() => void handleCreate()}
              disabled={!newName.trim() || busy}
              style={({ pressed }) => [
                styles.addButton,
                { backgroundColor: accent },
                (!newName.trim() || busy) && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="add" size={20} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* Categories list */}
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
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
                    <Pressable
                      key={cat.id}
                      onPress={() => toggleSelection(cat.id)}
                      style={({ pressed }) => [
                        styles.row,
                        isSelected && {
                          backgroundColor: accentMuted,
                          borderColor: isPrivate
                            ? colors.vaultBorder
                            : colors.borderFocused,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons
                        name={isSelected ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={isSelected ? accent : colors.textTertiary}
                      />
                      <Text style={styles.rowText} numberOfLines={1}>
                        {cat.name}
                      </Text>
                    </Pressable>
                  );
                }

                return (
                  <View key={cat.id} style={styles.row}>
                    {isEditing ? (
                      <>
                        <TextInput
                          value={editingName}
                          onChangeText={setEditingName}
                          autoFocus
                          style={styles.inlineInput}
                          returnKeyType="done"
                          onSubmitEditing={() => void handleCommitRename()}
                          maxLength={40}
                        />
                        <Pressable
                          onPress={() => void handleCommitRename()}
                          hitSlop={layout.hitSlop}
                          style={styles.iconAction}
                        >
                          <Ionicons
                            name="checkmark"
                            size={20}
                            color={colors.success}
                          />
                        </Pressable>
                        <Pressable
                          onPress={() => setEditingId(null)}
                          hitSlop={layout.hitSlop}
                          style={styles.iconAction}
                        >
                          <Ionicons
                            name="close"
                            size={20}
                            color={colors.textTertiary}
                          />
                        </Pressable>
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
                        <Pressable
                          onPress={() => handleStartRename(cat)}
                          hitSlop={layout.hitSlop}
                          style={styles.iconAction}
                          accessibilityLabel={`Rename ${cat.name}`}
                        >
                          <Ionicons
                            name="pencil-outline"
                            size={18}
                            color={colors.textSecondary}
                          />
                        </Pressable>
                        <Pressable
                          onPress={() => handleDelete(cat)}
                          hitSlop={layout.hitSlop}
                          style={styles.iconAction}
                          accessibilityLabel={`Delete ${cat.name}`}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={18}
                            color={colors.danger}
                          />
                        </Pressable>
                      </>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>

          {/* Footer CTA */}
          <View style={styles.footer}>
            {mode === 'assign' ? (
              <Pressable
                onPress={() => void handleSaveAssignment()}
                disabled={busy}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: accent },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>Save Categories</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={onClose}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>Done</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  sheet: {
    borderRadius: radii.xl,
    overflow: 'hidden',
    borderWidth: layout.hairline,
    borderColor: colors.border,
    maxHeight: '78%',
  },
  sheetTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(13, 13, 15, 0.82)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: spacing.sm,
  },
  headerIcon: {
    marginRight: spacing.xs,
  },
  headerTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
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
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
    fontSize: 15,
  },
  addButton: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.78,
  },
  list: {
    maxHeight: 280,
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
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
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
  inlineInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.accent,
  },
  iconAction: {
    padding: spacing.xs,
  },
  footer: {
    padding: spacing.lg,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
  },
  primaryBtn: {
    height: 46,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    ...typography.callout,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  secondaryBtn: {
    height: 44,
    borderRadius: radii.md,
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
