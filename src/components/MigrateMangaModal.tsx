import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';

import { migrateMangaInDb, type MigrateMangaResult } from '../db';
import {
  getSourceById,
  globalSearch,
  type GlobalSearchSourceResult,
} from '../sources';
import { useHistoryStore, useLibraryStore, useVaultStore } from '../store';
import { colors, layout, radii, spacing } from '../theme/tokens';
import type { Chapter, MangaDetails, SourceManga } from '../types/manga';
import { AnimatedPressable } from './motion';

export interface MigrateMangaModalProps {
  visible: boolean;
  sourceId: string;
  mangaId: string;
  mangaKey: string;
  title: string;
  coverUrl?: string;
  inLibrary: boolean;
  isPrivate?: boolean;
  onClose: () => void;
  onMigrated?: (result: MigrateMangaResult) => void;
}

type Step = 'search' | 'confirm';

interface PreparedTarget {
  item: SourceManga;
  sourceName: string;
  details: MangaDetails;
  chapters: Chapter[];
  headers: Record<string, string>;
}

export function MigrateMangaModal({
  visible,
  sourceId,
  mangaId,
  mangaKey,
  title,
  coverUrl,
  inLibrary,
  isPrivate = false,
  onClose,
  onMigrated,
}: MigrateMangaModalProps) {
  const accentColor = isPrivate ? colors.vault : colors.accent;
  const currentSource = useMemo(() => getSourceById(sourceId), [sourceId]);
  const currentHeaders = useMemo(
    () => (currentSource ? currentSource.getImageHeaders() : {}),
    [currentSource],
  );

  const [step, setStep] = useState<Step>('search');
  const [query, setQuery] = useState(title);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<GlobalSearchSourceResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [preparingTarget, setPreparingTarget] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [preparedTarget, setPreparedTarget] = useState<PreparedTarget | null>(
    null,
  );

  const [migrateChapters, setMigrateChapters] = useState(true);
  const [migrateCategories, setMigrateCategories] = useState(true);
  const [migrateHistory, setMigrateHistory] = useState(true);
  const [migrateNotesAndTrackers, setMigrateNotesAndTrackers] = useState(true);
  const [removeOldFromLibrary, setRemoveOldFromLibrary] = useState(true);
  const [migrating, setMigrating] = useState(false);

  const searchSeqRef = useRef(0);

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setResults([]);
        setSearching(false);
        return;
      }

      const seq = ++searchSeqRef.current;
      setSearching(true);
      setSearchError(null);

      try {
        const allResults = await globalSearch(trimmed, 1);
        if (seq !== searchSeqRef.current) return;
        // Exclude current source so the user migrates to a different scan
        const filtered = allResults.filter((r) => r.sourceId !== sourceId);
        setResults(filtered);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setSearchError(
          err instanceof Error
            ? err.message
            : 'Failed to search other sources.',
        );
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [sourceId],
  );

  useEffect(() => {
    if (visible) {
      setStep('search');
      setQuery(title);
      setPreparedTarget(null);
      setPrepareError(null);
      setPreparingTarget(false);
      setMigrating(false);
      setMigrateChapters(true);
      setMigrateCategories(true);
      setMigrateHistory(true);
      setMigrateNotesAndTrackers(true);
      setRemoveOldFromLibrary(true);
      void runSearch(title);
    } else {
      searchSeqRef.current += 1;
    }
  }, [visible, title, runSearch]);

  const handleSelectTarget = useCallback(
    async (item: SourceManga, sourceName: string) => {
      const targetSource = getSourceById(item.sourceId);
      if (!targetSource) {
        Alert.alert('Source Unavailable', 'Could not find the selected source.');
        return;
      }

      setStep('confirm');
      setPreparingTarget(true);
      setPrepareError(null);
      setPreparedTarget(null);

      try {
        const [details, chapters] = await Promise.all([
          targetSource.getMangaDetails(item.id),
          targetSource.getChapters(item.id),
        ]);

        setPreparedTarget({
          item,
          sourceName,
          details,
          chapters,
          headers: targetSource.getImageHeaders(),
        });
      } catch (err) {
        setPrepareError(
          err instanceof Error
            ? err.message
            : `Failed to fetch chapters from ${sourceName}.`,
        );
      } finally {
        setPreparingTarget(false);
      }
    },
    [],
  );

  const handleExecuteMigration = useCallback(async () => {
    if (!preparedTarget || migrating || !mangaKey) return;
    setMigrating(true);
    try {
      const result = await migrateMangaInDb({
        oldMangaId: mangaKey,
        targetDetails: preparedTarget.details,
        targetChapters: preparedTarget.chapters,
        migrateChapters,
        migrateCategories,
        migrateHistory,
        migrateNotes: migrateNotesAndTrackers,
        migrateTrackers: migrateNotesAndTrackers,
        removeOldFromLibrary,
      });

      const vaultOpen = useVaultStore.getState().isUnlocked;
      const libraryStore = useLibraryStore.getState();
      const historyStore = useHistoryStore.getState();

      await Promise.all([
        libraryStore.loadLibrary(false),
        vaultOpen ? libraryStore.loadLibrary(true) : Promise.resolve(),
        historyStore.loadHistory(false),
        vaultOpen ? historyStore.loadHistory(true) : Promise.resolve(),
      ]);

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onMigrated?.(result);
      onClose();

      const parts: string[] = [];
      if (result.migratedReadChapters > 0) {
        parts.push(
          `${result.migratedReadChapters} read ${
            result.migratedReadChapters === 1 ? 'chapter' : 'chapters'
          }`,
        );
      }
      if (result.migratedBookmarks > 0) {
        parts.push(
          `${result.migratedBookmarks} ${
            result.migratedBookmarks === 1 ? 'bookmark' : 'bookmarks'
          }`,
        );
      }
      if (result.migratedCategories > 0) {
        parts.push(
          `${result.migratedCategories} ${
            result.migratedCategories === 1 ? 'category' : 'categories'
          }`,
        );
      }
      if (result.migratedHistoryEntries > 0) {
        parts.push('reading history');
      }
      if (result.migratedTrackers > 0) {
        parts.push(
          `${result.migratedTrackers} ${
            result.migratedTrackers === 1 ? 'tracker' : 'trackers'
          }`,
        );
      }

      const summary =
        parts.length > 0
          ? `Migrated ${parts.join(', ')} to ${preparedTarget.sourceName}.`
          : `Migrated "${preparedTarget.details.title}" to ${preparedTarget.sourceName}.`;

      const targetDetails = preparedTarget.details;
      router.replace({
        pathname: '/manga/[sourceId]/[mangaId]',
        params: {
          sourceId: targetDetails.sourceId,
          mangaId: encodeURIComponent(targetDetails.id),
          title: targetDetails.title,
          coverUrl: targetDetails.coverUrl,
          url: targetDetails.url,
        },
      });

      setTimeout(() => {
        Alert.alert('Migration Complete', summary);
      }, 260);
    } catch (err) {
      Alert.alert(
        'Migration Failed',
        err instanceof Error ? err.message : 'Unable to migrate this title.',
      );
    } finally {
      setMigrating(false);
    }
  }, [
    preparedTarget,
    migrating,
    mangaKey,
    migrateChapters,
    migrateCategories,
    migrateHistory,
    migrateNotesAndTrackers,
    removeOldFromLibrary,
    onMigrated,
    onClose,
  ]);

  const totalMatches = useMemo(
    () => results.reduce((sum, group) => sum + group.items.length, 0),
    [results],
  );

  const safeEdges: ('top' | 'bottom')[] =
    Platform.OS === 'ios' ? ['top', 'bottom'] : ['top', 'bottom'];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={safeEdges}>
        {/* Header */}
        <View style={styles.header}>
          {step === 'confirm' ? (
            <AnimatedPressable
              onPress={() => {
                setStep('search');
                setPrepareError(null);
              }}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Back to search results"
            >
              <Ionicons
                name="chevron-back"
                size={21}
                color={colors.textPrimary}
              />
            </AnimatedPressable>
          ) : (
            <AnimatedPressable
              onPress={onClose}
              hitSlop={layout.hitSlop}
              pressScale={0.9}
              haptic="selection"
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Close migration"
            >
              <Ionicons name="close" size={21} color={colors.textPrimary} />
            </AnimatedPressable>
          )}

          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>
              {step === 'search' ? 'Migrate Manga' : 'Confirm Migration'}
            </Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {currentSource ? `From ${currentSource.name}` : title}
            </Text>
          </View>

          <View style={styles.headerSpacer} />
        </View>

        {step === 'search' ? (
          <View style={styles.body}>
            {/* Editable Search Bar */}
            <View style={styles.searchBarWrap}>
              <View style={styles.searchInputBox}>
                <Ionicons
                  name="search"
                  size={17}
                  color={colors.textTertiary}
                />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  onSubmitEditing={() => void runSearch(query)}
                  returnKeyType="search"
                  placeholder="Search alternate title across sources..."
                  placeholderTextColor={colors.textMuted}
                  style={styles.searchInput}
                  keyboardAppearance="dark"
                  selectionColor={accentColor}
                />
                {query.length > 0 ? (
                  <AnimatedPressable
                    onPress={() => setQuery('')}
                    hitSlop={layout.hitSlop}
                    pressScale={0.9}
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                  >
                    <Ionicons
                      name="close-circle"
                      size={17}
                      color={colors.textTertiary}
                    />
                  </AnimatedPressable>
                ) : null}
              </View>

              <AnimatedPressable
                onPress={() => void runSearch(query)}
                disabled={searching || !query.trim()}
                pressScale={0.94}
                haptic="selection"
                style={[
                  styles.searchBtn,
                  { backgroundColor: accentColor },
                  (searching || !query.trim()) && styles.btnDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Search sources"
              >
                <Text style={styles.searchBtnText}>Search</Text>
              </AnimatedPressable>
            </View>

            {/* Results List */}
            {searching ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="small" color={accentColor} />
                <Text style={styles.centerStateText}>
                  Searching other sources for &ldquo;{query.trim()}&rdquo;...
                </Text>
              </View>
            ) : searchError ? (
              <View style={styles.centerState}>
                <Ionicons
                  name="alert-circle-outline"
                  size={28}
                  color={colors.warning}
                />
                <Text style={styles.centerStateText}>{searchError}</Text>
                <AnimatedPressable
                  onPress={() => void runSearch(query)}
                  pressScale={0.95}
                  haptic="selection"
                  style={styles.retryPill}
                >
                  <Text style={[styles.retryPillText, { color: accentColor }]}>
                    Try Again
                  </Text>
                </AnimatedPressable>
              </View>
            ) : (
              <ScrollView
                contentContainerStyle={styles.resultsContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {results.length > 0 && totalMatches === 0 ? (
                  <View style={styles.emptyMatchesBanner}>
                    <Ionicons
                      name="search-outline"
                      size={18}
                      color={colors.textTertiary}
                    />
                    <Text style={styles.emptyMatchesText}>
                      No matches found. Try shortening or editing the title
                      above.
                    </Text>
                  </View>
                ) : null}

                {results.map((group) => {
                  const groupSource = getSourceById(group.sourceId);
                  const groupHeaders = groupSource
                    ? groupSource.getImageHeaders()
                    : {};
                  return (
                    <View key={group.sourceId} style={styles.sourceSection}>
                      <View style={styles.sourceSectionHeader}>
                        <Text style={styles.sourceSectionName}>
                          {group.sourceName}
                        </Text>
                        <View style={styles.sourceCountBadge}>
                          <Text style={styles.sourceCountText}>
                            {group.items.length}
                          </Text>
                        </View>
                      </View>

                      {group.error ? (
                        <View style={styles.sourceErrorCard}>
                          <Ionicons
                            name={
                              group.requiresCloudflare
                                ? 'shield-outline'
                                : 'warning-outline'
                            }
                            size={15}
                            color={colors.textTertiary}
                          />
                          <Text style={styles.sourceErrorText} numberOfLines={2}>
                            {group.requiresCloudflare
                              ? 'Cloudflare verification required for this source.'
                              : group.error}
                          </Text>
                        </View>
                      ) : group.items.length === 0 ? (
                        <Text style={styles.noSourceHitsText}>
                          No results on {group.sourceName}
                        </Text>
                      ) : (
                        <View style={styles.sourceCardsList}>
                          {group.items.slice(0, 8).map((item) => (
                            <AnimatedPressable
                              key={`${group.sourceId}::${item.id}`}
                              onPress={() =>
                                void handleSelectTarget(item, group.sourceName)
                              }
                              pressScale={0.98}
                              haptic="selection"
                              style={styles.resultRow}
                              accessibilityRole="button"
                              accessibilityLabel={`Migrate to ${item.title} on ${group.sourceName}`}
                            >
                              {item.coverUrl ? (
                                <Image
                                  source={{
                                    uri: item.coverUrl,
                                    headers: groupHeaders,
                                  }}
                                  style={styles.resultCover}
                                  contentFit="cover"
                                  cachePolicy="memory-disk"
                                />
                              ) : (
                                <View style={styles.resultCoverFallback}>
                                  <Ionicons
                                    name="book-outline"
                                    size={18}
                                    color={colors.textMuted}
                                  />
                                </View>
                              )}
                              <View style={styles.resultMeta}>
                                <Text
                                  style={styles.resultTitle}
                                  numberOfLines={2}
                                >
                                  {item.title}
                                </Text>
                                <View style={styles.resultBadgeRow}>
                                  <View style={styles.resultSourcePill}>
                                    <Text style={styles.resultSourcePillText}>
                                      {group.sourceName}
                                    </Text>
                                  </View>
                                  {item.author ? (
                                    <Text
                                      style={styles.resultAuthor}
                                      numberOfLines={1}
                                    >
                                      {item.author}
                                    </Text>
                                  ) : null}
                                </View>
                              </View>
                              <Ionicons
                                name="chevron-forward"
                                size={17}
                                color={colors.textTertiary}
                              />
                            </AnimatedPressable>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : (
          /* Step 2: Preview & Confirm Migration */
          <View style={styles.body}>
            {preparingTarget ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="small" color={accentColor} />
                <Text style={styles.centerStateText}>
                  Fetching details & chapters from destination source...
                </Text>
              </View>
            ) : prepareError || !preparedTarget ? (
              <View style={styles.centerState}>
                <Ionicons
                  name="alert-circle-outline"
                  size={30}
                  color={colors.warning}
                />
                <Text style={styles.centerStateText}>
                  {prepareError || 'Unable to load destination manga.'}
                </Text>
                <AnimatedPressable
                  onPress={() => setStep('search')}
                  pressScale={0.95}
                  haptic="selection"
                  style={styles.retryPill}
                >
                  <Text style={[styles.retryPillText, { color: accentColor }]}>
                    Choose Another Result
                  </Text>
                </AnimatedPressable>
              </View>
            ) : (
              <>
                <ScrollView
                  contentContainerStyle={styles.confirmContent}
                  showsVerticalScrollIndicator={false}
                >
                  {/* From -> To Preview Card */}
                  <View style={styles.compareCard}>
                    <View style={styles.compareRow}>
                      {coverUrl ? (
                        <Image
                          source={{ uri: coverUrl, headers: currentHeaders }}
                          style={styles.compareCover}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                        />
                      ) : (
                        <View style={styles.compareCoverFallback}>
                          <Ionicons
                            name="book-outline"
                            size={18}
                            color={colors.textMuted}
                          />
                        </View>
                      )}
                      <View style={styles.compareMeta}>
                        <Text style={styles.compareDirectionLabel}>FROM</Text>
                        <Text style={styles.compareTitle} numberOfLines={2}>
                          {title}
                        </Text>
                        <Text style={styles.compareSource}>
                          {currentSource?.name ?? sourceId}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.compareArrowDivider}>
                      <View style={styles.compareDividerLine} />
                      <View
                        style={[
                          styles.compareArrowBadge,
                          { backgroundColor: accentColor },
                        ]}
                      >
                        <Ionicons
                          name="arrow-down"
                          size={14}
                          color={colors.textPrimary}
                        />
                      </View>
                      <View style={styles.compareDividerLine} />
                    </View>

                    <View style={styles.compareRow}>
                      {preparedTarget.details.coverUrl ? (
                        <Image
                          source={{
                            uri: preparedTarget.details.coverUrl,
                            headers: preparedTarget.headers,
                          }}
                          style={styles.compareCover}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                        />
                      ) : (
                        <View style={styles.compareCoverFallback}>
                          <Ionicons
                            name="book-outline"
                            size={18}
                            color={colors.textMuted}
                          />
                        </View>
                      )}
                      <View style={styles.compareMeta}>
                        <Text
                          style={[
                            styles.compareDirectionLabel,
                            { color: accentColor },
                          ]}
                        >
                          TO
                        </Text>
                        <Text style={styles.compareTitle} numberOfLines={2}>
                          {preparedTarget.details.title}
                        </Text>
                        <Text style={styles.compareSource}>
                          {preparedTarget.sourceName} ·{' '}
                          {preparedTarget.chapters.length}{' '}
                          {preparedTarget.chapters.length === 1
                            ? 'chapter'
                            : 'chapters'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* Migration Options */}
                  <Text style={styles.optionsHeading}>DATA TO TRANSFER</Text>
                  <View style={styles.optionsCard}>
                    <View style={styles.optionRow}>
                      <View style={styles.optionTextCol}>
                        <Text style={styles.optionTitle}>
                          Chapter read & bookmark progress
                        </Text>
                        <Text style={styles.optionDesc}>
                          Match read chapters, page progress, and bookmarks by
                          chapter number
                        </Text>
                      </View>
                      <Switch
                        value={migrateChapters}
                        onValueChange={setMigrateChapters}
                        trackColor={{
                          false: colors.border,
                          true: accentColor,
                        }}
                        thumbColor={colors.textPrimary}
                      />
                    </View>

                    <View style={styles.optionDivider} />

                    <View style={styles.optionRow}>
                      <View style={styles.optionTextCol}>
                        <Text style={styles.optionTitle}>Categories</Text>
                        <Text style={styles.optionDesc}>
                          Keep all assigned library tags & categories
                        </Text>
                      </View>
                      <Switch
                        value={migrateCategories}
                        onValueChange={setMigrateCategories}
                        trackColor={{
                          false: colors.border,
                          true: accentColor,
                        }}
                        thumbColor={colors.textPrimary}
                      />
                    </View>

                    <View style={styles.optionDivider} />

                    <View style={styles.optionRow}>
                      <View style={styles.optionTextCol}>
                        <Text style={styles.optionTitle}>Reading history</Text>
                        <Text style={styles.optionDesc}>
                          Re-link recent history entries to the new source
                        </Text>
                      </View>
                      <Switch
                        value={migrateHistory}
                        onValueChange={setMigrateHistory}
                        trackColor={{
                          false: colors.border,
                          true: accentColor,
                        }}
                        thumbColor={colors.textPrimary}
                      />
                    </View>

                    <View style={styles.optionDivider} />

                    <View style={styles.optionRow}>
                      <View style={styles.optionTextCol}>
                        <Text style={styles.optionTitle}>Notes & trackers</Text>
                        <Text style={styles.optionDesc}>
                          Carry over personal notes and AniList / MAL links
                        </Text>
                      </View>
                      <Switch
                        value={migrateNotesAndTrackers}
                        onValueChange={setMigrateNotesAndTrackers}
                        trackColor={{
                          false: colors.border,
                          true: accentColor,
                        }}
                        thumbColor={colors.textPrimary}
                      />
                    </View>

                    {inLibrary ? (
                      <>
                        <View style={styles.optionDivider} />
                        <View style={styles.optionRow}>
                          <View style={styles.optionTextCol}>
                            <Text style={styles.optionTitle}>
                              Remove old entry from library
                            </Text>
                            <Text style={styles.optionDesc}>
                              Avoid duplicate copies by removing the old scan
                            </Text>
                          </View>
                          <Switch
                            value={removeOldFromLibrary}
                            onValueChange={setRemoveOldFromLibrary}
                            trackColor={{
                              false: colors.border,
                              true: accentColor,
                            }}
                            thumbColor={colors.textPrimary}
                          />
                        </View>
                      </>
                    ) : null}
                  </View>
                </ScrollView>

                {/* Confirm Footer */}
                <View style={styles.confirmFooter}>
                  <AnimatedPressable
                    onPress={() => void handleExecuteMigration()}
                    disabled={migrating}
                    pressScale={0.975}
                    haptic="light"
                    style={[
                      styles.migrateBtn,
                      { backgroundColor: accentColor },
                      migrating && styles.btnDisabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Confirm and migrate manga"
                  >
                    {migrating ? (
                      <ActivityIndicator
                        size="small"
                        color={colors.textPrimary}
                      />
                    ) : (
                      <>
                        <Ionicons
                          name="swap-horizontal-outline"
                          size={19}
                          color={colors.textPrimary}
                        />
                        <Text style={styles.migrateBtnText}>
                          Migrate to {preparedTarget.sourceName}
                        </Text>
                      </>
                    )}
                  </AnimatedPressable>
                </View>
              </>
            )}
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  headerSpacer: {
    width: 34,
  },
  body: {
    flex: 1,
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    borderBottomWidth: layout.hairline,
    borderBottomColor: colors.borderSubtle,
  },
  searchInputBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.input,
    borderRadius: radii.md,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    height: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    padding: 0,
  },
  searchBtn: {
    height: 42,
    paddingHorizontal: spacing.md + 2,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.md,
  },
  centerStateText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryPill: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  retryPillText: {
    fontSize: 14,
    fontWeight: '600',
  },
  resultsContent: {
    padding: spacing.lg,
    gap: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  emptyMatchesBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  emptyMatchesText: {
    flex: 1,
    fontSize: 13,
    color: colors.textSecondary,
  },
  sourceSection: {
    gap: spacing.sm,
  },
  sourceSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sourceSectionName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  sourceCountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  sourceCountText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sourceErrorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  sourceErrorText: {
    flex: 1,
    fontSize: 12,
    color: colors.textTertiary,
  },
  noSourceHitsText: {
    fontSize: 12,
    color: colors.textMuted,
    paddingLeft: 2,
  },
  sourceCardsList: {
    gap: spacing.sm,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.card,
    borderWidth: layout.hairline,
    borderColor: colors.border,
  },
  resultCover: {
    width: 48,
    height: 68,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
  },
  resultCoverFallback: {
    width: 48,
    height: 68,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultMeta: {
    flex: 1,
    gap: 5,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    lineHeight: 19,
  },
  resultBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  resultSourcePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
  },
  resultSourcePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.accent,
  },
  resultAuthor: {
    flex: 1,
    fontSize: 12,
    color: colors.textTertiary,
  },
  confirmContent: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  compareCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  compareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  compareCover: {
    width: 52,
    height: 74,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
  },
  compareCoverFallback: {
    width: 52,
    height: 74,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compareMeta: {
    flex: 1,
    gap: 3,
  },
  compareDirectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.textTertiary,
  },
  compareTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  compareSource: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  compareArrowDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: 2,
  },
  compareDividerLine: {
    flex: 1,
    height: layout.hairline,
    backgroundColor: colors.border,
  },
  compareArrowBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionsHeading: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: colors.textTertiary,
    marginBottom: -spacing.sm,
    paddingLeft: 4,
  },
  optionsCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderWidth: layout.hairline,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  optionTextCol: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  optionDesc: {
    fontSize: 12,
    color: colors.textTertiary,
    lineHeight: 16,
  },
  optionDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.md,
  },
  confirmFooter: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: layout.hairline,
    borderTopColor: colors.border,
  },
  migrateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: 14,
    borderRadius: radii.md,
  },
  migrateBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
});
