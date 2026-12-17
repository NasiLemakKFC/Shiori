import type { SourceManga } from '../types/manga';
import { asuraScansSource } from './asurascans';
import { mangaDistrictSource } from './mangadistrict';
import { mangaForFreeSource } from './mangaforfree';
import { mangaKakalotSource } from './mangakakalot';
import { mgekoSource } from './mgeko';
import { omegaScansSource } from './omegascans';
import { CloudflareRequiredError, type MangaSource } from './types';

/**
 * All registered manga sources in Shiori.
 */
export const SOURCES: readonly MangaSource[] = [
  asuraScansSource,
  omegaScansSource,
  mgekoSource,
  mangaDistrictSource,
  mangaKakalotSource,
  mangaForFreeSource,
] as const;

const SOURCE_MAP = new Map<string, MangaSource>(
  SOURCES.map((source) => [source.id, source])
);

/**
 * Looks up a registered source by its unique slug ID.
 */
export function getSourceById(id: string): MangaSource | undefined {
  return SOURCE_MAP.get(id);
}

/**
 * Returns a fresh shallow array of all registered manga sources.
 */
export function getAllSources(): MangaSource[] {
  return [...SOURCES];
}

export interface GlobalSearchSourceResult {
  sourceId: string;
  sourceName: string;
  items: SourceManga[];
  hasNextPage: boolean;
  page: number;
  error?: string;
  requiresCloudflare?: boolean;
  challengeUrl?: string;
}

/**
 * Runs a search query across all registered sources in parallel using
 * `Promise.allSettled` so one slow or failing source never breaks the others.
 */
export async function globalSearch(
  query: string,
  page = 1
): Promise<GlobalSearchSourceResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return SOURCES.map((source) => ({
      sourceId: source.id,
      sourceName: source.name,
      items: [],
      hasNextPage: false,
      page,
    }));
  }

  const settled = await Promise.allSettled(
    SOURCES.map((source) => source.search(trimmed, page))
  );

  return settled.map((result, index): GlobalSearchSourceResult => {
    const source = SOURCES[index];
    if (result.status === 'fulfilled') {
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: result.value.items,
        hasNextPage: result.value.hasNextPage,
        page: result.value.page,
      };
    }

    const reason = result.reason;
    if (reason instanceof CloudflareRequiredError) {
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: [],
        hasNextPage: false,
        page,
        error: reason.message,
        requiresCloudflare: true,
        challengeUrl: reason.challengeUrl,
      };
    }

    return {
      sourceId: source.id,
      sourceName: source.name,
      items: [],
      hasNextPage: false,
      page,
      error:
        reason instanceof Error ? reason.message : 'Failed to search source',
    };
  });
}
