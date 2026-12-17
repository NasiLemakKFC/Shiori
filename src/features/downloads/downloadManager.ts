import { Directory, File, Paths } from 'expo-file-system';
import {
  deleteDownloadRecord,
  getDownloadById,
  getDownloadedChapter,
  updateDownloadProgress,
  upsertDownloadRecord,
} from '../../db/downloadRepo';
import {
  extractChapterId,
  extractSourceMangaId,
  makeChapterKey,
  makeMangaKey,
} from '../../db/keys';
import { getCookieForSource } from '../../sources/http';
import { getSourceById } from '../../sources/registry';
import type {
  DownloadedChapterRecord,
  EnqueueDownloadInput,
} from '../../types/download';
import type { PageImage } from '../../types/manga';

const DOWNLOADS_ROOT_DIR_NAME = 'mihon_downloads';
const PAGE_DOWNLOAD_CONCURRENCY = 2;
const PAGE_RETRY_DELAY_MS = 400;

export type DownloadManagerEvent =
  | { type: 'record_updated'; record: DownloadedChapterRecord }
  | { type: 'record_deleted'; id: string }
  | {
      type: 'queue_state';
      isPaused: boolean;
      activeDownloadId: string | null;
    };

export type DownloadManagerListener = (event: DownloadManagerEvent) => void;

const listeners = new Set<DownloadManagerListener>();
const pendingQueue: string[] = [];
const cancelledIds = new Set<string>();
const vaultLockedIds = new Set<string>();

let isPausedState = false;
let isProcessing = false;
let activeDownloadId: string | null = null;
let activeDownloadIsPrivate = false;
let activeAbortController: AbortController | null = null;
let activeAbortReason: 'cancel' | 'pause' | 'vault_lock' | null = null;

function emit(event: DownloadManagerEvent): void {
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // Never allow a UI listener failure to break the download queue
    }
  });
}

function emitQueueState(): void {
  emit({
    type: 'queue_state',
    isPaused: isPausedState,
    activeDownloadId,
  });
}

/**
 * Subscribes to live download progress, deletion, and queue state events.
 */
