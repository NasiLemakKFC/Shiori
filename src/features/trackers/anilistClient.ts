import type {
  TrackerSearchResult,
  TrackerStatus,
  TrackerUpdatePatch,
} from '../../types/tracker';
import {
  getTrackerAuth,
  saveTrackerAuth,
  saveTrackerClientId,
  type StoredTrackerAuth,
} from './tokenStore';

export const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
export const ANILIST_REDIRECT_URI = 'https://anilist.co/api/v2/oauth/pin';
export const ANILIST_CALLBACK_URI = 'http://localhost/shiori-anilist-callback';

export function buildAnilistAuthorizeUrl(clientId: string): string {
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    response_type: 'token',
  });
  return `https://anilist.co/api/v2/oauth/authorize?${params.toString()}`;
}

/**
 * Extracts a clean AniList JWT access token from either a raw JWT string
 * or a full OAuth redirect URL containing `#access_token=...`.
 */
export function extractAnilistToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return '';
  }

  const withoutBearer = trimmed.replace(/^Bearer\s+/i, '').trim();

  // Check URL hash fragment (e.g. https://anilist.co/api/v2/oauth/pin#access_token=...&token_type=Bearer)
  const hashIndex = withoutBearer.indexOf('#');
  if (hashIndex !== -1) {
    const hashParams = new URLSearchParams(withoutBearer.slice(hashIndex + 1));
    const hashToken = hashParams.get('access_token');
    if (hashToken && hashToken.trim().length > 0) {
      return hashToken.trim();
    }
  }

  // Check URL query string (e.g. ?access_token=...)
  const queryIndex = withoutBearer.indexOf('?');
  if (queryIndex !== -1) {
    const queryEnd = hashIndex > queryIndex ? hashIndex : withoutBearer.length;
    const queryParams = new URLSearchParams(
      withoutBearer.slice(queryIndex + 1, queryEnd),
    );
    const queryToken = queryParams.get('access_token');
    if (queryToken && queryToken.trim().length > 0) {
      return queryToken.trim();
    }
  }

  // Check raw fragment/param string (e.g. access_token=eyJ...&token_type=Bearer)
  if (/(?:^|&)access_token=/i.test(withoutBearer)) {
    const directParams = new URLSearchParams(withoutBearer);
    const directToken = directParams.get('access_token');
    if (directToken && directToken.trim().length > 0) {
      return directToken.trim();
    }
  }

  // Fallback regex for any embedded access_token=... segment
  const regexMatch = withoutBearer.match(/(?:^|[#?&])access_token=([^&\s]+)/i);
  if (regexMatch?.[1]) {
    try {
      return decodeURIComponent(regexMatch[1]).trim();
    } catch {
      return regexMatch[1].trim();
    }
  }

  // If the user pasted an HTTP(S) URL without an access_token param, don't treat the URL as a token
  if (/^https?:\/\//i.test(withoutBearer)) {
    return '';
  }

  // Raw JWT token (strip accidental line breaks or spaces from copying)
  return withoutBearer.replace(/\s+/g, '');
}

type AniListMediaListStatus =
  | 'CURRENT'
  | 'COMPLETED'
  | 'PAUSED'
  | 'DROPPED'
  | 'PLANNING'
  | 'REPEATING';

function toAnilistStatus(status: TrackerStatus): AniListMediaListStatus {
  switch (status) {
    case 'reading':
      return 'CURRENT';
    case 'completed':
      return 'COMPLETED';
    case 'on_hold':
      return 'PAUSED';
    case 'dropped':
      return 'DROPPED';
    case 'plan_to_read':
      return 'PLANNING';
  }
}

function fromAnilistStatus(raw?: string | null): TrackerStatus {
  switch (raw) {
    case 'CURRENT':
    case 'REPEATING':
      return 'reading';
    case 'COMPLETED':
      return 'completed';
    case 'PAUSED':
      return 'on_hold';
    case 'DROPPED':
      return 'dropped';
    case 'PLANNING':
      return 'plan_to_read';
    default:
      return 'reading';
  }
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string; status?: number }>;
}

async function anilistGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  explicitToken?: string,
): Promise<T> {
  let token = explicitToken;
  if (!token) {
    const auth = await getTrackerAuth('anilist');
    if (!auth) {
      throw new Error('AniList is not connected.');
    }
    token = auth.accessToken;
  }

  const response = await fetch(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = (await response.json().catch(() => null)) as GraphQLResponse<T> | null;
  if (!response.ok || json?.errors?.length) {
    const message =
      json?.errors?.map((e) => e.message).join('; ') ||
      `AniList request failed (${response.status})`;
    throw new Error(message);
  }

  if (!json?.data) {
    throw new Error('AniList returned an empty response.');
  }
  return json.data;
}

interface ViewerData {
  Viewer: {
    id: number;
    name: string;
    avatar?: { medium?: string | null } | null;
  } | null;
}

export async function verifyAndStoreAnilistToken(
  accessToken: string,
  clientId?: string,
): Promise<StoredTrackerAuth> {
  const cleanedToken = extractAnilistToken(accessToken);
  if (!cleanedToken) {
    throw new Error(
      'Could not find an AniList access token. Paste the token from the PIN page or the full #access_token=... URL.',
    );
  }

  const data = await anilistGraphql<ViewerData>(
    `query {
      Viewer {
        id
        name
        avatar {
          medium
        }
      }
    }`,
    {},
    cleanedToken,
  );

  if (!data.Viewer) {
    throw new Error('Could not verify AniList account.');
  }

  const trimmedClientId = clientId?.trim();
  const stored: StoredTrackerAuth = {
    accessToken: cleanedToken,
    clientId: trimmedClientId || undefined,
    username: data.Viewer.name,
    userId: String(data.Viewer.id),
    avatarUrl: data.Viewer.avatar?.medium ?? undefined,
    expiresAt: null,
  };

  await saveTrackerAuth('anilist', stored);
  if (trimmedClientId) {
    await saveTrackerClientId('anilist', trimmedClientId);
  }

  return stored;
}

interface AniListMediaItem {
  id: number;
  title?: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  } | null;
  coverImage?: {
    large?: string | null;
    medium?: string | null;
  } | null;
  chapters?: number | null;
  status?: string | null;
  format?: string | null;
  averageScore?: number | null;
  siteUrl?: string | null;
  mediaListEntry?: {
    id: number;
    status?: string | null;
    progress?: number | null;
    score?: number | null;
    private?: boolean | null;
  } | null;
}

