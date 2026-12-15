import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getChapters as getStoredChapters,
  getManga as getStoredManga,
  getSetting,
  markChapterProgress,
  saveCookies,
  setSetting,
  upsertChapters,
  upsertManga,
} from '../../../../src/db';
import { CloudflareWebViewModal } from '../../../../src/features/cloudflare';
import {
  ReaderContainer,
  type ChapterSummary,
  type PreloadPageCount,
} from '../../../../src/features/reader';
import { CloudflareRequiredError, getSourceById } from '../../../../src/sources';
import {
  useHistoryStore,
  useLibraryStore,
  useSettingsStore,
  useVaultStore,
} from '../../../../src/store';
import { colors, layout, radii, spacing } from '../../../../src/theme/tokens';
import type {
  Chapter,
  LibraryManga,
  PageImage,
  ReadingMode,
} from '../../../../src/types/manga';

const AUTO_NEXT_SETTING_KEY = 'reader.autoNextChapter';
const PROGRESS_DEBOUNCE_MS = 400;

function readParam(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function parseInitialPage(raw: string | string[] | undefined): number {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return 0;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

interface PendingProgress {
  chapter: ChapterSummary;
  pageIndex: number;
  totalPages: number;
}

export default function ReaderScreen() {
  const params = useLocalSearchParams<{
    sourceId?: string | string[];
    mangaId?: string | string[];
    chapterId?: string | string[];
    initialPage?: string | string[];
  }>();

  const sourceId = readParam(params.sourceId);
  const mangaId = readParam(params.mangaId);
  const routeChapterId = readParam(params.chapterId);
  const routeInitialPage = parseInitialPage(params.initialPage);

  const source = useMemo(() => getSourceById(sourceId), [sourceId]);
  const insets = useSafeAreaInsets();
  const readerSettings = useSettingsStore((s) => s.readerSettings);
  const isVaultUnlocked = useVaultStore((s) => s.isUnlocked);
  const isPinConfigured = useVaultStore((s) => s.isPinConfigured);

  const imageHeaders = useMemo(
    () => (source ? source.getImageHeaders() : {}),
    [source]
  );

  const [manga, setManga] = useState<LibraryManga | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [activeChapterId, setActiveChapterId] = useState<string>(routeChapterId);
  const [seedPageIndex, setSeedPageIndex] = useState<number>(routeInitialPage);

  const [pages, setPages] = useState<PageImage[]>([]);
  const [isLoadingPages, setIsLoadingPages] = useState(true);
  const [isLoadingNextChapter, setIsLoadingNextChapter] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [autoNextChapter, setAutoNextChapter] = useState(true);

  const [cfModalVisible, setCfModalVisible] = useState(false);
  const [cfChallengeUrl, setCfChallengeUrl] = useState('');
  const pendingRetryRef = useRef<(() => void) | null>(null);

  const isTransitioningRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const mangaRef = useRef<LibraryManga | null>(null);
  mangaRef.current = manga;

  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<PendingProgress | null>(null);

  // Hydrate persisted autoNextChapter toggle
  useEffect(() => {
    let active = true;
    void getSetting<boolean>(AUTO_NEXT_SETTING_KEY, true).then((val) => {
      if (active) {
        setAutoNextChapter(val);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Ascending playable chapters for deterministic prev/next navigation
  const playableChaptersAsc = useMemo(() => {
    return [...chapters]
      .filter((ch) => !ch.isLocked)
      .sort((a, b) => a.chapterNumber - b.chapterNumber);
  }, [chapters]);

  const activeChapter = useMemo<ChapterSummary>(() => {
    const found = chapters.find((ch) => ch.id === activeChapterId);
    if (found) {
      return {
        id: found.id,
        title: found.title,
        chapterNumber: found.chapterNumber,
      };
    }
    return {
      id: activeChapterId,
      title: 'Chapter',
      chapterNumber: 0,
    };
  }, [chapters, activeChapterId]);

  const { prevChapter, nextChapter } = useMemo(() => {
    const idx = playableChaptersAsc.findIndex(
      (ch) => ch.id === activeChapterId
    );
    if (idx === -1) {
      return { prevChapter: null, nextChapter: null };
    }
    const prev = idx > 0 ? playableChaptersAsc[idx - 1] : null;
    const next =
      idx < playableChaptersAsc.length - 1
        ? playableChaptersAsc[idx + 1]
        : null;
    return {
      prevChapter: prev
        ? { id: prev.id, title: prev.title, chapterNumber: prev.chapterNumber }
        : null,
      nextChapter: next
        ? { id: next.id, title: next.title, chapterNumber: next.chapterNumber }
        : null,
    };
  }, [playableChaptersAsc, activeChapterId]);

  // Flush debounced reading progress & isolated history record
  const flushProgress = useCallback(async (forceMarkRead = false) => {
    if (progressTimerRef.current) {
      clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }

    const pending = pendingProgressRef.current;
    if (!pending || !sourceId || !mangaId) {
      return;
    }
    pendingProgressRef.current = null;

    const { chapter, pageIndex, totalPages } = pending;
    const isRead =
      forceMarkRead || (totalPages > 0 && pageIndex >= totalPages - 1);
    const currentManga = mangaRef.current;

    try {
      await markChapterProgress(
        sourceId,
        mangaId,
        chapter.id,
        pageIndex,
        totalPages,
        isRead
      );

      await useHistoryStore.getState().recordProgress({
        mangaId,
        sourceId,
        mangaTitle: currentManga?.title || mangaId,
        mangaCoverUrl: currentManga?.coverUrl || '',
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        chapterNumber: chapter.chapterNumber,
        pageIndex,
        totalPages,
        isPrivate: currentManga?.isPrivate ?? false,
      });
    } catch {
      // Never interrupt reading if background persistence fails transiently
    }
  }, [sourceId, mangaId]);

  // Flush any buffered reading progress when leaving the reader screen
  useEffect(() => {
    return () => {
      void flushProgress(false);
    };
  }, [flushProgress]);

  // Load manga metadata & chapter list (SQLite first, fallback to live source if missing)
  useEffect(() => {
    let cancelled = false;

    async function hydrateContext() {
      if (!sourceId || !mangaId) return;

      const [dbManga, dbChapters] = await Promise.all([
        getStoredManga(sourceId, mangaId),
        getStoredChapters(sourceId, mangaId),
      ]);

      if (cancelled) return;

      if (dbManga) {
        setManga(dbManga);
      }
      if (dbChapters.length > 0) {
        setChapters(dbChapters);
      }

      if (!source) return;

      // Fallback live fetch if opened directly from deep-link/history without local chapters
      const needsChapters =
        dbChapters.length === 0 ||
        !dbChapters.some((ch) => ch.id === routeChapterId);
      const needsManga = !dbManga || !dbManga.title;

      if (needsManga) {
        try {
          const details = await source.getMangaDetails(mangaId);
          if (!cancelled) {
            const saved = await upsertManga({
              id: mangaId,
              sourceId: source.id,
              sourceMangaId: mangaId,
              url: details.url,
              title: details.title,
              coverUrl: details.coverUrl,
              author: details.author,
              artist: details.artist,
              description: details.description,
              genres: details.genres,
              status: details.status,
            });
            setManga(saved);
          }
        } catch {
          // Non-fatal; page fetch handles Cloudflare modal if required
        }
      }

      if (needsChapters) {
        try {
          const liveChapters = await source.getChapters(mangaId);
          if (!cancelled && liveChapters.length > 0) {
            await upsertChapters(source.id, mangaId, liveChapters);
            const merged = await getStoredChapters(source.id, mangaId);
            // Overlay isLocked from live chapters
            const lockedIds = new Set(
              liveChapters.filter((c) => c.isLocked).map((c) => c.id)
            );
            setChapters(
              merged.map((c) => ({
                ...c,
                isLocked: lockedIds.has(c.id),
              }))
            );
          }
        } catch {
          // Non-fatal; reader still loads active chapter pages
        }
      }
    }

    void hydrateContext();
    return () => {
      cancelled = true;
    };
  }, [source, sourceId, mangaId, routeChapterId]);

  // Fetch pages for the active chapter
  const loadChapterPages = useCallback(
    async (targetChapterId: string, initialPage: number) => {
      if (!source) {
        setErrorMessage(`Unknown source "${sourceId}".`);
        setIsLoadingPages(false);
        return;
      }

      const seq = ++fetchSeqRef.current;
      setIsLoadingPages(true);
      setErrorMessage(null);
      setPages([]);

      try {
        const fetchedPages = await source.getPageList(targetChapterId);
        if (seq !== fetchSeqRef.current) return;

        setPages(fetchedPages);
        setSeedPageIndex(
          fetchedPages.length > 0
            ? Math.max(0, Math.min(fetchedPages.length - 1, initialPage))
            : 0
        );
        setErrorMessage(null);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;

        if (err instanceof CloudflareRequiredError) {
          setCfChallengeUrl(err.challengeUrl || source.baseUrl);
          setCfModalVisible(true);
          pendingRetryRef.current = () => {
            void loadChapterPages(targetChapterId, initialPage);
          };
          setErrorMessage(
            `Cloudflare verification required for ${source.name}.`
          );
        } else {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to load chapter pages.';
          setErrorMessage(message);
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setIsLoadingPages(false);
        }
      }
    },
    [source, sourceId]
  );

  // Initial chapter page load
  useEffect(() => {
    if (routeChapterId) {
      void loadChapterPages(routeChapterId, routeInitialPage);
    }
    // Only trigger on mount / route change; in-reader chapter transitions use transitionToChapter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeChapterId, sourceId]);

  // Seamless in-place chapter transition (no jarring route pop/push)
  const transitionToChapter = useCallback(
    async (target: ChapterSummary, markCurrentAsRead: boolean) => {
      if (!source || isTransitioningRef.current) {
        return;
      }

      isTransitioningRef.current = true;
      setIsLoadingNextChapter(true);

      // Flush and optionally mark completed chapter as read
      if (markCurrentAsRead && pages.length > 0) {
        pendingProgressRef.current = {
          chapter: activeChapter,
          pageIndex: pages.length - 1,
          totalPages: pages.length,
        };
      }
      await flushProgress(markCurrentAsRead);

      const seq = ++fetchSeqRef.current;

      try {
        const nextPages = await source.getPageList(target.id);
        if (seq !== fetchSeqRef.current) return;

        setActiveChapterId(target.id);
        setSeedPageIndex(0);
        setPages(nextPages);
        setErrorMessage(null);

        // Immediately queue page 0 progress for the newly entered chapter
        if (nextPages.length > 0) {
          pendingProgressRef.current = {
            chapter: target,
            pageIndex: 0,
            totalPages: nextPages.length,
          };
          void flushProgress(false);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;

        if (err instanceof CloudflareRequiredError) {
          setCfChallengeUrl(err.challengeUrl || source.baseUrl);
          setCfModalVisible(true);
          pendingRetryRef.current = () => {
            void transitionToChapter(target, markCurrentAsRead);
          };
        } else {
          // Switch to target chapter and display inline error with Retry button
          setActiveChapterId(target.id);
          setSeedPageIndex(0);
          setPages([]);
          setErrorMessage(
            err instanceof Error
              ? err.message
              : `Failed to load ${target.title}.`
          );
        }
      } finally {
        isTransitioningRef.current = false;
        setIsLoadingNextChapter(false);
      }
    },
    [source, pages.length, activeChapter, flushProgress]
  );

  const handleRequestNextChapter = useCallback(() => {
    if (nextChapter) {
      void transitionToChapter(nextChapter, true);
    }
  }, [nextChapter, transitionToChapter]);

  const handleRequestPrevChapter = useCallback(() => {
    if (prevChapter) {
      void transitionToChapter(prevChapter, false);
    }
  }, [prevChapter, transitionToChapter]);

  const handlePageChange = useCallback(
    (pageIndex: number, totalPages: number) => {
      if (totalPages <= 0) return;

      pendingProgressRef.current = {
        chapter: activeChapter,
        pageIndex,
        totalPages,
      };

      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
      }
      progressTimerRef.current = setTimeout(() => {
        void flushProgress(false);
      }, PROGRESS_DEBOUNCE_MS);
    },
    [activeChapter, flushProgress]
  );

  const handleChangeReadingMode = useCallback(
    (mode: ReadingMode) => {
      setManga((prev) => (prev ? { ...prev, readingMode: mode } : prev));
      void useLibraryStore.getState().setReadingMode(sourceId, mangaId, mode);
    },
    [sourceId, mangaId]
  );

  const handleChangePreloadCount = useCallback((count: PreloadPageCount) => {
    void useSettingsStore
      .getState()
      .updateReaderSettings({ preloadAhead: count });
  }, []);

  const handleChangeAutoNextChapter = useCallback((enabled: boolean) => {
    setAutoNextChapter(enabled);
    void setSetting(AUTO_NEXT_SETTING_KEY, enabled);
  }, []);

  const handleChangeShowPageNumber = useCallback((enabled: boolean) => {
    void useSettingsStore
      .getState()
      .updateReaderSettings({ showPageNumber: enabled });
  }, []);

  const handleChangeTapZonesEnabled = useCallback((enabled: boolean) => {
    void useSettingsStore
      .getState()
      .updateReaderSettings({ tapZonesEnabled: enabled });
  }, []);

  const handleCookiesCaptured = useCallback(
    async (cookieString: string, userAgent?: string) => {
      setCfModalVisible(false);
      if (source && cookieString.trim().length > 0) {
        await saveCookies(source.id, cookieString, userAgent);
      }
      const retry = pendingRetryRef.current;
      pendingRetryRef.current = null;
      if (retry) {
        retry();
      }
    },
    [source]
  );

  const handleBack = useCallback(() => {
    void flushProgress(false);
    router.back();
  }, [flushProgress]);

  const isPrivateLocked = Boolean(manga?.isPrivate) && !isVaultUnlocked;

  // Flush any buffered reading progress immediately if the Private Vault locks mid-read
  useEffect(() => {
    if (isPrivateLocked) {
      void flushProgress(false);
    }
  }, [isPrivateLocked, flushProgress]);

  const effectiveReadingMode: ReadingMode =
    manga?.readingMode ?? readerSettings.defaultReadingMode;

  if (isPrivateLocked) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <View
          style={[
            styles.lockedHeader,
            { paddingTop: insets.top + spacing.xs },
          ]}
        >
          <Pressable
            onPress={handleBack}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.backPill,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </Pressable>
        </View>

        <View style={styles.lockedBody}>
          <View style={styles.vaultLockCircle}>
            <Ionicons name="lock-closed" size={32} color={colors.vault} />
          </View>
          <Text style={styles.lockedTitle}>Private Vault Locked</Text>
          <Text style={styles.lockedSubtitle}>
            Unlock your Private Vault to continue reading this series.
          </Text>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              useVaultStore
                .getState()
                .openAuthModal(isPinConfigured ? 'unlock' : 'setup');
            }}
            style={({ pressed }) => [
              styles.vaultUnlockButton,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Unlock Private Vault"
          >
            <Ionicons name="eye-outline" size={18} color={colors.textPrimary} />
            <Text style={styles.vaultUnlockText}>Unlock Private Vault</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ReaderContainer
        mangaTitle={manga?.title || mangaId}
        chapter={activeChapter}
        pages={pages}
        headers={imageHeaders}
        initialPageIndex={seedPageIndex}
        readingMode={effectiveReadingMode}
        preloadCount={readerSettings.preloadAhead}
        autoNextChapter={autoNextChapter}
        showPageNumber={readerSettings.showPageNumber}
        tapZonesEnabled={readerSettings.tapZonesEnabled}
        backgroundColor={readerSettings.backgroundColor}
        webtoonSidePadding={readerSettings.webtoonSidePadding}
        webtoonGap={readerSettings.webtoonGap}
        prevChapter={prevChapter}
        nextChapter={nextChapter}
        isLoadingPages={isLoadingPages}
        isLoadingNextChapter={isLoadingNextChapter}
        errorMessage={errorMessage}
        onRetryLoad={() => void loadChapterPages(activeChapterId, seedPageIndex)}
        onBack={handleBack}
        onPageChange={handlePageChange}
        onRequestNextChapter={
          nextChapter ? handleRequestNextChapter : undefined
        }
        onRequestPrevChapter={
          prevChapter ? handleRequestPrevChapter : undefined
        }
        onChangeReadingMode={handleChangeReadingMode}
        onChangePreloadCount={handleChangePreloadCount}
        onChangeAutoNextChapter={handleChangeAutoNextChapter}
        onChangeShowPageNumber={handleChangeShowPageNumber}
        onChangeTapZonesEnabled={handleChangeTapZonesEnabled}
      />

      {source ? (
        <CloudflareWebViewModal
          visible={cfModalVisible}
          sourceId={source.id}
          sourceName={source.name}
          url={cfChallengeUrl || source.baseUrl}
          onCookiesCaptured={(cookies, ua) => {
            void handleCookiesCaptured(cookies, ua);
          }}
          onClose={() => {
            setCfModalVisible(false);
            pendingRetryRef.current = null;
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  lockedHeader: {
    paddingHorizontal: spacing.md,
  },
  backPill: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  lockedBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.sm,
  },
  vaultLockCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.vaultMuted,
    borderWidth: layout.hairline,
    borderColor: colors.vaultBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  lockedTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  lockedSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 280,
  },
  vaultUnlockButton: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.vault,
    paddingHorizontal: spacing.xl,
    paddingVertical: 12,
    borderRadius: radii.pill,
  },
  vaultUnlockText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
