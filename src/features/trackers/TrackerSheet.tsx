import React, {
  type ComponentRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedPressable, AnimatedSheet } from '../../components/motion';
import { deleteTrack, getTracksForManga } from '../../db';
import { useTrackerStore } from '../../store/useTrackerStore';
import { colors, layout, radii, spacing, typography } from '../../theme/tokens';
import type {
  MangaTrackRecord,
  TrackerId,
  TrackerSearchResult,
  TrackerStatus,
} from '../../types/tracker';
import {
  linkMangaToTracker,
  pullRemoteTrackState,
  pushManualTrackUpdate,
  searchTracker,
} from './syncService';

export interface TrackerSheetProps {
  visible: boolean;
  sourceId: string;
  mangaId: string;
  mangaTitle: string;
  mangaIsPrivate: boolean;
  localHighestChapter: number;
  tracks: MangaTrackRecord[];
  onTracksChanged: (tracks: MangaTrackRecord[]) => void;
  onRequestConnectTracker: (trackerId: TrackerId) => void;
  onClose: () => void;
}

const TRACKER_META: Record<
  TrackerId,
  { name: string; short: string; brandColor: string }
> = {
  mal: { name: 'MyAnimeList', short: 'MAL', brandColor: '#2E51A2' },
  anilist: { name: 'AniList', short: 'AL', brandColor: '#02A9FF' },
};

const STATUS_OPTIONS: readonly { value: TrackerStatus; label: string }[] = [
  { value: 'reading', label: 'Reading' },
  { value: 'completed', label: 'Completed' },
  { value: 'on_hold', label: 'On Hold' },
  { value: 'dropped', label: 'Dropped' },
  { value: 'plan_to_read', label: 'Plan to Read' },
];

const SCORE_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

interface DraftTrackEdits {
  status: TrackerStatus;
  chapterText: string;
  score: number;
  isPrivateEntry: boolean;
}