export function subscribeDownloadEvents(
  listener: DownloadManagerListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Returns the current pause & active-download state of the manager.
 */
export function getDownloadQueueState(): {
  isPaused: boolean;
  activeDownloadId: string | null;
} {
  return {
    isPaused: isPausedState,
    activeDownloadId,
  };
}

/**
 * Computes two independent 32-bit FNV-1a hashes (16 hex chars) so chapter IDs
 * with slashes, query strings, or long paths map to collision-free directory names.
 */
function hashKeyHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

/**
 * Produces a filesystem-safe directory name for a chapter key (`${mangaKey}::${chapterId}`).
 */
export function sanitizeDownloadKey(chapterKey: string): string {
  const readable = chapterKey
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const hash = hashKeyHex(chapterKey);
  return readable ? `${readable}_${hash}` : `ch_${hash}`;
}

/**
 * Returns the root `Directory` (`${Paths.document}/mihon_downloads`).
 */
export function getDownloadsRootDirectory(): Directory {
  return new Directory(Paths.document, DOWNLOADS_ROOT_DIR_NAME);
}

/**
 * Returns the target `Directory` for a given chapter key.
 */
export function getChapterDownloadDirectory(chapterKey: string): Directory {
  return new Directory(
    Paths.document,
    DOWNLOADS_ROOT_DIR_NAME,
    sanitizeDownloadKey(chapterKey),
  );
}

function extractImageExtension(imageUrl: string): string {
  const withoutQuery = imageUrl.split(/[?#]/)[0] ?? '';
  const match = withoutQuery.match(/\.(jpe?g|png|webp|gif|avif|bmp)$/i);
  if (!match?.[1]) {
    return '.jpg';
  }
  const ext = match[1].toLowerCase();
  return ext === 'jpeg' ? '.jpg' : `.${ext}`;
}

function buildPageFileName(index: number, imageUrl: string): string {
  const padded = String(index + 1).padStart(4, '0');
  return `${padded}${extractImageExtension(imageUrl)}`;
}

function extractBasename(pathOrUri: string): string {
  const trimmed = pathOrUri.replace(/\/+$/, '');
  const lastSlash = trimmed.lastIndexOf('/');
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
}

/**
 * Resolves a stored page filename (or legacy `file://` URI) against the live
 * `Paths.document/mihon_downloads/<safeKey>` directory so offline chapters stay
 * readable even after iOS app container UUID rotation.
 */
function resolvePageUri(chapterKey: string, entry: string): string {
  const fileName = entry.includes('/') ? extractBasename(entry) : entry;
  const chapterDir = getChapterDownloadDirectory(chapterKey);
  return new File(chapterDir, fileName).uri;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Safely removes a downloaded chapter's local directory and all page files inside it.
 * Accepts either a relative folder key (`sanitizeDownloadKey(id)`) or a `file://` URI
 * (also resolving its basename against the live `mihon_downloads` root for iOS container rotation).
 */
export async function deleteChapterFiles(localDir: string): Promise<void> {
  if (!localDir) {
    return;
  }

  const candidates: Directory[] = [];
  if (localDir.startsWith('file://')) {
    candidates.push(new Directory(localDir));
    const folderName = extractBasename(localDir);
    if (folderName) {
      candidates.push(new Directory(Paths.document, DOWNLOADS_ROOT_DIR_NAME, folderName));
    }
  } else {
    candidates.push(new Directory(Paths.document, DOWNLOADS_ROOT_DIR_NAME, localDir));
  }

  for (const dir of candidates) {
    try {
      if (dir.exists) {
        dir.delete();
      }
    } catch {
      // Ignore missing directory or already-deleted errors
    }
  }
}

/**
 * Reads a file's size in bytes using Expo SDK 58 `File.size`, falling back to
 * `file.info().size` if needed. Returns `0` when missing or unreadable.
 */
function getFileSizeBytes(file: File): number {
  try {
    if (typeof file.size === 'number' && Number.isFinite(file.size) && file.size > 0) {
      return Math.round(file.size);
    }
    const info = file.info();
    if (
      info.exists &&
      typeof info.size === 'number' &&
      Number.isFinite(info.size) &&
      info.size > 0
    ) {
      return Math.round(info.size);
    }
  } catch {
    // Ignore stat errors on missing or inaccessible files
  }
  return 0;
}

/**
 * Recursively sums file sizes inside a `Directory` using Expo SDK 58 `Directory.list()`.
 */
function calculateDirectoryBytes(dir: Directory): number {
  try {
    if (!dir.exists) {
      return 0;
    }
    let total = 0;
    const entries = dir.list();
    for (const entry of entries) {
      if (entry instanceof Directory) {
        total += calculateDirectoryBytes(entry);
      } else {
        total += getFileSizeBytes(entry);
      }
    }
    if (total > 0) {
      return total;
    }
    if (typeof dir.size === 'number' && Number.isFinite(dir.size) && dir.size > 0) {
      return Math.round(dir.size);
    }
  } catch {
    // Ignore filesystem enumeration errors
  }
  return 0;
}

/**
 * Computes the actual on-disk storage size (in bytes) of a downloaded chapter by
 * inspecting its chapter directory and page files via `expo-file-system`.
 */
export function calculateChapterStorageBytes(
  record: Pick<DownloadedChapterRecord, 'id' | 'localDir' | 'pageFiles'>,
): number {
  const candidateDirs: Directory[] = [getChapterDownloadDirectory(record.id)];
  if (record.localDir) {
    if (record.localDir.startsWith('file://')) {
      const folderName = extractBasename(record.localDir);
      if (folderName && folderName !== sanitizeDownloadKey(record.id)) {
        candidateDirs.push(
          new Directory(Paths.document, DOWNLOADS_ROOT_DIR_NAME, folderName),
        );
      }
      candidateDirs.push(new Directory(record.localDir));
    } else if (record.localDir !== sanitizeDownloadKey(record.id)) {
      candidateDirs.push(
        new Directory(Paths.document, DOWNLOADS_ROOT_DIR_NAME, record.localDir),
      );
    }
  }

  for (const dir of candidateDirs) {
    const dirBytes = calculateDirectoryBytes(dir);
    if (dirBytes > 0) {
      return dirBytes;
    }
  }

  if (record.pageFiles.length > 0) {
    let pageSum = 0;
    for (const entry of record.pageFiles) {
      pageSum += getFileSizeBytes(new File(resolvePageUri(record.id, entry)));
    }
    if (pageSum > 0) {
      return pageSum;
    }
  }

  return 0;
}

/**
 * Reconciles SQLite `totalBytes` with actual on-disk file sizes for downloaded
 * chapters (e.g. previously downloaded chapters with `0` bytes recorded, or on
 * explicit user refresh). Returns any records whose stored byte size changed.
 */
export async function reconcileDownloadStorageSizes(
  records: DownloadedChapterRecord[],
  options?: { force?: boolean },
): Promise<DownloadedChapterRecord[]> {
  const force = options?.force === true;
  const updatedRecords: DownloadedChapterRecord[] = [];

  for (const record of records) {
    if (record.status !== 'completed') {
      continue;
    }
    if (!force && record.totalBytes > 0) {
      continue;
    }

    const measuredBytes = calculateChapterStorageBytes(record);
    if (measuredBytes > 0 && measuredBytes !== record.totalBytes) {
      const updated = await updateDownloadProgress(record.id, {
        totalBytes: measuredBytes,
      });
      if (updated) {
        updatedRecords.push(updated);
        emit({ type: 'record_updated', record: updated });
      }
    }
  }

  return updatedRecords;
}

/**
 * Returns the device's available internal storage space in bytes, or `null`
 * if unavailable on the current platform.
 */
export function getDeviceAvailableStorageBytes(): number | null {
  try {
    const available = Paths.availableDiskSpace;
    if (typeof available === 'number' && Number.isFinite(available) && available >= 0) {
      return available;
    }
  } catch {
    // Ignore platform errors
  }
  return null;
}

/**
 * Formats byte totals into human-readable storage strings (e.g. `14.2 MB`, `820 KB`, `1.45 GB`).
 */
export function formatDownloadBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} ${units[unitIndex]}`;
  }
  const decimals = unitIndex >= 3 && value < 10 ? 2 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

/**
 * Checks whether a chapter is downloaded locally and intact on disk.
 * Returns `PageImage[]` pointing to local `file://` URIs so the Reader works
 * 100% offline with zero network requests, or `null` if unavailable locally.
 */
export async function getOfflineChapterPages(
  sourceId: string,
  mangaId: string,
  chapterId: string,
): Promise<PageImage[] | null> {
  const record = await getDownloadedChapter(sourceId, mangaId, chapterId);
  if (
    !record ||
    record.status !== 'completed' ||
    record.pageFiles.length === 0
  ) {
    return null;
  }

  const resolvedUris = record.pageFiles.map((entry) =>
    resolvePageUri(record.id, entry),
  );

  try {
    const firstFile = new File(resolvedUris[0]!);
    if (!firstFile.exists) {
      return null;
    }
  } catch {
    return null;
  }

  return resolvedUris.map((imageUrl, index) => ({
    index,
    imageUrl,
  }));
}

function enqueueIdInMemory(id: string, front = false): void {
  if (activeDownloadId === id) {
    return;
  }
  const existingIdx = pendingQueue.indexOf(id);
  if (existingIdx !== -1) {
    if (front && existingIdx > 0) {
      pendingQueue.splice(existingIdx, 1);
      pendingQueue.unshift(id);
    }
    return;
  }
  if (front) {
    pendingQueue.unshift(id);
  } else {
    pendingQueue.push(id);
  }
}

/**
 * Seeds queued chapter IDs into the in-memory runner (e.g. after store hydration)
 * without triggering duplicate DB writes.
 */
export function seedPendingQueueIds(ids: string[]): void {
  for (const id of ids) {
    vaultLockedIds.delete(id);
    enqueueIdInMemory(id);
  }
  if (!isPausedState && pendingQueue.length > 0) {
    void processQueue();
  }
}

/**
 * Enqueues a single chapter for offline download.
 * If already completed and intact on disk, returns the existing record immediately.
 */
export async function enqueueDownload(
  input: EnqueueDownloadInput,
): Promise<DownloadedChapterRecord> {
  const sourceMangaId = extractSourceMangaId(
    input.sourceId,
    input.sourceMangaId ?? input.mangaId,
  );
  const mangaKey = makeMangaKey(input.sourceId, sourceMangaId);
  const rawChapterId = extractChapterId(mangaKey, input.chapterId);
  const id = makeChapterKey(input.sourceId, sourceMangaId, rawChapterId);

  const existing = await getDownloadById(id);
  if (existing) {
    if (existing.status === 'completed' && existing.pageFiles.length > 0) {
      try {
        const firstUri = resolvePageUri(existing.id, existing.pageFiles[0]!);
        if (new File(firstUri).exists) {
          return existing;
        }
      } catch {
        // Fall through to re-download if local files are missing
      }
    } else if (existing.status === 'downloading') {
      return existing;
    } else if (existing.status === 'queued') {
      vaultLockedIds.delete(id);
      enqueueIdInMemory(id);
      if (!isPausedState) {
        void processQueue();
      }
      return existing;
    }
  }

  cancelledIds.delete(id);
  vaultLockedIds.delete(id);
  const relativeDir = sanitizeDownloadKey(id);

  const saved = await upsertDownloadRecord({
    sourceId: input.sourceId,
    mangaId: mangaKey,
    sourceMangaId,
    chapterId: rawChapterId,
    chapterTitle: input.chapterTitle,
    chapterNumber: input.chapterNumber,
    mangaTitle: input.mangaTitle,
    mangaCoverUrl: input.mangaCoverUrl ?? '',
    isPrivate: input.isPrivate,
    status: 'queued',
    pageCount: 0,
    downloadedPages: 0,
    totalBytes: 0,
    localDir: relativeDir,
    pageFiles: [],
    errorMessage: null,
  });

  emit({ type: 'record_updated', record: saved });
  enqueueIdInMemory(saved.id);
  if (!isPausedState) {
    void processQueue();
  }
  return saved;
}

/**
 * Enqueues multiple chapters in order for offline download.
 */
export async function enqueueDownloads(
  inputs: EnqueueDownloadInput[],
): Promise<DownloadedChapterRecord[]> {
  const results: DownloadedChapterRecord[] = [];
  for (const input of inputs) {
    const record = await enqueueDownload(input);
    results.push(record);
  }
  return results;
}

/**
 * Pauses the download queue immediately, aborting in-flight page transfers and
 * returning the active chapter to `'queued'` so it can resume cleanly.
 */
export function pauseQueue(): void {
  if (isPausedState) {
    return;
  }
  isPausedState = true;
  if (activeAbortController && activeDownloadId) {
    activeAbortReason = 'pause';
    activeAbortController.abort();
  }
  emitQueueState();
}

/**
 * Resumes a paused download queue and restarts processing pending chapters.
 */
export function resumeQueue(): void {
  if (!isPausedState) {
    if (pendingQueue.length > 0 && !isProcessing) {
      void processQueue();
    }
    return;
  }
  isPausedState = false;
  emitQueueState();
  void processQueue();
}

/**
 * Stops any in-flight private chapter download and removes queued private items
 * from RAM when the Private Vault locks. Records remain safely stored in SQLite
 * (`is_private = 1`) and will reload when the Vault is unlocked again.
 */
export function pausePrivateDownloadsOnVaultLock(privateIds: Set<string>): void {
  privateIds.forEach((id) => {
    vaultLockedIds.add(id);
  });
  for (let i = pendingQueue.length - 1; i >= 0; i -= 1) {
    if (privateIds.has(pendingQueue[i]!)) {
      pendingQueue.splice(i, 1);
    }
  }
  if (
    activeDownloadId &&
    (activeDownloadIsPrivate || privateIds.has(activeDownloadId)) &&
    activeAbortController
  ) {
    vaultLockedIds.add(activeDownloadId);
    activeAbortReason = 'vault_lock';
    activeAbortController.abort();
  }
}

/**
 * Cancels an active or queued chapter download (or deletes a completed download),
 * removing both partial/complete files on disk and its SQLite record.
 */
export async function cancelChapterDownload(id: string): Promise<void> {
  cancelledIds.add(id);

  const idx = pendingQueue.indexOf(id);
  if (idx !== -1) {
    pendingQueue.splice(idx, 1);
  }

  const existing = await getDownloadById(id);

  if (activeDownloadId === id && activeAbortController) {
    activeAbortReason = 'cancel';
    activeAbortController.abort();
  }

  await deleteChapterFiles(sanitizeDownloadKey(id));
  if (existing?.localDir && existing.localDir !== sanitizeDownloadKey(id)) {
    await deleteChapterFiles(existing.localDir);
  }

  await deleteDownloadRecord(id);
  emit({ type: 'record_deleted', id });
}

/**
 * Retries a failed (or interrupted) chapter download by resetting its progress
 * and re-enqueuing it in the download runner.
 */
export async function retryDownload(
  id: string,
): Promise<DownloadedChapterRecord | null> {
  const existing = await getDownloadById(id);
  if (!existing) {
    return null;
  }

  cancelledIds.delete(id);
  vaultLockedIds.delete(id);
  const relativeDir = sanitizeDownloadKey(id);

  const updated = await updateDownloadProgress(id, {
    status: 'queued',
    downloadedPages: 0,
    pageCount: 0,
    totalBytes: 0,
    localDir: relativeDir,
    pageFiles: [],
    errorMessage: null,
  });

  if (!updated) {
    return null;
  }

  emit({ type: 'record_updated', record: updated });
  enqueueIdInMemory(updated.id);
  if (!isPausedState) {
    void processQueue();
  }
  return updated;
}

async function downloadSinglePageWithRetry(
  url: string,
  targetFile: File,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<{ uri: string; size: number }> {
  // Reuse already-downloaded non-empty page if resuming a paused chapter
  try {
    if (targetFile.exists) {
      const existingSize = getFileSizeBytes(targetFile);
      if (existingSize > 0) {
        return { uri: targetFile.uri, size: existingSize };
      }
    }
  } catch {
    // Ignore stat errors and download fresh
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal.aborted) {
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      throw err;
    }

    try {
      const downloaded = await File.downloadFileAsync(url, targetFile, {
        headers,
        idempotent: true,
        signal,
      });
      const size = getFileSizeBytes(downloaded) || getFileSizeBytes(targetFile);
      return { uri: downloaded.uri, size };
    } catch (error) {
      lastError = error;
      // Clean up any partial file on failure/abort
      try {
        if (targetFile.exists) {
          targetFile.delete();
        }
      } catch {
        // Ignore cleanup failure
      }

      if (isAbortError(error, signal) || attempt === 1) {
        throw error;
      }

      await sleepWithSignal(PAGE_RETRY_DELAY_MS, signal);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to download page image');
}

async function executeChapterDownload(id: string): Promise<void> {
  if (cancelledIds.has(id)) {
    cancelledIds.delete(id);
    return;
  }

  const record = await getDownloadById(id);
  if (!record || record.status === 'completed') {
    return;
  }

  const controller = new AbortController();
  activeDownloadId = id;
  activeDownloadIsPrivate = record.isPrivate;
  activeAbortController = controller;
  activeAbortReason = null;
  emitQueueState();

  const relativeDir = sanitizeDownloadKey(id);
  const chapterDir = getChapterDownloadDirectory(id);

  try {
    const source = getSourceById(record.sourceId);
    if (!source) {
      throw new Error(`Unknown source: ${record.sourceId}`);
    }

    const startingRecord = await updateDownloadProgress(id, {
      status: 'downloading',
      localDir: relativeDir,
      errorMessage: null,
    });
    if (startingRecord) {
      emit({ type: 'record_updated', record: startingRecord });
    }

    const pages = await source.getPageList(record.chapterId);
    if (controller.signal.aborted || cancelledIds.has(id)) {
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      throw err;
    }

    if (pages.length === 0) {
      throw new Error('No pages found for this chapter.');
    }

    chapterDir.create({ intermediates: true, idempotent: true });

    const withPageCount = await updateDownloadProgress(id, {
      status: 'downloading',
      pageCount: pages.length,
      downloadedPages: 0,
      totalBytes: 0,
      localDir: relativeDir,
      pageFiles: [],
      errorMessage: null,
    });
    if (withPageCount) {
      emit({ type: 'record_updated', record: withPageCount });
    }

    const storedCookie = await getCookieForSource(record.sourceId);
    const pageFileNames: string[] = new Array<string>(pages.length);
    let nextPageIdx = 0;
    let downloadedPages = 0;
    let totalBytes = 0;
    let firstWorkerError: unknown = null;

    const workerCount = Math.min(PAGE_DOWNLOAD_CONCURRENCY, pages.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        if (controller.signal.aborted || firstWorkerError !== null) {
          return;
        }
        const currentIdx = nextPageIdx;
        nextPageIdx += 1;
        if (currentIdx >= pages.length) {
          return;
        }

        const page = pages[currentIdx]!;
        const fileName = buildPageFileName(currentIdx, page.imageUrl);
        const targetFile = new File(chapterDir, fileName);

        const baseHeaders = source.getImageHeaders(page.imageUrl);
        const headers: Record<string, string> = {
          ...baseHeaders,
          ...(page.headers ?? {}),
        };
        if (storedCookie && !headers.Cookie && !headers.cookie) {
          headers.Cookie = storedCookie;
        }

        try {
          const result = await downloadSinglePageWithRetry(
            page.imageUrl,
            targetFile,
            headers,
            controller.signal,
          );
          pageFileNames[currentIdx] = fileName;
          downloadedPages += 1;
          totalBytes += result.size;

          if (!controller.signal.aborted && !cancelledIds.has(id)) {
            const progressed = await updateDownloadProgress(id, {
              status: 'downloading',
              pageCount: pages.length,
              downloadedPages,
              totalBytes,
            });
            if (progressed) {
              emit({ type: 'record_updated', record: progressed });
            }
          }
        } catch (err) {
          if (firstWorkerError === null) {
            firstWorkerError = err;
            controller.abort();
          }
          return;
        }
      }
    });

    await Promise.all(workers);

    if (firstWorkerError !== null) {
      throw firstWorkerError;
    }

    if (controller.signal.aborted || cancelledIds.has(id)) {
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      throw err;
    }

    if (totalBytes <= 0) {
      totalBytes = calculateChapterStorageBytes({
        id,
        localDir: relativeDir,
        pageFiles: pageFileNames,
      });
    }

    const completed = await updateDownloadProgress(id, {
      status: 'completed',
      pageCount: pages.length,
      downloadedPages: pages.length,
      totalBytes,
      localDir: relativeDir,
      pageFiles: pageFileNames,
      errorMessage: null,
      downloadedAt: Date.now(),
    });
    if (completed) {
      emit({ type: 'record_updated', record: completed });
    }
  } catch (error) {
    if (cancelledIds.has(id) || activeAbortReason === 'cancel') {
      cancelledIds.delete(id);
      vaultLockedIds.delete(id);
      await deleteChapterFiles(relativeDir);
      await deleteDownloadRecord(id);
      emit({ type: 'record_deleted', id });
      return;
    }

    if (activeAbortReason === 'vault_lock' || vaultLockedIds.has(id)) {
      vaultLockedIds.delete(id);
      const requeued = await updateDownloadProgress(id, {
        status: 'queued',
        errorMessage: null,
      });
      if (requeued) {
        emit({ type: 'record_updated', record: requeued });
      }
      // Never re-enqueue a vault-locked private chapter into pendingQueue
      return;
    }

    if (activeAbortReason === 'pause' || isAbortError(error, controller.signal)) {
      const requeued = await updateDownloadProgress(id, {
        status: 'queued',
        errorMessage: null,
      });
      if (requeued) {
        emit({ type: 'record_updated', record: requeued });
        if (isPausedState && !vaultLockedIds.has(id)) {
          enqueueIdInMemory(id, true);
        }
      }
      return;
    }

    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Download failed. Tap retry to try again.';

    const failed = await updateDownloadProgress(id, {
      status: 'failed',
      errorMessage: message,
    });
    if (failed) {
      emit({ type: 'record_updated', record: failed });
    }
  } finally {
    if (activeDownloadId === id) {
      activeDownloadId = null;
      activeDownloadIsPrivate = false;
      activeAbortController = null;
      activeAbortReason = null;
      emitQueueState();
    }
  }
}

async function processQueue(): Promise<void> {
  if (isProcessing || isPausedState) {
    return;
  }
  isProcessing = true;
  try {
    while (!isPausedState && pendingQueue.length > 0) {
      const nextId = pendingQueue.shift();
      if (!nextId) {
        continue;
      }
      await executeChapterDownload(nextId);
    }
  } finally {
    isProcessing = false;
  }
}
