import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { Image } from 'expo-image';

/**
 * Bounded iOS SDWebImage memory cache limits.
 * By default expo-image / SDWebImage sets maxMemoryCost = 0 and maxMemoryCount = 0
 * (unbounded), which allows decoded webtoon strips and animated GIF/WebP frames
 * to accumulate until iOS Jetsam terminates the app with an OOM crash.
 */
const IOS_MAX_MEMORY_COST_BYTES = 96 * 1024 * 1024; // 96 MB
const IOS_MAX_MEMORY_COUNT = 24;
const IOS_MAX_DISK_SIZE_BYTES = 512 * 1024 * 1024; // 512 MB

const MAX_KNOWN_ANIMATED_URLS = 300;
const CLEAR_MEMORY_THROTTLE_MS = 1000;

const ANIMATED_URL_PATTERN = /\.(gif|apng)(?:[?#]|$)/i;
const STATIC_IMAGE_URL_PATTERN = /\.(jpe?g|png|bmp)(?:[?#]|$)/i;

let cacheConfigured = false;
let lastMemoryClearAt = 0;

/**
 * Tracks URLs that were confirmed animated at runtime (e.g. animated WebP or
 * extensionless CDN GIFs reported via `onLoad` `event.source.isAnimated`).
 */
const knownAnimatedUrls = new Set<string>();

export function isLikelyAnimatedImageUrl(url: string | undefined | null): boolean {
  if (!url) {
    return false;
  }
  if (knownAnimatedUrls.has(url)) {
    return true;
  }
  return ANIMATED_URL_PATTERN.test(url);
}

/**
 * Returns true only for raster formats that cannot be animated (JPEG/PNG/BMP)
 * and have never been reported animated at runtime. Used to gate iOS
 * `enforceEarlyResizing` so animated GIF/WebP/APNG/extensionless URLs are
 * never flattened into static thumbnails by SDWebImage's thumbnail decoder.
 */
export function isDefinitelyStaticImageUrl(
  url: string | undefined | null
): boolean {
  if (!url || knownAnimatedUrls.has(url)) {
    return false;
  }
  return STATIC_IMAGE_URL_PATTERN.test(url);
}

export function markAnimatedImageUrl(url: string | undefined | null): void {
  if (!url) {
    return;
  }
  if (
    knownAnimatedUrls.size >= MAX_KNOWN_ANIMATED_URLS &&
    !knownAnimatedUrls.has(url)
  ) {
    const oldest = knownAnimatedUrls.values().next().value;
    if (oldest !== undefined) {
      knownAnimatedUrls.delete(oldest);
    }
  }
  knownAnimatedUrls.add(url);
}

/**
 * Configures bounded SDWebImage cache limits on iOS once per app session.
 */
export function configureReaderImageCache(): void {
  if (cacheConfigured) {
    return;
  }
  cacheConfigured = true;
  if (Platform.OS === 'ios' && typeof Image.configureCache === 'function') {
    try {
      Image.configureCache({
        maxMemoryCost: IOS_MAX_MEMORY_COST_BYTES,
        maxMemoryCount: IOS_MAX_MEMORY_COUNT,
        maxDiskSize: IOS_MAX_DISK_SIZE_BYTES,
      });
    } catch {
      // Ignore if native module is unavailable (e.g. web/tests)
    }
  }
}

/**
 * Releases decoded bitmaps from expo-image's in-memory cache.
 * Throttled briefly unless `force` is true so rapid transitions don't spam native calls.
 */
export function clearReaderImageMemoryCache(force = false): void {
  const now = Date.now();
  if (!force && now - lastMemoryClearAt < CLEAR_MEMORY_THROTTLE_MS) {
    return;
  }
  lastMemoryClearAt = now;
  if (typeof Image.clearMemoryCache === 'function') {
    void Image.clearMemoryCache().catch(() => {});
  }
}

/**
 * Manages reader image RAM lifecycle:
 * - Caps iOS SDWebImage memory cache on mount
 * - Tracks `isAppActive` so animated panels pause when the app is inactive/backgrounded
 * - Clears decoded image memory cache on chapter switches, backgrounding,
 *   iOS `memoryWarning` events, and reader unmount
 */
export function useReaderMemoryGuard(
  chapterId: string,
  onMemoryCleanup?: () => void
): boolean {
  const [isAppActive, setIsAppActive] = useState<boolean>(
    () => AppState.currentState === 'active'
  );
  const lastChapterIdRef = useRef<string>(chapterId);
  const onMemoryCleanupRef = useRef(onMemoryCleanup);
  onMemoryCleanupRef.current = onMemoryCleanup;

  // Configure bounded iOS image cache on mount and flush memory cache on unmount
  useEffect(() => {
    configureReaderImageCache();
    return () => {
      clearReaderImageMemoryCache(true);
    };
  }, []);

  // Flush decoded bitmaps when moving to a different chapter
  useEffect(() => {
    if (lastChapterIdRef.current !== chapterId) {
      lastChapterIdRef.current = chapterId;
      clearReaderImageMemoryCache();
    }
  }, [chapterId]);

  // Pause animations when inactive/backgrounded and flush RAM on background / iOS memoryWarning
  useEffect(() => {
    const handleAppStateChange = (nextState: AppStateStatus) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (nextState === 'background') {
        clearReaderImageMemoryCache(true);
        onMemoryCleanupRef.current?.();
      }
    };

    const appStateSub = AppState.addEventListener('change', handleAppStateChange);
    const memorySub = AppState.addEventListener('memoryWarning', () => {
      clearReaderImageMemoryCache(true);
      onMemoryCleanupRef.current?.();
    });

    return () => {
      appStateSub.remove();
      memorySub.remove();
    };
  }, []);

  return isAppActive;
}