interface SearchData {
  Page: {
    media: AniListMediaItem[];
  } | null;
}

function mapMediaToSearchResult(item: AniListMediaItem): TrackerSearchResult {
  const title =
    item.title?.english ||
    item.title?.romaji ||
    item.title?.native ||
    `Manga #${item.id}`;
  const altTitles = [item.title?.english, item.title?.romaji, item.title?.native].filter(
    (t): t is string => Boolean(t && t !== title),
  );

  return {
    trackerId: 'anilist',
    remoteId: item.id,
    title,
    altTitles,
    coverUrl: item.coverImage?.large || item.coverImage?.medium || undefined,
    totalChapters:
      typeof item.chapters === 'number' && item.chapters > 0
        ? item.chapters
        : null,
    mediaType: item.format ?? undefined,
    publishingStatus: item.status?.replace(/_/g, ' '),
    score:
      typeof item.averageScore === 'number'
        ? Number((item.averageScore / 10).toFixed(1))
        : null,
    siteUrl: item.siteUrl || `https://anilist.co/manga/${item.id}`,
    existingEntry: item.mediaListEntry
      ? {
          status: fromAnilistStatus(item.mediaListEntry.status),
          lastChapterRead: item.mediaListEntry.progress ?? 0,
          score: item.mediaListEntry.score ?? 0,
          isPrivateEntry: Boolean(item.mediaListEntry.private),
        }
      : null,
  };
}

