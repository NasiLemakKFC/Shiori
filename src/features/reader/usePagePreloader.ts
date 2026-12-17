import { useCallback, useEffect, useRef } from 'react';
import { Image } from 'expo-image';
import type { PageImage } from '../../types/manga';
import { isDefinitelyStaticImageUrl } from './readerMemory';

const MIN_PRELOAD_COUNT = 1;
const MAX_PRELOAD_COUNT = 2;
const DEFAULT_PRELOAD_COUNT = 2;
const MAX_TRACKED_URLS = 600;

export interface UsePagePreloaderOptions {
  /** Ordered list of pages in the active chapter */
  pages: readonly PageImage[];
  /** Current 0-based visible page index */
  currentIndex: number;
  /** Optional shared HTTP headers (merged with per-page headers) */
  headers?: Record<string, string>;
  /** Pages ahead to prefetch (defaults to 4, clamped to 3..5) */
  preloadCount?: number;
  /** Disable prefetching when false (defaults to true) */
  enabled?: boolean;
}

export interface UsePagePreloaderResult {
  /** Clear the in-memory deduplication set (e.g. after cache eviction) */
  clearPrefetchCache: () => void;
}

function clampPreloadCount(count: number | undefined): number {
  if (typeof count !== 'number' || Number.isNaN(count)) {
    return DEFAULT_PRELOAD_COUNT;
  }
  return Math.max(MIN_PRELOAD_COUNT, Math.min(MAX_PRELOAD_COUNT, Math.round(count)));
}

function mergeHeaders(
  base?: Record<string, string>,
  override?: Record<string, string>
): Record<string, string> | undefined {
  if (!base && !override) {
    return undefined;
  }
  if (!override) {
    return base;
  }
  if (!base) {
    return override;
  }
  return { ...base, ...override };
}

function serializeHeaders(headers?: Record<string, string>): string {
  if (!headers) {
    return '';
  }
  const keys = Object.keys(headers).sort();
  if (keys.length === 0) {
    return '';
  }
  return keys.map((k) => `${k}:${headers[k] ?? ''}`).join('\n');
}

/**
 * Proactively prefetches the next 3–5 chapter pages into expo-image's
 * disk cache ahead of the user's current reading position without decoding
 * full bitmaps or animated GIF/WebP frames into RAM prematurely.
 */
export function usePagePreloader({
  pages,
  currentIndex,
  headers,
  preloadCount = DEFAULT_PRELOAD_COUNT,
  enabled = true,
}: UsePagePreloaderOptions): UsePagePreloaderResult {
  const prefetchedUrlsRef = useRef<Set<string>>(new Set());

  const clearPrefetchCache = useCallback(() => {
    prefetchedUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    if (!enabled || pages.length === 0) {
      return;
    }

    const count = clampPreloadCount(preloadCount);
    const startIndex = Math.max(0, currentIndex + 1);
    const endIndex = Math.min(pages.length, startIndex + count);

    if (startIndex >= endIndex) {
      return;
    }

    // Prevent unbounded growth across long multi-chapter reading sessions
    if (prefetchedUrlsRef.current.size > MAX_TRACKED_URLS) {
      prefetchedUrlsRef.current.clear();
    }

    // Group un-prefetched URLs by their effective HTTP header map
    const batches = new Map<
      string,
      { urls: string[]; headers?: Record<string, string> }
    >();

    for (let i = startIndex; i < endIndex; i++) {
      const page = pages[i];
      if (!page?.imageUrl) {
        continue;
      }

      const url = page.imageUrl;
      if (prefetchedUrlsRef.current.has(url)) {
        continue;
      }

      // Only prefetch confirmed static formats (.jpg/.jpeg/.png/.bmp).
      // SDWebImagePrefetcher decodes images in the background even with cachePolicy: 'disk',
      // so prefetching .gif/.apng/.webp/extensionless URLs can OOM iOS off-screen.
      if (!isDefinitelyStaticImageUrl(url)) {
        continue;
      }

      prefetchedUrlsRef.current.add(url);

      const effectiveHeaders = mergeHeaders(headers, page.headers);
      const headerKey = serializeHeaders(effectiveHeaders);
      const existing = batches.get(headerKey);
      if (existing) {
        existing.urls.push(url);
      } else {
        batches.set(headerKey, { urls: [url], headers: effectiveHeaders });
      }
    }

    if (batches.size === 0) {
      return;
    }

    let cancelled = false;

    batches.forEach(({ urls, headers: batchHeaders }) => {
      const options = batchHeaders
        ? { cachePolicy: 'disk' as const, headers: batchHeaders }
        : { cachePolicy: 'disk' as const };

      void Image.prefetch(urls, options)
        .then((succeeded) => {
          if (!succeeded && !cancelled) {
            // Allow future scroll events to retry failed prefetches
            for (const url of urls) {
              prefetchedUrlsRef.current.delete(url);
            }
          }
        })
        .catch(() => {
          if (!cancelled) {
            for (const url of urls) {
              prefetchedUrlsRef.current.delete(url);
            }
          }
        });
    });

    return () => {
      cancelled = true;
    };
  }, [pages, currentIndex, headers, preloadCount, enabled]);

  return { clearPrefetchCache };
}
