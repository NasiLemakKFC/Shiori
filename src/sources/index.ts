export {
  CloudflareRequiredError,
  SourceError,
  type MangaSource,
} from './types';

export {
  MOBILE_USER_AGENT,
  decodeHtmlEntities,
  getCookieForSource,
  isCloudflareChallengeBody,
  normalizeStatus,
  parseChapterNumber,
  parseDateToMs,
  resolveUrl,
  setCookieProvider,
  sourceFetch,
  sourceFetchJson,
  sourceFetchText,
  stripHtml,
  type CookieProvider,
  type SourceFetchOptions,
} from './http';

export { asuraScansSource } from './asurascans';
export { mangaDistrictSource } from './mangadistrict';
export { mangaForFreeSource } from './mangaforfree';
export { mangaKakalotSource } from './mangakakalot';
export { mgekoSource } from './mgeko';
export { omegaScansSource } from './omegascans';

export {
  SOURCES,
  getAllSources,
  getSourceById,
  globalSearch,
  type GlobalSearchSourceResult,
} from './registry';