export async function searchAnilistManga(
  query: string,
): Promise<TrackerSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const data = await anilistGraphql<SearchData>(
    `query ($search: String!) {
      Page(page: 1, perPage: 15) {
        media(search: $search, type: MANGA) {
          id
          title {
            english
            romaji
            native
          }
          coverImage {
            large
            medium
          }
          chapters
          status
          format
          averageScore
          siteUrl
          mediaListEntry {
            id
            status
            progress
            score(format: POINT_10)
            private
          }
        }
      }
    }`,
    { search: trimmed },
  );

  return (data.Page?.media ?? []).map(mapMediaToSearchResult);
}

interface MediaEntryData {
  Media: AniListMediaItem | null;
}

export async function fetchAnilistMangaEntry(remoteId: number): Promise<{
  title: string;
  totalChapters: number;
  status: TrackerStatus;
  lastChapterRead: number;
  score: number;
  isPrivateEntry: boolean;
  siteUrl: string;
  hasExistingEntry: boolean;
}> {
  const data = await anilistGraphql<MediaEntryData>(
    `query ($id: Int!) {
      Media(id: $id, type: MANGA) {
        id
        title {
          english
          romaji
          native
        }
        chapters
        siteUrl
        mediaListEntry {
          id
          status
          progress
          score(format: POINT_10)
          private
        }
      }
    }`,
    { id: remoteId },
  );

  const item = data.Media;
  if (!item) {
    throw new Error('Manga not found on AniList.');
  }

  const title =
    item.title?.english ||
    item.title?.romaji ||
    item.title?.native ||
    `Manga #${remoteId}`;

  return {
    title,
    totalChapters:
      typeof item.chapters === 'number' && item.chapters > 0
        ? item.chapters
        : 0,
    status: fromAnilistStatus(item.mediaListEntry?.status),
    lastChapterRead: item.mediaListEntry?.progress ?? 0,
    score: item.mediaListEntry?.score ?? 0,
    isPrivateEntry: Boolean(item.mediaListEntry?.private),
    siteUrl: item.siteUrl || `https://anilist.co/manga/${remoteId}`,
    hasExistingEntry: Boolean(item.mediaListEntry),
  };
}

interface SaveMediaListEntryData {
  SaveMediaListEntry: {
    id: number;
    status: string;
    progress: number;
    score: number;
    private: boolean;
  } | null;
}

export async function updateAnilistMangaEntry(
  remoteId: number,
  patch: TrackerUpdatePatch,
): Promise<{
  status: TrackerStatus;
  lastChapterRead: number;
  score: number;
  isPrivateEntry: boolean;
}> {
  const variables: Record<string, unknown> = {
    mediaId: remoteId,
  };
  if (patch.status !== undefined) {
    variables.status = toAnilistStatus(patch.status);
  }
  if (patch.lastChapterRead !== undefined) {
    variables.progress = Math.max(0, Math.floor(patch.lastChapterRead));
  }
  if (patch.score !== undefined) {
    variables.scoreRaw = Math.max(0, Math.min(100, Math.round(patch.score * 10)));
  }
  if (patch.isPrivateEntry !== undefined) {
    variables.private = patch.isPrivateEntry;
  }

  const data = await anilistGraphql<SaveMediaListEntryData>(
    `mutation (
      $mediaId: Int!
      $status: MediaListStatus
      $progress: Int
      $scoreRaw: Int
      $private: Boolean
    ) {
      SaveMediaListEntry(
        mediaId: $mediaId
        status: $status
        progress: $progress
        scoreRaw: $scoreRaw
        private: $private
      ) {
        id
        status
        progress
        score(format: POINT_10)
        private
      }
    }`,
    variables,
  );

  const saved = data.SaveMediaListEntry;
  if (!saved) {
    throw new Error('Failed to save AniList list entry.');
  }

  return {
    status: fromAnilistStatus(saved.status),
    lastChapterRead: saved.progress ?? 0,
    score: saved.score ?? 0,
    isPrivateEntry: Boolean(saved.private),
  };
}