function formatSyncedTime(ts: number | null): string {
  if (!ts) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Synced just now';
  if (diffSec < 3600) return `Synced ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `Synced ${Math.floor(diffSec / 3600)}h ago`;
  return `Synced ${Math.floor(diffSec / 86_400)}d ago`;
}

export function TrackerSheet({
  visible,
  sourceId,
  mangaId,
  mangaTitle,
  mangaIsPrivate,
  localHighestChapter,
  tracks,
  onTracksChanged,
  onRequestConnectTracker,
  onClose,
}: TrackerSheetProps) {
  const accounts = useTrackerStore((s) => s.accounts);

  const [searchingTracker, setSearchingTracker] = useState<TrackerId | null>(null);
  const [searchQuery, setSearchQuery] = useState(mangaTitle);
  const [searchResults, setSearchResults] = useState<TrackerSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busyTracker, setBusyTracker] = useState<TrackerId | null>(null);

  const [drafts, setDrafts] = useState<Record<string, DraftTrackEdits>>({});
  const searchInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (!visible) {
      setSearchingTracker(null);
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    setSearchQuery(mangaTitle);
    const nextDrafts: Record<string, DraftTrackEdits> = {};
    for (const track of tracks) {
      nextDrafts[track.trackerId] = {
        status: track.status,
        chapterText: String(Math.floor(track.lastChapterRead)),
        score: Math.round(track.score),
        isPrivateEntry: track.isPrivateEntry,
      };
    }
    setDrafts(nextDrafts);
  }, [visible, mangaTitle, tracks]);

  const reloadTracksFromDb = useCallback(async () => {
    const fresh = await getTracksForManga(sourceId, mangaId);
    onTracksChanged(fresh);
  }, [sourceId, mangaId, onTracksChanged]);

  const runSearch = useCallback(
    async (trackerId: TrackerId, q: string) => {
      const trimmed = q.trim();
      if (!trimmed) {
        setSearchResults([]);
        return;
      }
      setSearchLoading(true);
      setSearchError(null);
      try {
        const results = await searchTracker(trackerId, trimmed);
        setSearchResults(results);
      } catch (err) {
        setSearchError(
          err instanceof Error ? err.message : 'Tracker search failed.',
        );
      } finally {
        setSearchLoading(false);
      }
    },
    [],
  );

  const handleOpenSearch = useCallback(
    (trackerId: TrackerId) => {
      setSearchingTracker(trackerId);
      setSearchQuery(mangaTitle);
      setSearchResults([]);
      setSearchError(null);
      void runSearch(trackerId, mangaTitle);
    },
    [mangaTitle, runSearch],
  );

  const handleLinkResult = useCallback(
    async (result: TrackerSearchResult) => {
      setBusyTracker(result.trackerId);
      try {
        await linkMangaToTracker({
          sourceId,
          mangaId,
          mangaIsPrivate,
          result,
          localHighestChapter,
        });
        await reloadTracksFromDb();
        setSearchingTracker(null);
        setSearchResults([]);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        Alert.alert(
          'Link Failed',
          err instanceof Error ? err.message : 'Could not link tracker entry.',
        );
      } finally {
        setBusyTracker(null);
      }
    },
    [sourceId, mangaId, mangaIsPrivate, localHighestChapter, reloadTracksFromDb],
  );

  const updateDraft = useCallback(
    (trackerId: TrackerId, patch: Partial<DraftTrackEdits>) => {
      setDrafts((prev) => {
        const current = prev[trackerId] ?? {
          status: 'reading',
          chapterText: '0',
          score: 0,
          isPrivateEntry: mangaIsPrivate,
        };
        return {
          ...prev,
          [trackerId]: { ...current, ...patch },
        };
      });
    },
    [mangaIsPrivate],
  );

  const handleSyncTrack = useCallback(
    async (track: MangaTrackRecord) => {
      const draft = drafts[track.trackerId];
      if (!draft) return;

      const parsedChapter = Number.parseInt(draft.chapterText, 10);
      const chapterNum =
        Number.isFinite(parsedChapter) && parsedChapter >= 0 ? parsedChapter : 0;

      setBusyTracker(track.trackerId);
      try {
        await pushManualTrackUpdate(sourceId, mangaId, track.trackerId, {
          status: draft.status,
          lastChapterRead: chapterNum,
          score: draft.score,
          isPrivateEntry: draft.isPrivateEntry,
        });
        await reloadTracksFromDb();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        await reloadTracksFromDb();
        Alert.alert(
          'Sync Queued',
          err instanceof Error
            ? `${err.message} Saved locally and will retry automatically.`
            : 'Saved locally and will retry automatically.',
        );
      } finally {
        setBusyTracker(null);
      }
    },
    [drafts, sourceId, mangaId, reloadTracksFromDb],
  );

  const handleRefreshTrack = useCallback(
    async (trackerId: TrackerId) => {
      setBusyTracker(trackerId);
      try {
        await pullRemoteTrackState(sourceId, mangaId, trackerId);
        await reloadTracksFromDb();
        void Haptics.selectionAsync();
      } catch (err) {
        Alert.alert(
          'Refresh Failed',
          err instanceof Error ? err.message : 'Could not refresh from tracker.',
        );
      } finally {
        setBusyTracker(null);
      }
    },
    [sourceId, mangaId, reloadTracksFromDb],
  );

  const handleUnlinkTrack = useCallback(
    (track: MangaTrackRecord) => {
      const label = TRACKER_META[track.trackerId].name;
      Alert.alert(
        `Unlink ${label}?`,
        `Shiori will stop updating "${track.title}" on ${label}. Your remote list entry will not be deleted.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Unlink',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                setBusyTracker(track.trackerId);
                try {
                  await deleteTrack(sourceId, mangaId, track.trackerId);
                  await reloadTracksFromDb();
                  void Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Warning,
                  );
                } finally {
                  setBusyTracker(null);
                }
              })();
            },
          },
        ],
      );
    },
    [sourceId, mangaId, reloadTracksFromDb],
  );

  const renderSearchMode = (trackerId: TrackerId) => {
    const meta = TRACKER_META[trackerId];
    return (
      <View style={styles.searchContainer}>
        <View style={styles.searchHeader}>
          <AnimatedPressable
            onPress={() => setSearchingTracker(null)}
            pressScale={0.92}
            haptic="selection"
            style={styles.backPill}
          >
            <Ionicons
              name="chevron-back"
              size={16}
              color={colors.textPrimary}
            />
            <Text style={styles.backPillText}>Back</Text>
          </AnimatedPressable>
          <Text style={styles.searchTitle}>Link {meta.name}</Text>
        </View>

        <View style={styles.searchRow}>
          <TextInput
            ref={searchInputRef}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => void runSearch(trackerId, searchQuery)}
            placeholder={`Search ${meta.name}...`}
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            style={styles.searchInput}
          />
          <AnimatedPressable
            onPress={() => void runSearch(trackerId, searchQuery)}
            pressScale={0.94}
            haptic="selection"
            style={[styles.searchGoBtn, { backgroundColor: meta.brandColor }]}
          >
            <Ionicons name="search" size={18} color="#FFFFFF" />
          </AnimatedPressable>
        </View>

        {searchLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={meta.brandColor} />
            <Text style={styles.mutedText}>Searching {meta.name}...</Text>
          </View>
        ) : searchError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{searchError}</Text>
          </View>
        ) : searchResults.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={styles.mutedText}>
              No results found. Try editing the title above.
            </Text>
          </View>
        ) : (
          <View style={styles.resultsList}>
            {searchResults.map((item) => {
              const isBusy = busyTracker === trackerId;
              return (
                <AnimatedPressable
                  key={`${item.trackerId}:${item.remoteId}`}
                  onPress={() => void handleLinkResult(item)}
                  disabled={isBusy}
                  pressScale={0.98}
                  haptic="light"
                  style={styles.resultRow}
                >
                  {item.coverUrl ? (
                    <Image
                      source={{ uri: item.coverUrl }}
                      style={styles.resultCover}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  ) : (
                    <View style={[styles.resultCover, styles.coverFallback]}>
                      <Ionicons
                        name="book-outline"
                        size={18}
                        color={colors.textTertiary}
                      />
                    </View>
                  )}

                  <View style={styles.resultBody}>
                    <Text style={styles.resultTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <View style={styles.resultMetaRow}>
                      {item.mediaType ? (
                        <Text style={styles.resultMetaTag}>
                          {item.mediaType}
                        </Text>
                      ) : null}
                      <Text style={styles.resultMetaText}>
                        {item.totalChapters
                          ? `${item.totalChapters} ch`
                          : 'Unknown ch'}
                      </Text>
                      {item.publishingStatus ? (
                        <Text style={styles.resultMetaText} numberOfLines={1}>
                          · {item.publishingStatus}
                        </Text>
                      ) : null}
                    </View>
                    {item.existingEntry ? (
                      <Text
                        style={[
                          styles.existingEntryNote,
                          { color: meta.brandColor },
                        ]}
                      >
                        On your list: Ch. {item.existingEntry.lastChapterRead}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    style={[
                      styles.linkActionPill,
                      { borderColor: meta.brandColor },
                    ]}
                  >
                    <Text
                      style={[
                        styles.linkActionText,
                        { color: meta.brandColor },
                      ]}
                    >
                      Link
                    </Text>
                  </View>
                </AnimatedPressable>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  const renderServiceCard = (trackerId: TrackerId) => {
    const meta = TRACKER_META[trackerId];
    const account = accounts[trackerId];
    const track = tracks.find((t) => t.trackerId === trackerId) ?? null;
    const isBusy = busyTracker === trackerId;
    const draft = track
      ? (drafts[trackerId] ?? {
          status: track.status,
          chapterText: String(Math.floor(track.lastChapterRead)),
          score: Math.round(track.score),
          isPrivateEntry: track.isPrivateEntry,
        })
      : null;

    const localFloor = Math.max(0, Math.floor(localHighestChapter));
    const currentDraftChapter = Number.parseInt(
      draft?.chapterText ?? '0',
      10,
    );
    const showMatchLocal =
      Boolean(track) &&
      localFloor > 0 &&
      localFloor !== (Number.isFinite(currentDraftChapter) ? currentDraftChapter : 0);

    return (
      <View key={trackerId} style={styles.serviceCard}>
        {/* Service Header */}
        <View style={styles.serviceHeader}>
          <View style={styles.serviceIdentity}>
            <View
              style={[
                styles.serviceBadge,
                { backgroundColor: meta.brandColor },
              ]}
            >
              <Text style={styles.serviceBadgeText}>{meta.short}</Text>
            </View>
            <View style={styles.serviceTitleCol}>
              <Text style={styles.serviceName}>{meta.name}</Text>
              <Text style={styles.serviceSub}>
                {account.connected
                  ? account.username
                    ? `@${account.username}`
                    : 'Connected'
                  : 'Not connected'}
              </Text>
            </View>
          </View>

          {!account.connected ? (
            <AnimatedPressable
              onPress={() => onRequestConnectTracker(trackerId)}
              pressScale={0.95}
              haptic="light"
              style={[styles.connectBtn, { borderColor: meta.brandColor }]}
            >
              <Text style={[styles.connectBtnText, { color: meta.brandColor }]}>
                Connect
              </Text>
            </AnimatedPressable>
          ) : !track ? (
            <AnimatedPressable
              onPress={() => handleOpenSearch(trackerId)}
              pressScale={0.95}
              haptic="light"
              style={[styles.connectBtn, { backgroundColor: meta.brandColor }]}
            >
              <Ionicons name="search" size={14} color="#FFFFFF" />
              <Text style={styles.searchLinkBtnText}>Search & Link</Text>
            </AnimatedPressable>
          ) : (
            <View style={styles.linkedToolsRow}>
              <AnimatedPressable
                onPress={() => void handleRefreshTrack(trackerId)}
                disabled={isBusy}
                pressScale={0.9}
                haptic="selection"
                style={styles.iconToolBtn}
                accessibilityLabel="Refresh from tracker"
              >
                <Ionicons
                  name="refresh"
                  size={16}
                  color={colors.textSecondary}
                />
              </AnimatedPressable>
              <AnimatedPressable
                onPress={() => handleUnlinkTrack(track)}
                disabled={isBusy}
                pressScale={0.9}
                haptic="selection"
                style={styles.iconToolBtn}
                accessibilityLabel="Unlink tracker"
              >
                <Ionicons name="unlink-outline" size={16} color={colors.danger} />
              </AnimatedPressable>
            </View>
          )}
        </View>

        {/* Linked Editor */}
        {account.connected && track && draft ? (
          <View style={styles.editorBody}>
            <View style={styles.linkedTitleRow}>
              <Text style={styles.linkedTitle} numberOfLines={1}>
                {track.title}
              </Text>
              {track.remoteUrl ? (
                <AnimatedPressable
                  onPress={() => void Linking.openURL(track.remoteUrl)}
                  pressScale={0.92}
                  haptic="selection"
                  hitSlop={layout.hitSlop}
                >
                  <Ionicons
                    name="open-outline"
                    size={15}
                    color={colors.textTertiary}
                  />
                </AnimatedPressable>
              ) : null}
            </View>

            <View style={styles.syncStatusRow}>
              <View
                style={[
                  styles.syncDot,
                  {
                    backgroundColor: track.pendingSync
                      ? colors.warning
                      : colors.success,
                  },
                ]}
              />
              <Text style={styles.syncStatusText}>
                {track.pendingSync
                  ? 'Pending sync (will retry automatically)'
                  : formatSyncedTime(track.lastSyncedAt)}
              </Text>
            </View>

            {/* Status Pills */}
            <Text style={styles.fieldLabel}>Status</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              {STATUS_OPTIONS.map((opt) => {
                const active = draft.status === opt.value;
                return (
                  <AnimatedPressable
                    key={opt.value}
                    onPress={() => updateDraft(trackerId, { status: opt.value })}
                    pressScale={0.95}
                    haptic="selection"
                    style={[
                      styles.chip,
                      active && {
                        backgroundColor: meta.brandColor,
                        borderColor: meta.brandColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        active && styles.chipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </AnimatedPressable>
                );
              })}
            </ScrollView>

            {/* Chapters Read Stepper */}
            <View style={styles.chapterHeaderRow}>
              <Text style={styles.fieldLabel}>Chapters Read</Text>
              {showMatchLocal ? (
                <AnimatedPressable
                  onPress={() =>
                    updateDraft(trackerId, { chapterText: String(localFloor) })
                  }
                  pressScale={0.95}
                  haptic="selection"
                  style={styles.matchLocalBtn}
                >
                  <Text style={styles.matchLocalText}>
                    Match Local (Ch. {localFloor})
                  </Text>
                </AnimatedPressable>
              ) : null}
            </View>

            <View style={styles.stepperRow}>
              <AnimatedPressable
                onPress={() => {
                  const cur = Number.parseInt(draft.chapterText, 10) || 0;
                  updateDraft(trackerId, {
                    chapterText: String(Math.max(0, cur - 1)),
                  });
                }}
                pressScale={0.92}
                haptic="selection"
                style={styles.stepperBtn}
              >
                <Ionicons name="remove" size={18} color={colors.textPrimary} />
              </AnimatedPressable>

              <View style={styles.chapterInputWrap}>
                <TextInput
                  value={draft.chapterText}
                  onChangeText={(txt) =>
                    updateDraft(trackerId, {
                      chapterText: txt.replace(/[^0-9]/g, ''),
                    })
                  }
                  keyboardType="number-pad"
                  style={styles.chapterInput}
                />
                <Text style={styles.chapterTotalText}>
                  / {track.totalChapters > 0 ? track.totalChapters : '?'}
                </Text>
              </View>

              <AnimatedPressable
                onPress={() => {
                  const cur = Number.parseInt(draft.chapterText, 10) || 0;
                  const next = cur + 1;
                  const nextStatus =
                    track.totalChapters > 0 && next >= track.totalChapters
                      ? 'completed'
                      : draft.status === 'plan_to_read'
                        ? 'reading'
                        : draft.status;
                  updateDraft(trackerId, {
                    chapterText: String(next),
                    status: nextStatus,
                  });
                }}
                pressScale={0.92}
                haptic="selection"
                style={styles.stepperBtn}
              >
                <Ionicons name="add" size={18} color={colors.textPrimary} />
              </AnimatedPressable>
            </View>

            {/* Score Selector */}
            <Text style={styles.fieldLabel}>Score</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              {SCORE_OPTIONS.map((scoreVal) => {
                const active = draft.score === scoreVal;
                return (
                  <AnimatedPressable
                    key={scoreVal}
                    onPress={() => updateDraft(trackerId, { score: scoreVal })}
                    pressScale={0.94}
                    haptic="selection"
                    style={[
                      styles.scorePill,
                      active && {
                        backgroundColor: meta.brandColor,
                        borderColor: meta.brandColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.scorePillText,
                        active && styles.chipTextActive,
                      ]}
                    >
                      {scoreVal === 0 ? '—' : scoreVal}
                    </Text>
                  </AnimatedPressable>
                );
              })}
            </ScrollView>

            {/* Private Vault Protection Controls */}
            {trackerId === 'anilist' && (mangaIsPrivate || draft.isPrivateEntry) ? (
              <View style={styles.privateToggleRow}>
                <View style={styles.privateToggleTextCol}>
                  <Text style={styles.privateToggleTitle}>
                    Private on AniList
                  </Text>
                  <Text style={styles.privateToggleSub}>
                    Hides this series from your public AniList profile & activity feed
                  </Text>
                </View>
                <Switch
                  value={draft.isPrivateEntry}
                  onValueChange={(val) =>
                    updateDraft(trackerId, { isPrivateEntry: val })
                  }
                  trackColor={{ false: colors.border, true: colors.vault }}
                  thumbColor="#FFFFFF"
                />
              </View>
            ) : null}

            {trackerId === 'mal' && mangaIsPrivate ? (
              <View style={styles.malWarningBox}>
                <Ionicons
                  name="warning-outline"
                  size={15}
                  color={colors.warning}
                />
                <Text style={styles.malWarningText}>
                  MyAnimeList entries appear on your MAL list (MAL does not support per-entry private mode).
                </Text>
              </View>
            ) : null}

            {/* Sync Now */}
            <AnimatedPressable
              onPress={() => void handleSyncTrack(track)}
              disabled={isBusy}
              pressScale={0.97}
              haptic="light"
              style={[styles.syncNowBtn, { backgroundColor: meta.brandColor }]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons
                    name="cloud-upload-outline"
                    size={16}
                    color="#FFFFFF"
                  />
                  <Text style={styles.syncNowBtnText}>Sync Now</Text>
                </>
              )}
            </AnimatedPressable>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <AnimatedSheet
      visible={visible}
      onClose={onClose}
      accentBorderColor={mangaIsPrivate ? colors.vaultBorder : colors.border}
      maxHeight="88%"
    >
      <View style={styles.sheetHeader}>
        <View style={styles.sheetTitleCol}>
          <Text style={styles.sheetTitle}>Track Progress</Text>
          <Text style={styles.sheetSubtitle} numberOfLines={1}>
            {mangaTitle}
          </Text>
        </View>
        <AnimatedPressable
          onPress={onClose}
          hitSlop={layout.hitSlop}
          pressScale={0.9}
          haptic="selection"
          style={styles.closeBtn}
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </AnimatedPressable>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollBody}
      >
        {searchingTracker ? (
          renderSearchMode(searchingTracker)
        ) : (
          <>
            {mangaIsPrivate ? (
              <View style={styles.vaultBanner}>
                <Ionicons name="lock-closed" size={14} color={colors.vault} />
                <Text style={styles.vaultBannerText}>
                  Private Vault series — only trackers you explicitly link here will ever sync.
                </Text>
              </View>
            ) : null}
            {renderServiceCard('anilist')}
            {renderServiceCard('mal')}
          </>
        )}
      </ScrollView>
    </AnimatedSheet>
  );
}

const styles = StyleSheet.create({
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  sheetTitleCol: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  sheetTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  sheetSubtitle: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  vaultBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  vaultBannerText: {
    ...typography.caption1,
    color: colors.textSecondary,
    flex: 1,
  },
  serviceCard: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  serviceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  serviceIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  serviceBadge: {
    width: 34,
    height: 34,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  serviceTitleCol: {
    flex: 1,
  },
  serviceName: {
    ...typography.subhead,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  serviceSub: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  connectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  connectBtnText: {
    ...typography.footnote,
    fontWeight: '600',
  },
  searchLinkBtnText: {
    ...typography.footnote,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  linkedToolsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconToolBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorBody: {
    gap: spacing.sm,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.borderSubtle,
    paddingTop: spacing.sm,
  },
  linkedTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  linkedTitle: {
    ...typography.subhead,
    fontWeight: '600',
    color: colors.textPrimary,
    flex: 1,
  },
  syncStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
  },
  syncStatusText: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  fieldLabel: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
    marginTop: spacing.xxs,
  },
  chipsRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  chipText: {
    ...typography.caption1,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  chapterHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  matchLocalBtn: {
    backgroundColor: colors.accentMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  matchLocalText: {
    ...typography.caption2,
    color: colors.accent,
    fontWeight: '600',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepperBtn: {
    width: 40,
    height: 38,
    borderRadius: radii.sm,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chapterInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.input,
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    height: 38,
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
  },
  chapterInput: {
    ...typography.headline,
    color: colors.textPrimary,
    minWidth: 36,
    textAlign: 'center',
    paddingVertical: 0,
  },
  chapterTotalText: {
    ...typography.subhead,
    color: colors.textTertiary,
  },
  scorePill: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.input,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scorePillText: {
    ...typography.caption1,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  privateToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.vaultMuted,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  privateToggleTextCol: {
    flex: 1,
  },
  privateToggleTitle: {
    ...typography.footnote,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  privateToggleSub: {
    ...typography.caption2,
    color: colors.textSecondary,
  },
  malWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.warningMuted,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  malWarningText: {
    ...typography.caption2,
    color: colors.warning,
    flex: 1,
  },
  syncNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radii.sm,
    paddingVertical: spacing.sm + 2,
    marginTop: spacing.xs,
  },
  syncNowBtnText: {
    ...typography.subhead,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  searchContainer: {
    gap: spacing.md,
  },
  searchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: colors.card,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  backPillText: {
    ...typography.footnote,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  searchTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.input,
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.textPrimary,
    ...typography.subhead,
  },
  searchGoBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  mutedText: {
    ...typography.footnote,
    color: colors.textTertiary,
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: colors.dangerMuted,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  errorText: {
    ...typography.footnote,
    color: colors.danger,
  },
  resultsList: {
    gap: spacing.sm,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.sm,
  },
  resultCover: {
    width: 48,
    height: 68,
    borderRadius: radii.xs,
    backgroundColor: colors.input,
  },
  coverFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultBody: {
    flex: 1,
    gap: 3,
  },
  resultTitle: {
    ...typography.subhead,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  resultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  resultMetaTag: {
    ...typography.caption2,
    fontWeight: '700',
    color: colors.textPrimary,
    backgroundColor: colors.input,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.xs,
  },
  resultMetaText: {
    ...typography.caption1,
    color: colors.textTertiary,
  },
  existingEntryNote: {
    ...typography.caption2,
    fontWeight: '600',
  },
  linkActionPill: {
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  linkActionText: {
    ...typography.footnote,
    fontWeight: '700',
  },
});
