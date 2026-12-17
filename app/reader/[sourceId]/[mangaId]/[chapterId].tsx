import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  type AppStateStatus,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getChapters as getStoredChapters,
  getManga as getStoredManga,
  getSetting,
  markChapterProgress,
  markChapterRead,
  saveCookies,
  setSetting,
  upsertChapters,
  upsertManga,
} from '../../../../src/db';
import { CloudflareWebViewModal } from '../../../../src/features/cloudflare';
import { getOfflineChapterPages } from '../../../../src/features/downloads';
import {
  ReaderContainer,
  type ChapterSummary,
  type CropBorderMode,
  type PreloadPageCount,
  type ReaderChapterChunk,
  type ReaderTintPreset,
} from '../../../../src/features/reader';
import { syncChapterCompletion } from '../../../../src/features/trackers';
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
const CONTINUOUS_SCROLL_SETTING_KEY = 'reader.continuousScroll';
const DIM_LEVEL_SETTING_KEY = 'reader.dimLevel';
const TINT_PRESET_SETTING_KEY = 'reader.tintPreset';
const AUTO_SCROLL_SPEED_SETTING_KEY = 'reader.autoScrollSpeed';
const CROP_BORDERS_SETTING_KEY = 'reader.cropBorders';
const PROGRESS_DEBOUNCE_MS = 250;
const PROGRESS_MAX_WAIT_MS = 1000;
const PRELOAD_RETRY_COOLDOWN_MS = 15_000;

function resolveChapterSummary(
  chapterId: string,
  chapterList: readonly Chapter[]
): ChapterSummary {
  const found = chapterList.find((ch) => ch.id === chapterId);
  if (found) {
    return {
      id: found.id,
      title: found.title,
      chapterNumber: found.chapterNumber,
    };
  }
  return {
    id: chapterId,
    title: 'Chapter',
    chapterNumber: 0,
  };
}

function isValidTintPreset(value: unknown): value is ReaderTintPreset {
  return (
    value === 'none' ||
    value === 'warm' ||
    value === 'sepia' ||
    value === 'blue_filter'
  );
}

