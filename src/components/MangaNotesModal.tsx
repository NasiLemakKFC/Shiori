import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { setMangaNotes } from '../db';
import { colors, layout, radii, spacing } from '../theme/tokens';
import { AnimatedPressable, AnimatedSheet } from './motion';

export interface MangaNotesModalProps {
  visible: boolean;
  mangaKey: string;
  mangaTitle: string;
  initialNotes?: string;
  isPrivate?: boolean;
  /** Optional hook invoked right before persisting notes (e.g. ensure manga row exists in SQLite). */
  onEnsurePersisted?: () => Promise<void>;
  onSaved: (notes: string | undefined) => void;
  onClose: () => void;
}

export function MangaNotesModal({
  visible,
  mangaKey,
  mangaTitle,
  initialNotes = '',
  isPrivate = false,
  onEnsurePersisted,
  onSaved,
  onClose,
}: MangaNotesModalProps) {
  const [text, setText] = useState(initialNotes);
  const [saving, setSaving] = useState(false);

  const accentColor = isPrivate ? colors.vault : colors.accent;

  useEffect(() => {
    if (visible) {
      setText(initialNotes);
      setSaving(false);
    }
  }, [visible, initialNotes]);

  const handleSave = useCallback(async () => {
    if (!mangaKey || saving) return;
    setSaving(true);
    try {
      if (onEnsurePersisted) {
        await onEnsurePersisted();
      }
      const trimmed = text.trim();
      await setMangaNotes(mangaKey, trimmed);
      onSaved(trimmed.length > 0 ? trimmed : undefined);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      Alert.alert(
        'Could Not Save Notes',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }, [mangaKey, saving, onEnsurePersisted, text, onSaved, onClose]);

  const handleClear = useCallback(async () => {
    if (!mangaKey || saving) return;
    setSaving(true);
    try {
      if (onEnsurePersisted) {
        await onEnsurePersisted();
      }
      await setMangaNotes(mangaKey, '');
      setText('');
      onSaved(undefined);
      void Haptics.selectionAsync();
      onClose();
    } catch (err) {
      Alert.alert(
        'Could Not Clear Notes',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }, [mangaKey, saving, onEnsurePersisted, onSaved, onClose]);

  const hasContent = text.trim().length > 0 || initialNotes.trim().length > 0;

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={isPrivate ? colors.vaultBorder : undefined}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <View
              style={[
                styles.headerIconBadge,
                isPrivate && styles.headerIconBadgeVault,
              ]}
            >
              <Ionicons
                name="document-text-outline"
                size={18}
                color={accentColor}
              />
            </View>
            <View style={styles.headerTextCol}>
              <Text style={styles.title}>Notes</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {mangaTitle}
              </Text>
            </View>
          </View>

          <AnimatedPressable
            onPress={onClose}
            hitSlop={layout.hitSlop}
            pressScale={0.9}
            haptic="selection"
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close notes"
          >
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </AnimatedPressable>
        </View>

        <View style={styles.inputWrap}>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder="Write personal notes, alternate titles, or reading reminders..."
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            textAlignVertical="top"
            autoFocus
            editable={!saving}
            selectionColor={accentColor}
            keyboardAppearance="dark"
          />
          <Text style={styles.charCount}>
            {text.length > 0 ? `${text.length} chars` : 'Stored locally'}
          </Text>
        </View>

        <View style={styles.footer}>
          <AnimatedPressable
            onPress={() => void handleClear()}
            disabled={!hasContent || saving}
            pressScale={0.96}
            haptic="selection"
            style={[
              styles.clearBtn,
              (!hasContent || saving) && styles.btnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Clear notes"
          >
            <Ionicons
              name="trash-outline"
              size={16}
              color={hasContent ? colors.danger : colors.textMuted}
            />
            <Text
              style={[
                styles.clearBtnText,
                !hasContent && styles.clearBtnTextDisabled,
              ]}
            >
              Clear
            </Text>
          </AnimatedPressable>

          <AnimatedPressable
            onPress={() => void handleSave()}
            disabled={saving}
            pressScale={0.97}
            haptic="light"
            style={[
              styles.saveBtn,
              { backgroundColor: accentColor },
              saving && styles.btnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Save notes"
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.textPrimary} />
            ) : (
              <>
                <Ionicons
                  name="checkmark"
                  size={17}
                  color={colors.textPrimary}
                />
                <Text style={styles.saveBtnText}>Save</Text>
              </>
            )}
          </AnimatedPressable>
        </View>
      </View>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
  },
  headerIconBadge: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconBadgeVault: {
    backgroundColor: colors.vaultMuted,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputWrap: {
    backgroundColor: colors.input,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  input: {
    minHeight: 140,
    maxHeight: 240,
    fontSize: 15,
    lineHeight: 22,
    color: colors.textPrimary,
    padding: 0,
  },
  charCount: {
    fontSize: 11,
    color: colors.textMuted,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 13,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  clearBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.danger,
  },
  clearBtnTextDisabled: {
    color: colors.textMuted,
  },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: radii.md,
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  btnDisabled: {
    opacity: 0.5,
  },
});
