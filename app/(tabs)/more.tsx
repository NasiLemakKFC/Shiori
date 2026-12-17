import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPressable,
  AnimatedSegmentedControl,
  CategoryModal,
  type SegmentedOption,
} from '../../src/components';
import {
  clearCookies,
  getAllCookies,
  getSetting,
  setSetting,
} from '../../src/db';
import { formatDownloadBytes } from '../../src/features/downloads';
import type { CropBorderMode } from '../../src/features/reader';
import { TrackerConnectFlow } from '../../src/features/trackers';
import { getAllSources } from '../../src/sources';
import {
  useDownloadStore,
  useSettingsStore,
  useTrackerStore,
  useVaultStore,
} from '../../src/store';
import { colors, layout, radii, spacing, typography } from '../../src/theme/tokens';
import type { ReadingMode } from '../../src/types/manga';
import type { TrackerId } from '../../src/types/tracker';

const AUTO_NEXT_SETTING_KEY = 'reader.autoNextChapter';
const CROP_BORDERS_SETTING_KEY = 'reader.cropBorders';

type TimeoutValue = '0' | '60' | '300';
type PreloadValue = '3' | '4' | '5';

const TIMEOUT_OPTIONS: readonly SegmentedOption<TimeoutValue>[] = [
  { value: '0', label: 'Immediate' },
  { value: '60', label: '1 min' },
  { value: '300', label: '5 min' },
];

const READING_MODE_OPTIONS: readonly SegmentedOption<ReadingMode>[] = [
  {
    value: 'webtoon',
    label: 'Webtoon',
    icon: 'swap-vertical-outline',
    activeIcon: 'swap-vertical',
  },
  {
    value: 'manga_rtl',
    label: 'Manga RTL',
    icon: 'book-outline',
    activeIcon: 'book',
  },
];

const PRELOAD_OPTIONS: readonly SegmentedOption<PreloadValue>[] = [
  { value: '3', label: '3' },
  { value: '4', label: '4' },
  { value: '5', label: '5' },
];

const CROP_BORDER_OPTIONS: readonly SegmentedOption<CropBorderMode>[] = [
  { value: 'off', label: 'Off' },
  { value: 'seamless', label: 'Seamless' },
  { value: 'strong', label: 'Strong' },
];

function normalizeCropBorderMode(value: unknown): CropBorderMode {
  if (value === 'off' || value === 'seamless' || value === 'strong') {
    return value;
  }
  return 'seamless';
}

function normalizeTimeoutValue(seconds: number): TimeoutValue {
  if (seconds === 60) return '60';
  if (seconds === 300) return '300';
  return '0';
}

function normalizePreloadValue(count: number): PreloadValue {
  if (count === 4) return '4';
  if (count === 5) return '5';
  return '3';
}