function isValidCropBorderMode(value: unknown): value is CropBorderMode {
  return value === 'off' || value === 'seamless' || value === 'strong';
}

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
  const [activeHeaders, setActiveHeaders] =
    useState<Record<string, string>>(imageHeaders);
  const [chaptersStream, setChaptersStream] = useState<ReaderChapterChunk[]>([]);
  const [isLoadingPages, setIsLoadingPages] = useState(true);
  const [isLoadingNextChapter, setIsLoadingNextChapter] = useState(false);
  const [isPreloadingNextChapter, setIsPreloadingNextChapter] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [autoNextChapter, setAutoNextChapter] = useState(true);
  const [continuousScroll, setContinuousScroll] = useState(true);
  const [dimLevel, setDimLevel] = useState(0);
  const [tintPreset, setTintPreset] = useState<ReaderTintPreset>('none');
  const [autoScrollEnabled, setAutoScrollEnabled] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState(3);
  const [cropBorders, setCropBorders] = useState<CropBorderMode>('seamless');

  const [cfModalVisible, setCfModalVisible] = useState(false);
  const [cfChallengeUrl, setCfChallengeUrl] = useState('');
  const pendingRetryRef = useRef<(() => void) | null>(null);

  const isTransitioningRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const mangaRef = useRef<LibraryManga | null>(null);
  mangaRef.current = manga;

  const chaptersRef = useRef<Chapter[]>([]);
  chaptersRef.current = chapters;

  const chaptersStreamRef = useRef<ReaderChapterChunk[]>([]);
  chaptersStreamRef.current = chaptersStream;

  const activeChapterIdRef = useRef<string>(activeChapterId);
  const syncedChaptersRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    syncedChaptersRef.current.clear();
    latestProgressRef.current = null;
    pendingProgressRef.current = null;
    lastPersistedMetaKeyRef.current = '';
    lastFlushAtRef.current = 0;
  }, [sourceId, mangaId]);

  const triggerChapterTrackerSync = useCallback(
    (chapter: ChapterSummary) => {
      if (!sourceId || !mangaId || chapter.chapterNumber <= 0) {
        return;
      }
      if (syncedChaptersRef.current.has(chapter.id)) {
        return;
      }
      syncedChaptersRef.current.add(chapter.id);
      void syncChapterCompletion(
        sourceId,
        mangaId,
        chapter.chapterNumber
      ).catch(() => {});
    },
    [sourceId, mangaId]
  );
  activeChapterIdRef.current = activeChapterId;

  const preloadingChapterIdRef = useRef<string | null>(null);
  const preloadCooldownRef = useRef<Map<string, number>>(new Map());

  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<PendingProgress | null>(null);
  const latestProgressRef = useRef<PendingProgress | null>(null);
  const lastFlushAtRef = useRef<number>(0);
  const lastPersistedMetaKeyRef = useRef<string>('');

  // Hydrate persisted reader extras
  useEffect(() => {
    let active = true;
    void Promise.all([
      getSetting<boolean>(AUTO_NEXT_SETTING_KEY, true),
      getSetting<boolean>(CONTINUOUS_SCROLL_SETTING_KEY, true),
      getSetting<number>(DIM_LEVEL_SETTING_KEY, 0),
      getSetting<string>(TINT_PRESET_SETTING_KEY, 'none'),
      getSetting<number>(AUTO_SCROLL_SPEED_SETTING_KEY, 3),
      getSetting<string>(CROP_BORDERS_SETTING_KEY, 'seamless'),
    ]).then(
      ([
        savedAutoNext,
        savedContinuous,
        savedDim,
        savedTint,
        savedAutoScrollSpeed,
        savedCropBorders,
      ]) => {
        if (!active) return;
        setAutoNextChapter(Boolean(savedAutoNext));
        setContinuousScroll(Boolean(savedContinuous));
        setDimLevel(
          typeof savedDim === 'number' && Number.isFinite(savedDim)
            ? Math.max(0, Math.min(0.75, savedDim))
            : 0
        );
        setTintPreset(isValidTintPreset(savedTint) ? savedTint : 'none');
        setAutoScrollSpeed(
          typeof savedAutoScrollSpeed === 'number' &&
            Number.isFinite(savedAutoScrollSpeed)
            ? Math.max(1, Math.min(10, Math.round(savedAutoScrollSpeed)))
            : 3
        );
        setCropBorders(
          isValidCropBorderMode(savedCropBorders)
            ? savedCropBorders
            : 'seamless'
        );
      }
    );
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

  const activeChapter = useMemo<ChapterSummary>(
    () => resolveChapterSummary(activeChapterId, chapters),
    [chapters, activeChapterId]
  );

  const activeChapterRef = useRef<ChapterSummary>(activeChapter);
  activeChapterRef.current = activeChapter;

  // Keep loaded stream chunks' chapter metadata synced once chapters hydrate from SQLite/source
  useEffect(() => {
    if (chapters.length === 0) return;
    setChaptersStream((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((chunk) => {
        const resolved = resolveChapterSummary(chunk.chapter.id, chapters);
        if (
          resolved.title !== chunk.chapter.title ||
          resolved.chapterNumber !== chunk.chapter.chapterNumber
        ) {
          changed = true;
          return { ...chunk, chapter: resolved };
        }
        return chunk;
      });
      return changed ? next : prev;
    });
  }, [chapters]);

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

  // Synchronously flush reading progress & history directly to SQLite + checkpoint WAL.
  // Used on iOS AppState 'inactive'/'background', back navigation, unmount, and vault lock
  // so force-quitting the app from the App Switcher never loses reading history.
  const flushProgressSync = useCallback(
    (forceMarkRead = false) => {
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }

      const target = pendingProgressRef.current ?? latestProgressRef.current;
      if (!target || !sourceId || !mangaId) {
        return;
      }

      const hadPending = pendingProgressRef.current !== null;
      pendingProgressRef.current = null;

      const resolvedChapter = resolveChapterSummary(
        target.chapter.id,
        chaptersRef.current
      );
      const chapter =
        resolvedChapter.title !== 'Chapter' ||
        resolvedChapter.chapterNumber !== 0
          ? resolvedChapter
          : target.chapter;
      const { pageIndex, totalPages } = target;
      const isRead =
        forceMarkRead || (totalPages > 0 && pageIndex >= totalPages - 1);
      const currentManga = mangaRef.current;
      const mangaTitle = currentManga?.title || mangaId;
      const mangaCoverUrl = currentManga?.coverUrl || '';
      const isPrivate = currentManga?.isPrivate ?? false;

      const metaKey = `${chapter.id}|${chapter.title}|${chapter.chapterNumber}|${pageIndex}|${totalPages}|${mangaTitle}|${mangaCoverUrl}|${isPrivate ? 1 : 0}|${isRead ? 1 : 0}`;
      if (
        !hadPending &&
        !forceMarkRead &&
        metaKey === lastPersistedMetaKeyRef.current
      ) {
        return;
      }

      const saved = useHistoryStore.getState().recordProgressSync(
        {
          mangaId,
          sourceId,
          mangaTitle,
          mangaCoverUrl,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          chapterNumber: chapter.chapterNumber,
          pageIndex,
          totalPages,
          isPrivate,
        },
        { markRead: isRead }
      );

      if (saved) {
        lastFlushAtRef.current = Date.now();
        lastPersistedMetaKeyRef.current = metaKey;
      }

      if (isRead) {
        triggerChapterTrackerSync(chapter);
      }
    },
    [sourceId, mangaId, triggerChapterTrackerSync]
  );

  // Flush debounced reading progress & isolated history record
  const flushProgress = useCallback(
    async (forceMarkRead = false) => {
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }

      const pending = pendingProgressRef.current;
      if (!pending || !sourceId || !mangaId) {
        return;
      }
      pendingProgressRef.current = null;

      const resolvedChapter = resolveChapterSummary(
        pending.chapter.id,
        chaptersRef.current
      );
      const chapter =
        resolvedChapter.title !== 'Chapter' ||
        resolvedChapter.chapterNumber !== 0
          ? resolvedChapter
          : pending.chapter;
      const { pageIndex, totalPages } = pending;
      const isRead =
        forceMarkRead || (totalPages > 0 && pageIndex >= totalPages - 1);
      const currentManga = mangaRef.current;
      const mangaTitle = currentManga?.title || mangaId;
      const mangaCoverUrl = currentManga?.coverUrl || '';
      const isPrivate = currentManga?.isPrivate ?? false;

      // Persist reading_history independently so a chapter-table error never blocks history
      try {
        const saved = await useHistoryStore.getState().recordProgress({
          mangaId,
          sourceId,
          mangaTitle,
          mangaCoverUrl,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          chapterNumber: chapter.chapterNumber,
          pageIndex,
          totalPages,
          isPrivate,
        });
        if (saved) {
          lastFlushAtRef.current = Date.now();
          lastPersistedMetaKeyRef.current = `${chapter.id}|${chapter.title}|${chapter.chapterNumber}|${pageIndex}|${totalPages}|${mangaTitle}|${mangaCoverUrl}|${isPrivate ? 1 : 0}|${isRead ? 1 : 0}`;
        }
      } catch {
        // Never interrupt reading if background persistence fails transiently
      }

      try {
        await markChapterProgress(
          sourceId,
          mangaId,
          chapter.id,
          pageIndex,
          totalPages,
          isRead
        );
      } catch {
        // Non-fatal
      }

      if (isRead) {
        triggerChapterTrackerSync(chapter);
      }
    },
    [sourceId, mangaId, triggerChapterTrackerSync]
  );

  // Flush synchronously whenever the app moves to inactive/background (iOS App Switcher / force-quit)
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'inactive' || nextState === 'background') {
          flushProgressSync(false);
        }
      }
    );
    return () => {
      subscription.remove();
    };
  }, [flushProgressSync]);

  // Flush any buffered reading progress synchronously when leaving the reader screen
  useEffect(() => {
    return () => {
      flushProgressSync(false);
    };
  }, [flushProgressSync]);

  // Re-persist history with full metadata once manga/chapters hydrate from SQLite/source
  useEffect(() => {
    const latest = latestProgressRef.current;
    if (!latest || !sourceId || !mangaId) {
      return;
    }
    const resolvedChapter = resolveChapterSummary(latest.chapter.id, chapters);
    const chapter =
      resolvedChapter.title !== 'Chapter' || resolvedChapter.chapterNumber !== 0
        ? resolvedChapter
        : latest.chapter;
    const mangaTitle = manga?.title || mangaId;
    const mangaCoverUrl = manga?.coverUrl || '';
    const isPrivate = manga?.isPrivate ?? false;
    const isRead =
      latest.totalPages > 0 && latest.pageIndex >= latest.totalPages - 1;
    const metaKey = `${chapter.id}|${chapter.title}|${chapter.chapterNumber}|${latest.pageIndex}|${latest.totalPages}|${mangaTitle}|${mangaCoverUrl}|${isPrivate ? 1 : 0}|${isRead ? 1 : 0}`;

    if (metaKey !== lastPersistedMetaKeyRef.current) {
      latestProgressRef.current = { ...latest, chapter };
      pendingProgressRef.current = { ...latest, chapter };
      void flushProgress(false);
    }
  }, [manga, chapters, sourceId, mangaId, flushProgress]);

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

  // Offline-first chapter page resolver: checks local downloaded files before any network call
  const resolveChapterPages = useCallback(
    async (
      targetChapterId: string
    ): Promise<{
      pages: PageImage[];
      headers: Record<string, string>;
      isOffline: boolean;
    }> => {
      if (sourceId && mangaId) {
        const offlinePages = await getOfflineChapterPages(
          sourceId,
          mangaId,
          targetChapterId
        );
        if (offlinePages && offlinePages.length > 0) {
          return {
            pages: offlinePages,
            headers: {},
            isOffline: true,
          };
        }
      }

      if (!source) {
        throw new Error(`Unknown source "${sourceId}".`);
      }

      const livePages = await source.getPageList(targetChapterId);
      return {
        pages: livePages,
        headers: imageHeaders,
        isOffline: false,
      };
    },
    [source, sourceId, mangaId, imageHeaders]
  );

  // Fetch pages for the active chapter (offline-first)
  const loadChapterPages = useCallback(
    async (targetChapterId: string, initialPage: number) => {
      const seq = ++fetchSeqRef.current;
      preloadingChapterIdRef.current = null;
      setIsPreloadingNextChapter(false);
      setIsLoadingPages(true);
      setErrorMessage(null);
      setPages([]);
      setChaptersStream([]);

      try {
        const resolved = await resolveChapterPages(targetChapterId);
        if (seq !== fetchSeqRef.current) return;

        const summary = resolveChapterSummary(
          targetChapterId,
          chaptersRef.current
        );
        setPages(resolved.pages);
        setActiveHeaders(resolved.headers);
        setChaptersStream(
          resolved.pages.length > 0
            ? [
                {
                  chapter: summary,
                  pages: resolved.pages,
                  headers: resolved.headers,
                },
              ]
            : []
        );
        const clampedInitialPage =
          resolved.pages.length > 0
            ? Math.max(0, Math.min(resolved.pages.length - 1, initialPage))
            : 0;
        setSeedPageIndex(clampedInitialPage);
        setErrorMessage(null);

        // Immediately record reading history upon opening a chapter so force-quitting
        // even before scrolling still preserves the entry in SQLite
        if (resolved.pages.length > 0) {
          const initialSnapshot: PendingProgress = {
            chapter: summary,
            pageIndex: clampedInitialPage,
            totalPages: resolved.pages.length,
          };
          latestProgressRef.current = initialSnapshot;
          pendingProgressRef.current = initialSnapshot;
          void flushProgress(false);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;

        if (err instanceof CloudflareRequiredError && source) {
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
    [source, resolveChapterPages, flushProgress]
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
      if (isTransitioningRef.current) {
        return;
      }

      isTransitioningRef.current = true;
      preloadingChapterIdRef.current = null;
      setIsPreloadingNextChapter(false);
      setIsLoadingNextChapter(true);

      // Flush and optionally mark completed chapter as read
      const currentChapter = activeChapterRef.current;
      if (markCurrentAsRead && pages.length > 0) {
        pendingProgressRef.current = {
          chapter: currentChapter,
          pageIndex: pages.length - 1,
          totalPages: pages.length,
        };
        setChapters((prev) =>
          prev.map((ch) =>
            ch.id === currentChapter.id ? { ...ch, isRead: true } : ch
          )
        );
      }
      await flushProgress(markCurrentAsRead);

      const seq = ++fetchSeqRef.current;

      try {
        const resolved = await resolveChapterPages(target.id);
        if (seq !== fetchSeqRef.current) return;

        activeChapterIdRef.current = target.id;
        activeChapterRef.current = target;
        setActiveChapterId(target.id);
        setSeedPageIndex(0);
        setPages(resolved.pages);
        setActiveHeaders(resolved.headers);
        setChaptersStream(
          resolved.pages.length > 0
            ? [
                {
                  chapter: target,
                  pages: resolved.pages,
                  headers: resolved.headers,
                },
              ]
            : []
        );
        setErrorMessage(null);

        // Immediately queue page 0 progress for the newly entered chapter
        if (resolved.pages.length > 0) {
          const nextSnapshot: PendingProgress = {
            chapter: target,
            pageIndex: 0,
            totalPages: resolved.pages.length,
          };
          latestProgressRef.current = nextSnapshot;
          pendingProgressRef.current = nextSnapshot;
          void flushProgress(false);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;

        if (err instanceof CloudflareRequiredError && source) {
          setCfChallengeUrl(err.challengeUrl || source.baseUrl);
          setCfModalVisible(true);
          pendingRetryRef.current = () => {
            void transitionToChapter(target, markCurrentAsRead);
          };
        } else {
          // Switch to target chapter and display inline error with Retry button
          activeChapterIdRef.current = target.id;
          activeChapterRef.current = target;
          setActiveChapterId(target.id);
          setSeedPageIndex(0);
          setPages([]);
          setChaptersStream([]);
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
    [source, pages.length, resolveChapterPages, flushProgress]
  );

  // Continuous Webtoon Stream: preload next non-locked chapter (offline-first, zero network for downloaded chapters)
  const handlePreloadNextChapter = useCallback(() => {
    if (isTransitioningRef.current) {
      return;
    }

    const currentStream = chaptersStreamRef.current;
    if (currentStream.length === 0) {
      return;
    }

    const lastChunk = currentStream[currentStream.length - 1];
    const lastIdx = playableChaptersAsc.findIndex(
      (ch) => ch.id === lastChunk.chapter.id
    );
    if (lastIdx === -1 || lastIdx >= playableChaptersAsc.length - 1) {
      return;
    }

    const candidate = playableChaptersAsc[lastIdx + 1];
    if (!candidate) {
      return;
    }

    if (
      preloadingChapterIdRef.current !== null ||
      currentStream.some((chunk) => chunk.chapter.id === candidate.id)
    ) {
      return;
    }

    const cooldownUntil = preloadCooldownRef.current.get(candidate.id) ?? 0;
    if (Date.now() < cooldownUntil) {
      return;
    }

    const seq = fetchSeqRef.current;
    preloadingChapterIdRef.current = candidate.id;
    setIsPreloadingNextChapter(true);

    void (async () => {
      try {
        const resolved = await resolveChapterPages(candidate.id);
        if (seq !== fetchSeqRef.current) {
          return;
        }
        if (resolved.pages.length === 0) {
          preloadCooldownRef.current.set(
            candidate.id,
            Date.now() + PRELOAD_RETRY_COOLDOWN_MS
          );
          return;
        }

        if (!resolved.isOffline) {
          const prefetchCount = Math.max(
            3,
            Math.min(5, readerSettings.preloadAhead || 4)
          );
          const prefetchUrls = resolved.pages
            .slice(0, prefetchCount)
            .map((p) => p.imageUrl)
            .filter((uri): uri is string => Boolean(uri));

          if (prefetchUrls.length > 0) {
            const hasHeaders = Object.keys(resolved.headers).length > 0;
            void Image.prefetch(
              prefetchUrls,
              hasHeaders
                ? { cachePolicy: 'memory-disk', headers: resolved.headers }
                : { cachePolicy: 'memory-disk' }
            ).catch(() => {});
          }
        }

        const nextSummary: ChapterSummary = {
          id: candidate.id,
          title: candidate.title,
          chapterNumber: candidate.chapterNumber,
        };

        setChaptersStream((prev) => {
          if (prev.some((chunk) => chunk.chapter.id === candidate.id)) {
            return prev;
          }
          return [
            ...prev,
            {
              chapter: nextSummary,
              pages: resolved.pages,
              headers: resolved.headers,
            },
          ];
        });
      } catch (err) {
        if (seq !== fetchSeqRef.current) {
          return;
        }
        preloadCooldownRef.current.set(
          candidate.id,
          Date.now() + PRELOAD_RETRY_COOLDOWN_MS
        );
        if (err instanceof CloudflareRequiredError && source) {
          // Silently queue retry without interrupting active reading
          setCfChallengeUrl(err.challengeUrl || source.baseUrl);
          pendingRetryRef.current = () => {
            preloadCooldownRef.current.delete(candidate.id);
            handlePreloadNextChapter();
          };
        }
      } finally {
        if (preloadingChapterIdRef.current === candidate.id) {
          preloadingChapterIdRef.current = null;
          setIsPreloadingNextChapter(false);
        }
      }
    })();
  }, [source, playableChaptersAsc, readerSettings.preloadAhead, resolveChapterPages]);

  // Continuous Webtoon Stream: track active chapter transitions across dividers
  const handleActiveChapterChange = useCallback(
    (
      nextActiveChapter: ChapterSummary,
      pageIndex: number,
      totalPages: number
    ) => {
      if (!sourceId || !mangaId) {
        return;
      }

      const prevChapterId = activeChapterIdRef.current;
      if (nextActiveChapter.id === prevChapterId) {
        return;
      }

      const stream = chaptersStreamRef.current;
      const prevIdx = stream.findIndex((c) => c.chapter.id === prevChapterId);
      const nextIdx = stream.findIndex(
        (c) => c.chapter.id === nextActiveChapter.id
      );

      // 1. Mark previous chapter read when advancing forward across a chapter divider
      if (prevIdx !== -1 && nextIdx > prevIdx) {
        const prevChunk = stream[prevIdx];
        const prevTotal = prevChunk.pages.length;
        setChapters((prev) =>
          prev.map((ch) =>
            ch.id === prevChunk.chapter.id ? { ...ch, isRead: true } : ch
          )
        );
        if (prevTotal > 0) {
          void markChapterProgress(
            sourceId,
            mangaId,
            prevChunk.chapter.id,
            prevTotal - 1,
            prevTotal,
            true
          ).catch(() => {});
        } else {
          void markChapterRead(
            sourceId,
            mangaId,
            prevChunk.chapter.id,
            true
          ).catch(() => {});
        }
        triggerChapterTrackerSync(prevChunk.chapter);
      }

      // 2. Update active chapter state (HUD title, Chapter Drawer highlight, page readout)
      activeChapterIdRef.current = nextActiveChapter.id;
      activeChapterRef.current = nextActiveChapter;
      setActiveChapterId(nextActiveChapter.id);

      const nextChunk = nextIdx !== -1 ? stream[nextIdx] : undefined;
      if (nextChunk) {
        setPages([...nextChunk.pages]);
        setActiveHeaders(nextChunk.headers ?? {});
      }

      // 3. Record progress for newly entered chapter immediately (preserving Private Vault isolation)
      const clampedTotal = Math.max(0, totalPages);
      const nextSnapshot: PendingProgress = {
        chapter: nextActiveChapter,
        pageIndex,
        totalPages: clampedTotal,
      };
      latestProgressRef.current = nextSnapshot;
      pendingProgressRef.current = nextSnapshot;
      void flushProgress(false);
    },
    [sourceId, mangaId, triggerChapterTrackerSync, flushProgress]
  );

  const handleSelectChapter = useCallback(
    (chapter: Chapter) => {
      if (chapter.isLocked || chapter.id === activeChapterIdRef.current) {
        return;
      }
      void transitionToChapter(
        {
          id: chapter.id,
          title: chapter.title,
          chapterNumber: chapter.chapterNumber,
        },
        false
      );
    },
    [transitionToChapter]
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

      const snapshot: PendingProgress = {
        chapter: activeChapterRef.current,
        pageIndex,
        totalPages,
      };
      latestProgressRef.current = snapshot;
      pendingProgressRef.current = snapshot;

      const elapsed = Date.now() - lastFlushAtRef.current;
      if (elapsed >= PROGRESS_MAX_WAIT_MS) {
        // Leading/max-wait flush so continuous scrolling persists regularly without timer starvation
        void flushProgress(false);
        return;
      }

      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
      }
      progressTimerRef.current = setTimeout(() => {
        void flushProgress(false);
      }, PROGRESS_DEBOUNCE_MS);
    },
    [flushProgress]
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

  const handleChangeContinuousScroll = useCallback((enabled: boolean) => {
    setContinuousScroll(enabled);
    void setSetting(CONTINUOUS_SCROLL_SETTING_KEY, enabled);
  }, []);

  const handleChangeDimLevel = useCallback((level: number) => {
    const clamped = Math.max(0, Math.min(0.75, level));
    setDimLevel(clamped);
    void setSetting(DIM_LEVEL_SETTING_KEY, clamped);
  }, []);

  const handleChangeTintPreset = useCallback((preset: ReaderTintPreset) => {
    setTintPreset(preset);
    void setSetting(TINT_PRESET_SETTING_KEY, preset);
  }, []);

  const handleChangeAutoScrollEnabled = useCallback((enabled: boolean) => {
    setAutoScrollEnabled(enabled);
  }, []);

  const handleChangeAutoScrollSpeed = useCallback((speed: number) => {
    const clamped = Math.max(1, Math.min(10, Math.round(speed)));
    setAutoScrollSpeed(clamped);
    void setSetting(AUTO_SCROLL_SPEED_SETTING_KEY, clamped);
  }, []);

  const handleChangeCropBorders = useCallback((mode: CropBorderMode) => {
    setCropBorders(mode);
    void setSetting(CROP_BORDERS_SETTING_KEY, mode);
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
    flushProgressSync(false);
    router.back();
  }, [flushProgressSync]);

  const isPrivateLocked = Boolean(manga?.isPrivate) && !isVaultUnlocked;

  // Flush any buffered reading progress synchronously if the Private Vault locks mid-read
  useEffect(() => {
    if (isPrivateLocked) {
      flushProgressSync(false);
    }
  }, [isPrivateLocked, flushProgressSync]);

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
        headers={activeHeaders}
        initialPageIndex={seedPageIndex}
        readingMode={effectiveReadingMode}
        preloadCount={readerSettings.preloadAhead}
        autoNextChapter={autoNextChapter}
        continuousScroll={continuousScroll}
        chaptersStream={chaptersStream}
        isPreloadingNextChapter={isPreloadingNextChapter}
        chapters={chapters}
        dimLevel={dimLevel}
        tintPreset={tintPreset}
        autoScrollEnabled={autoScrollEnabled}
        autoScrollSpeed={autoScrollSpeed}
        cropBorders={cropBorders}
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
        onPreloadNextChapter={handlePreloadNextChapter}
        onActiveChapterChange={handleActiveChapterChange}
        onSelectChapter={handleSelectChapter}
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
        onChangeContinuousScroll={handleChangeContinuousScroll}
        onChangeDimLevel={handleChangeDimLevel}
        onChangeTintPreset={handleChangeTintPreset}
        onChangeAutoScrollEnabled={handleChangeAutoScrollEnabled}
        onChangeAutoScrollSpeed={handleChangeAutoScrollSpeed}
        onChangeCropBorders={handleChangeCropBorders}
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
