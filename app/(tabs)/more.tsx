import React, { useCallback, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CategoryModal } from '../../src/components';
import {
  clearCookies,
  getAllCookies,
  getSetting,
  setSetting,
} from '../../src/db';
import { getAllSources } from '../../src/sources';
import { useSettingsStore, useVaultStore } from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { ReadingMode } from '../../src/types/manga';

const AUTO_NEXT_SETTING_KEY = 'reader.autoNextChapter';

const TIMEOUT_OPTIONS = [
  { label: 'Immediate', seconds: 0 },
  { label: '1m', seconds: 60 },
  { label: '5m', seconds: 300 },
] as const;

const PRELOAD_OPTIONS = [3, 4, 5] as const;

export default function MoreScreen() {
  const insets = useSafeAreaInsets();

  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);
  const biometricsAvailable = useVaultStore((s) => s.biometricsAvailable);
  const biometricsEnabled = useVaultStore((s) => s.biometricsEnabled);
  const biometricType = useVaultStore((s) => s.biometricType);
  const autoLockTimeoutSeconds = useVaultStore((s) => s.autoLockTimeoutSeconds);
  const hidePrivateInRecents = useVaultStore((s) => s.hidePrivateInRecents);
  const openAuthModal = useVaultStore((s) => s.openAuthModal);
  const setBiometricsEnabled = useVaultStore((s) => s.setBiometricsEnabled);
  const setAutoLockTimeoutSeconds = useVaultStore(
    (s) => s.setAutoLockTimeoutSeconds,
  );
  const setHidePrivateInRecents = useVaultStore(
    (s) => s.setHidePrivateInRecents,
  );
  const lockVault = useVaultStore((s) => s.lock);

  const readerSettings = useSettingsStore((s) => s.readerSettings);
  const updateReaderSettings = useSettingsStore((s) => s.updateReaderSettings);

  const [autoNextChapter, setAutoNextChapter] = useState(true);
  const [savedCookieCount, setSavedCookieCount] = useState<number>(0);
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);

  const accent = isUnlocked ? colors.vault : colors.accent;

  const refreshMeta = useCallback(async () => {
    const [autoNext, cookies] = await Promise.all([
      getSetting<boolean>(AUTO_NEXT_SETTING_KEY, true),
      getAllCookies(),
    ]);
    setAutoNextChapter(autoNext);
    setSavedCookieCount(cookies.length);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshMeta();
    }, [refreshMeta]),
  );

  const biometricLabel =
    biometricType === 'faceid'
      ? 'Face ID'
      : biometricType === 'touchid'
        ? 'Touch ID'
        : 'Biometrics';

  const vaultStatusLabel = !isPinConfigured
    ? 'Not Configured'
    : isUnlocked
      ? 'Unlocked'
      : 'Locked';

  const vaultStatusColor = !isPinConfigured
    ? colors.textTertiary
    : isUnlocked
      ? colors.vault
      : colors.success;

  const handleToggleAutoNext = (value: boolean) => {
    void Haptics.selectionAsync();
    setAutoNextChapter(value);
    void setSetting(AUTO_NEXT_SETTING_KEY, value);
  };

  const handleClearImageCache = () => {
    Alert.alert(
      'Clear Image Cache',
      'Remove cached covers and reader pages from memory and disk?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cache',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await Promise.all([
                Image.clearDiskCache(),
                Image.clearMemoryCache(),
              ]);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              Alert.alert('Cache Cleared', 'Image cache has been freed.');
            })();
          },
        },
      ],
    );
  };

  const handleClearCookies = () => {
    Alert.alert(
      'Clear Saved Site Cookies',
      'Delete saved Cloudflare and session cookies for all sources? You can re-verify anytime via Browse → WebView.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cookies',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const existing = await getAllCookies();
              const allIds = new Set<string>([
                ...existing.map((c) => c.sourceId),
                ...getAllSources().map((s) => s.id),
              ]);
              await Promise.all(
                Array.from(allIds).map((id) => clearCookies(id)),
              );
              setSavedCookieCount(0);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              Alert.alert(
                'Cookies Cleared',
                'All saved source cookies have been removed.',
              );
            })();
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>More</Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: layout.tabBarHeight + insets.bottom + spacing.xxl },
        ]}
      >
        {/* PRIVATE VAULT SECTION */}
        <Text style={styles.sectionLabel}>PRIVATE VAULT</Text>
        <View
          style={[
            styles.card,
            isUnlocked && { borderColor: colors.vaultBorder },
          ]}
        >
          {/* Status Row */}
          <View style={styles.row}>
            <View
              style={[
                styles.iconBadge,
                { backgroundColor: colors.vaultMuted },
              ]}
            >
              <Ionicons
                name={isUnlocked ? 'lock-open' : 'lock-closed'}
                size={18}
                color={colors.vault}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Vault Status</Text>
              <Text style={styles.rowSubtitle}>
                Hidden 18+ library & isolated history
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isUnlocked
                    ? colors.vaultMuted
                    : colors.card,
                  borderColor: isUnlocked ? colors.vaultBorder : colors.border,
                },
              ]}
            >
              <View
                style={[styles.statusDot, { backgroundColor: vaultStatusColor }]}
              />
              <Text style={[styles.statusText, { color: vaultStatusColor }]}>
                {vaultStatusLabel}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          {/* Set Up / Change PIN */}
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              openAuthModal(isPinConfigured ? 'change' : 'setup');
            }}
            style={({ pressed }) => [
              styles.row,
              pressed && styles.rowPressed,
            ]}
          >
            <View
              style={[styles.iconBadge, { backgroundColor: colors.card }]}
            >
              <Ionicons
                name="keypad-outline"
                size={18}
                color={colors.textPrimary}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>
                {isPinConfigured ? 'Change Vault PIN' : 'Set Up Vault PIN'}
              </Text>
              <Text style={styles.rowSubtitle}>
                {isPinConfigured
                  ? 'Update your 4–6 digit security passcode'
                  : 'Create a PIN to protect private series & history'}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={17}
              color={colors.textMuted}
            />
          </Pressable>

          {/* Biometrics Switch */}
          {biometricsAvailable ? (
            <>
              <View style={styles.divider} />
              <View style={styles.row}>
                <View
                  style={[styles.iconBadge, { backgroundColor: colors.card }]}
                >
                  <Ionicons
                    name={
                      biometricType === 'touchid'
                        ? 'finger-print'
                        : 'scan-outline'
                    }
                    size={18}
                    color={colors.vault}
                  />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>Unlock with {biometricLabel}</Text>
                  <Text style={styles.rowSubtitle}>
                    Authenticate instantly on iOS
                  </Text>
                </View>
                <Switch
                  value={biometricsEnabled}
                  onValueChange={(val) => {
                    void Haptics.selectionAsync();
                    void setBiometricsEnabled(val);
                  }}
                  trackColor={{ false: colors.border, true: colors.vault }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </>
          ) : null}

          <View style={styles.divider} />

          {/* Privacy Shield in App Switcher */}
          <View style={styles.row}>
            <View
              style={[styles.iconBadge, { backgroundColor: colors.card }]}
            >
              <Ionicons
                name="eye-off-outline"
                size={18}
                color={colors.textPrimary}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Privacy Shield in App Switcher</Text>
              <Text style={styles.rowSubtitle}>
                Masks screen immediately when switching apps
              </Text>
            </View>
            <Switch
              value={hidePrivateInRecents}
              onValueChange={(val) => {
                void Haptics.selectionAsync();
                void setHidePrivateInRecents(val);
              }}
              trackColor={{ false: colors.border, true: colors.vault }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          {/* Auto-Lock Timeout Selector */}
          <View style={styles.stackedRow}>
            <View style={styles.stackedHeader}>
              <Text style={styles.rowTitle}>Auto-Lock Timeout</Text>
              <Text style={styles.rowSubtitle}>
                Lock vault automatically on background
              </Text>
            </View>
            <View style={styles.segmentedControl}>
              {TIMEOUT_OPTIONS.map((opt) => {
                const active = autoLockTimeoutSeconds === opt.seconds;
                return (
                  <Pressable
                    key={opt.label}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void setAutoLockTimeoutSeconds(opt.seconds);
                    }}
                    style={[
                      styles.segmentItem,
                      active && { backgroundColor: colors.vault },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        active && styles.segmentTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Lock Vault Now CTA when Unlocked */}
          {isUnlocked ? (
            <>
              <View style={styles.divider} />
              <View style={styles.lockNowWrap}>
                <Pressable
                  onPress={() => {
                    void Haptics.notificationAsync(
                      Haptics.NotificationFeedbackType.Success,
                    );
                    lockVault();
                  }}
                  style={({ pressed }) => [
                    styles.lockNowButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="lock-closed" size={16} color="#FFFFFF" />
                  <Text style={styles.lockNowButtonText}>Lock Vault Now</Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </View>

        {/* READER DEFAULTS SECTION */}
        <Text style={styles.sectionLabel}>READER DEFAULTS</Text>
        <View style={styles.card}>
          {/* Default Reading Mode */}
          <View style={styles.stackedRow}>
            <View style={styles.stackedHeader}>
              <Text style={styles.rowTitle}>Default Reading Mode</Text>
              <Text style={styles.rowSubtitle}>
                Can also be overridden per series inside the reader
              </Text>
            </View>
            <View style={styles.segmentedControl}>
              {(
                [
                  { id: 'webtoon', label: 'Webtoon' },
                  { id: 'manga_rtl', label: 'Manga RTL' },
                ] as { id: ReadingMode; label: string }[]
              ).map((mode) => {
                const active = readerSettings.defaultReadingMode === mode.id;
                return (
                  <Pressable
                    key={mode.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void updateReaderSettings({
                        defaultReadingMode: mode.id,
                      });
                    }}
                    style={[
                      styles.segmentItem,
                      active && { backgroundColor: accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        active && styles.segmentTextActive,
                      ]}
                    >
                      {mode.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.divider} />

          {/* Preload Pages */}
          <View style={styles.stackedRow}>
            <View style={styles.stackedHeader}>
              <Text style={styles.rowTitle}>Preload Pages Ahead</Text>
              <Text style={styles.rowSubtitle}>
                Prefetches upcoming panels for instant scrolling
              </Text>
            </View>
            <View style={styles.segmentedControl}>
              {PRELOAD_OPTIONS.map((count) => {
                const active = readerSettings.preloadAhead === count;
                return (
                  <Pressable
                    key={count}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void updateReaderSettings({ preloadAhead: count });
                    }}
                    style={[
                      styles.segmentItem,
                      active && { backgroundColor: accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        active && styles.segmentTextActive,
                      ]}
                    >
                      {count} pages
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.divider} />

          {/* Auto-transition Next Chapter */}
          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Auto-transition Next Chapter</Text>
              <Text style={styles.rowSubtitle}>
                Seamlessly continue at the end of each chapter
              </Text>
            </View>
            <Switch
              value={autoNextChapter}
              onValueChange={handleToggleAutoNext}
              trackColor={{ false: colors.border, true: accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          {/* Show Page Number */}
          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Show Page Number</Text>
              <Text style={styles.rowSubtitle}>
                Subtle floating page pill while reading
              </Text>
            </View>
            <Switch
              value={readerSettings.showPageNumber}
              onValueChange={(val) => {
                void Haptics.selectionAsync();
                void updateReaderSettings({ showPageNumber: val });
              }}
              trackColor={{ false: colors.border, true: accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          {/* Tap Zones */}
          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Tap Zones</Text>
              <Text style={styles.rowSubtitle}>
                Tap edges to advance pages, center for controls
              </Text>
            </View>
            <Switch
              value={readerSettings.tapZonesEnabled}
              onValueChange={(val) => {
                void Haptics.selectionAsync();
                void updateReaderSettings({ tapZonesEnabled: val });
              }}
              trackColor={{ false: colors.border, true: accent }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          {/* Incognito Mode */}
          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Incognito Mode</Text>
              <Text style={styles.rowSubtitle}>
                Pause recording reading history temporarily
              </Text>
            </View>
            <Switch
              value={readerSettings.incognitoMode}
              onValueChange={(val) => {
                void Haptics.selectionAsync();
                void updateReaderSettings({ incognitoMode: val });
              }}
              trackColor={{ false: colors.border, true: accent }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* STORAGE & SOURCES SECTION */}
        <Text style={styles.sectionLabel}>STORAGE & SOURCES</Text>
        <View style={styles.card}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setCategoryModalVisible(true);
            }}
            style={({ pressed }) => [
              styles.row,
              pressed && styles.rowPressed,
            ]}
          >
            <View
              style={[styles.iconBadge, { backgroundColor: colors.card }]}
            >
              <Ionicons name="pricetags-outline" size={18} color={accent} />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>
                Manage {isUnlocked ? 'Private Vault' : 'Library'} Categories
              </Text>
              <Text style={styles.rowSubtitle}>
                Create, rename, or remove category tabs
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={17}
              color={colors.textMuted}
            />
          </Pressable>

          <View style={styles.divider} />

          <Pressable
            onPress={handleClearImageCache}
            style={({ pressed }) => [
              styles.row,
              pressed && styles.rowPressed,
            ]}
          >
            <View
              style={[styles.iconBadge, { backgroundColor: colors.card }]}
            >
              <Ionicons
                name="images-outline"
                size={18}
                color={colors.textPrimary}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Clear Image Cache</Text>
              <Text style={styles.rowSubtitle}>
                Free disk & memory cover/page cache
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={17}
              color={colors.textMuted}
            />
          </Pressable>

          <View style={styles.divider} />

          <Pressable
            onPress={handleClearCookies}
            style={({ pressed }) => [
              styles.row,
              pressed && styles.rowPressed,
            ]}
          >
            <View
              style={[styles.iconBadge, { backgroundColor: colors.card }]}
            >
              <Ionicons
                name="globe-outline"
                size={18}
                color={colors.textPrimary}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Clear Saved Site Cookies</Text>
              <Text style={styles.rowSubtitle}>
                {savedCookieCount > 0
                  ? `${savedCookieCount} source session${savedCookieCount > 1 ? 's' : ''} saved`
                  : 'No Cloudflare cookies currently stored'}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={17}
              color={colors.textMuted}
            />
          </Pressable>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerTitle}>Mihon for iOS</Text>
          <Text style={styles.footerMeta}>
            Version 1.0.0 · AMOLED Dark · 4 Sources Built-in
          </Text>
        </View>
      </ScrollView>

      <CategoryModal
        visible={categoryModalVisible}
        mode="manage"
        isPrivate={isUnlocked}
        onClose={() => setCategoryModalVisible(false)}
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerTitle: {
    ...typography.title2,
    color: colors.textPrimary,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  sectionLabel: {
    ...typography.caption2,
    color: colors.textTertiary,
    letterSpacing: 0.7,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  rowPressed: {
    backgroundColor: colors.cardPressed,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: radii.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...typography.callout,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  rowSubtitle: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  divider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.md,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  stackedRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm + 2,
  },
  stackedHeader: {
    gap: 2,
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radii.md,
    padding: 3,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    gap: 3,
  },
  segmentItem: {
    flex: 1,
    height: 34,
    borderRadius: radii.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  lockNowWrap: {
    padding: spacing.md,
  },
  lockNowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.vault,
  },
  lockNowButtonText: {
    ...typography.callout,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
  },
  footer: {
    alignItems: 'center',
    paddingTop: spacing.xxl,
    paddingBottom: spacing.md,
    gap: 4,
  },
  footerTitle: {
    ...typography.footnote,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  footerMeta: {
    ...typography.caption2,
    color: colors.textMuted,
    fontWeight: '500',
  },
});