export default function MoreScreen() {
  const insets = useSafeAreaInsets();

  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const hasActiveSession = useVaultStore((s) => s.hasActiveSession);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);
  const biometricsAvailable = useVaultStore((s) => s.biometricsAvailable);
  const biometricsEnabled = useVaultStore((s) => s.biometricsEnabled);
  const biometricType = useVaultStore((s) => s.biometricType);
  const isExpoGoFaceIdRestricted = useVaultStore(
    (s) => s.isExpoGoFaceIdRestricted,
  );
  const autoLockTimeoutSeconds = useVaultStore((s) => s.autoLockTimeoutSeconds);
  const hidePrivateInRecents = useVaultStore((s) => s.hidePrivateInRecents);
  const openAuthModal = useVaultStore((s) => s.openAuthModal);
  const testAndSetBiometricsEnabled = useVaultStore(
    (s) => s.testAndSetBiometricsEnabled,
  );
  const setAutoLockTimeoutSeconds = useVaultStore(
    (s) => s.setAutoLockTimeoutSeconds,
  );
  const setHidePrivateInRecents = useVaultStore(
    (s) => s.setHidePrivateInRecents,
  );
  const lockVault = useVaultStore((s) => s.lock);

  const readerSettings = useSettingsStore((s) => s.readerSettings);
  const updateReaderSettings = useSettingsStore((s) => s.updateReaderSettings);

  const trackerAccounts = useTrackerStore((s) => s.accounts);
  const trackerAutoSync = useTrackerStore((s) => s.autoSyncEnabled);
  const setTrackerAutoSync = useTrackerStore((s) => s.setAutoSyncEnabled);
  const disconnectTracker = useTrackerStore((s) => s.disconnectTracker);

  const downloadRecords = useDownloadStore((s) => s.recordsByChapterKey);
  const getDownloadedGroups = useDownloadStore((s) => s.getDownloadedGroups);
  const getActiveQueue = useDownloadStore((s) => s.getActiveQueue);

  const [autoNextChapter, setAutoNextChapter] = useState(true);
  const [cropBorders, setCropBorders] = useState<CropBorderMode>('seamless');
  const [savedCookieCount, setSavedCookieCount] = useState<number>(0);
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [trackerSetupVisible, setTrackerSetupVisible] = useState(false);
  const [activeSetupTracker, setActiveSetupTracker] =
    useState<TrackerId>('anilist');

  const accent = isUnlocked ? colors.vault : colors.accent;
  const accentMuted = isUnlocked ? colors.vaultMuted : colors.accentMuted;

  const downloadedGroups = useMemo(
    () => getDownloadedGroups(isUnlocked),
    [downloadRecords, getDownloadedGroups, isUnlocked],
  );
  const activeDownloadQueue = useMemo(
    () => getActiveQueue(isUnlocked),
    [downloadRecords, getActiveQueue, isUnlocked],
  );
  const downloadedChapterCount = useMemo(
    () => downloadedGroups.reduce((sum, group) => sum + group.chapterCount, 0),
    [downloadedGroups],
  );
  const downloadedTotalBytes = useMemo(
    () => downloadedGroups.reduce((sum, group) => sum + group.totalBytes, 0),
    [downloadedGroups],
  );
  const activeQueueCount = useMemo(
    () =>
      activeDownloadQueue.filter(
        (item) => item.status === 'downloading' || item.status === 'queued',
      ).length,
    [activeDownloadQueue],
  );

  const refreshMeta = useCallback(async () => {
    const [autoNext, savedCrop, cookies] = await Promise.all([
      getSetting<boolean>(AUTO_NEXT_SETTING_KEY, true),
      getSetting<string>(CROP_BORDERS_SETTING_KEY, 'seamless'),
      getAllCookies(),
    ]);
    setAutoNextChapter(autoNext);
    setCropBorders(normalizeCropBorderMode(savedCrop));
    setSavedCookieCount(cookies.length);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshMeta();
    }, [refreshMeta]),
  );

  const biometricLabel =
    biometricType === 'faceid' || isExpoGoFaceIdRestricted
      ? 'Face ID'
      : biometricType === 'touchid'
        ? 'Touch ID'
        : 'Biometrics';

  const isWarmSession = !isUnlocked && hasActiveSession;

  const vaultStatusLabel = !isPinConfigured
    ? 'Not Configured'
    : isUnlocked
      ? 'Unlocked'
      : isWarmSession
        ? 'Quick-Switch Active'
        : 'Locked';

  const vaultStatusColor = !isPinConfigured
    ? colors.textTertiary
    : isUnlocked
      ? colors.vault
      : isWarmSession
        ? colors.vaultAmber
        : colors.success;

  const vaultStatusBg = isUnlocked
    ? colors.vaultMuted
    : isWarmSession
      ? colors.vaultAmberMuted
      : colors.card;

  const vaultStatusBorder = isUnlocked
    ? colors.vaultBorder
    : isWarmSession
      ? 'rgba(245, 158, 11, 0.35)'
      : colors.border;

  const handleToggleBiometrics = async (next: boolean) => {
    if (biometricBusy) return;
    void Haptics.selectionAsync();
    setBiometricBusy(true);
    try {
      const result = await testAndSetBiometricsEnabled(next);
      if (!result.ok && result.isExpoGoLimitation) {
        Alert.alert(
          'Face ID in Expo Go',
          result.message ??
            'Expo Go restricts Face ID on iOS. Your Vault PIN works now; Face ID activates automatically in EAS builds.',
        );
      } else if (!result.ok && !result.cancelled && result.message) {
        Alert.alert('Biometrics Unavailable', result.message);
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleToggleAutoNext = (value: boolean) => {
    void Haptics.selectionAsync();
    setAutoNextChapter(value);
    void setSetting(AUTO_NEXT_SETTING_KEY, value);
  };

  const handleChangeCropBorders = (mode: CropBorderMode) => {
    setCropBorders(mode);
    void setSetting(CROP_BORDERS_SETTING_KEY, mode);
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
            (isUnlocked || isWarmSession) && { borderColor: colors.vaultBorder },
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
                {isWarmSession
                  ? 'Tap the Privacy Eye to re-enter without PIN'
                  : 'Hidden 18+ library & isolated history'}
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: vaultStatusBg,
                  borderColor: vaultStatusBorder,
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
          <AnimatedPressable
            onPress={() => openAuthModal(isPinConfigured ? 'change' : 'setup')}
            pressScale={0.985}
            haptic="selection"
            style={styles.row}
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
          </AnimatedPressable>

          {/* Biometrics Switch + Expo Go Inline Note */}
          {biometricsAvailable || isExpoGoFaceIdRestricted ? (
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
                  disabled={biometricBusy}
                  onValueChange={(val) => void handleToggleBiometrics(val)}
                  trackColor={{ false: colors.border, true: colors.vault }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {isExpoGoFaceIdRestricted ? (
                <View style={styles.expoGoNotice}>
                  <Ionicons
                    name="information-circle-outline"
                    size={15}
                    color={colors.vault}
                    style={styles.expoGoNoticeIcon}
                  />
                  <Text style={styles.expoGoNoticeText}>
                    Expo Go restricts Face ID on iOS. Your Vault PIN works now;
                    Face ID activates automatically in EAS builds.
                  </Text>
                </View>
              ) : null}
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
                Keep quick-switch warm when hidden or backgrounded
              </Text>
            </View>
            <AnimatedSegmentedControl<TimeoutValue>
              options={TIMEOUT_OPTIONS}
              value={normalizeTimeoutValue(autoLockTimeoutSeconds)}
              onChange={(next) => void setAutoLockTimeoutSeconds(Number(next))}
              accentColor={colors.vault}
              size="sm"
            />
          </View>

          {/* Lock Vault Now CTA whenever Unlocked or Quick-Switch Session Active */}
          {isUnlocked || hasActiveSession ? (
            <>
              <View style={styles.divider} />
              <View style={styles.lockNowWrap}>
                <AnimatedPressable
                  onPress={lockVault}
                  pressScale={0.97}
                  haptic="medium"
                  style={styles.lockNowButton}
                >
                  <Ionicons name="lock-closed" size={16} color="#FFFFFF" />
                  <Text style={styles.lockNowButtonText}>Lock Vault Now</Text>
                </AnimatedPressable>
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
            <AnimatedSegmentedControl<ReadingMode>
              options={READING_MODE_OPTIONS}
              value={readerSettings.defaultReadingMode}
              onChange={(mode) =>
                void updateReaderSettings({ defaultReadingMode: mode })
              }
              accentColor={accent}
              size="sm"
            />
          </View>

          <View style={styles.divider} />

          {/* Default Crop Borders */}
          <View style={styles.stackedRow}>
            <View style={styles.stackedHeader}>
              <Text style={styles.rowTitle}>Default Crop Borders</Text>
              <Text style={styles.rowSubtitle}>
                Seamless hides page-end lines; Strong trims side & edge scan
                borders
              </Text>
            </View>
            <AnimatedSegmentedControl<CropBorderMode>
              options={CROP_BORDER_OPTIONS}
              value={cropBorders}
              onChange={handleChangeCropBorders}
              accentColor={accent}
              size="sm"
            />
          </View>

          <View style={styles.divider} />

          {/* Preload Pages */}
          <View style={styles.stackedRow}>
            <View style={styles.stackedHeader}>
              <Text style={styles.rowTitle}>Preload Pages</Text>
              <Text style={styles.rowSubtitle}>
                Prefetches upcoming panels for instant scrolling
              </Text>
            </View>
            <AnimatedSegmentedControl<PreloadValue>
              options={PRELOAD_OPTIONS}
              value={normalizePreloadValue(readerSettings.preloadAhead)}
              onChange={(next) =>
                void updateReaderSettings({ preloadAhead: Number(next) })
              }
              accentColor={accent}
              size="sm"
            />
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

        {/* TRACKING SECTION */}
        <Text style={styles.sectionLabel}>TRACKING</Text>
        <View style={styles.card}>
          {(
            [
              {
                id: 'anilist' as const,
                name: 'AniList',
                short: 'AL',
                brandColor: '#02A9FF',
                hint: 'Covers manga, manhwa & webtoons · Supports private entries',
              },
              {
                id: 'mal' as const,
                name: 'MyAnimeList',
                short: 'MAL',
                brandColor: '#2E51A2',
                hint: 'Sync reading progress & scores to your MAL list',
              },
            ] as const
          ).map((service, idx) => {
            const acc = trackerAccounts[service.id];
            return (
              <React.Fragment key={service.id}>
                {idx > 0 ? <View style={styles.divider} /> : null}
                <AnimatedPressable
                  onPress={() => {
                    if (acc.connected) {
                      Alert.alert(
                        `Disconnect ${service.name}?`,
                        acc.username
                          ? `Signed in as @${acc.username}. Local links will stay saved if you reconnect later.`
                          : `Disconnect your ${service.name} account?`,
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Disconnect',
                            style: 'destructive',
                            onPress: () => {
                              void disconnectTracker(service.id);
                              void Haptics.notificationAsync(
                                Haptics.NotificationFeedbackType.Warning,
                              );
                            },
                          },
                        ],
                      );
                    } else {
                      setActiveSetupTracker(service.id);
                      setTrackerSetupVisible(true);
                    }
                  }}
                  pressScale={0.985}
                  haptic="selection"
                  style={styles.row}
                >
                  <View
                    style={[
                      styles.trackerBadge,
                      { backgroundColor: service.brandColor },
                    ]}
                  >
                    <Text style={styles.trackerBadgeText}>{service.short}</Text>
                  </View>
                  <View style={styles.rowBody}>
                    <Text style={styles.rowTitle}>{service.name}</Text>
                    <Text style={styles.rowSubtitle}>
                      {acc.connected
                        ? acc.username
                          ? `Connected as @${acc.username} · Tap to disconnect`
                          : 'Connected · Tap to disconnect'
                        : service.hint}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.trackerActionPill,
                      acc.connected
                        ? styles.trackerConnectedPill
                        : { borderColor: service.brandColor },
                    ]}
                  >
                    <Text
                      style={[
                        styles.trackerActionText,
                        {
                          color: acc.connected
                            ? colors.success
                            : service.brandColor,
                        },
                      ]}
                    >
                      {acc.connected ? 'Connected' : 'Connect'}
                    </Text>
                  </View>
                </AnimatedPressable>
              </React.Fragment>
            );
          })}

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Auto-Sync Progress</Text>
              <Text style={styles.rowSubtitle}>
                Update linked trackers automatically when finishing a chapter
              </Text>
            </View>
            <Switch
              value={trackerAutoSync}
              onValueChange={(val) => {
                void Haptics.selectionAsync();
                void setTrackerAutoSync(val);
              }}
              trackColor={{ false: colors.border, true: accent }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* STORAGE & SOURCES SECTION */}
        <Text style={styles.sectionLabel}>STORAGE & SOURCES</Text>
        <View style={styles.card}>
          <AnimatedPressable
            onPress={() => router.push('/downloads')}
            pressScale={0.985}
            haptic="selection"
            style={styles.row}
          >
            <View
              style={[styles.iconBadge, { backgroundColor: accentMuted }]}
            >
              <Ionicons
                name="cloud-download-outline"
                size={18}
                color={accent}
              />
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>
                {isUnlocked ? 'Private Downloads' : 'Downloads'}
              </Text>
              <Text style={styles.rowSubtitle}>
                {downloadedChapterCount > 0
                  ? `${downloadedChapterCount} chapter${downloadedChapterCount === 1 ? '' : 's'} · ${formatDownloadBytes(downloadedTotalBytes)}`
                  : 'No offline chapters downloaded'}
              </Text>
            </View>
            {activeQueueCount > 0 ? (
              <View
                style={[
                  styles.queueBadgePill,
                  { backgroundColor: accentMuted },
                ]}
              >
                <View
                  style={[styles.queueBadgeDot, { backgroundColor: accent }]}
                />
                <Text style={[styles.queueBadgeText, { color: accent }]}>
                  {activeQueueCount}
                </Text>
              </View>
            ) : null}
            <Ionicons
              name="chevron-forward"
              size={17}
              color={colors.textMuted}
            />
          </AnimatedPressable>

          <View style={styles.divider} />

          <AnimatedPressable
            onPress={() => setCategoryModalVisible(true)}
            pressScale={0.985}
            haptic="selection"
            style={styles.row}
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
          </AnimatedPressable>

          <View style={styles.divider} />

          <AnimatedPressable
            onPress={handleClearImageCache}
            pressScale={0.985}
            haptic="selection"
            style={styles.row}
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
          </AnimatedPressable>

          <View style={styles.divider} />

          <AnimatedPressable
            onPress={handleClearCookies}
            pressScale={0.985}
            haptic="selection"
            style={styles.row}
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
          </AnimatedPressable>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerTitle}>Shiori for iOS</Text>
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

      <TrackerConnectFlow
        visible={trackerSetupVisible}
        trackerId={activeSetupTracker}
        onClose={() => setTrackerSetupVisible(false)}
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
  expoGoNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
  },
  expoGoNoticeIcon: {
    marginTop: 1,
  },
  expoGoNoticeText: {
    ...typography.caption1,
    color: colors.textSecondary,
    flex: 1,
    lineHeight: 17,
  },
  stackedRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm + 2,
  },
  stackedHeader: {
    gap: 2,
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
  trackerBadge: {
    width: 34,
    height: 34,
    borderRadius: radii.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackerBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  trackerActionPill: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  trackerConnectedPill: {
    backgroundColor: colors.successMuted,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  trackerActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  queueBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  queueBadgeDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
  },
  queueBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
