import type {
  TrackerSearchResult,
  TrackerStatus,
  TrackerUpdatePatch,
} from '../../types/tracker';
import {
  getSavedTrackerClientId,
  getTrackerAuth,
  saveTrackerAuth,
  saveTrackerClientId,
  type StoredTrackerAuth,
} from './tokenStore';

export const MAL_REDIRECT_URI = 'http://localhost/shiori-mal-callback';
export const MAL_API_BASE = 'https://api.myanimelist.net/v2';
const MAL_OAUTH_AUTHORIZE_URL = 'https://myanimelist.net/v1/oauth2/authorize';
const MAL_OAUTH_TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token';

const PKCE_CHARSET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~-';

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } })
    .crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

export function generateMalCodeVerifier(length = 64): string {
  const clamped = Math.max(43, Math.min(128, length));
  const bytes = randomBytes(clamped);
  let out = '';
  for (let i = 0; i < clamped; i += 1) {
    out += PKCE_CHARSET[bytes[i] % PKCE_CHARSET.length];
  }
  return out;
}

export function buildMalAuthorizeUrl(
  clientId: string,
  codeVerifier: string,
  state: string,
): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId.trim(),
    code_challenge: codeVerifier,
    code_challenge_method: 'plain',
    redirect_uri: MAL_REDIRECT_URI,
    state,
  });
  return `${MAL_OAUTH_AUTHORIZE_URL}?${params.toString()}`;
}

interface MalTokenResponse {
  token_type: string;
  expires_in: number;
  access_token: string;
  refresh_token?: string;
}

interface MalUserResponse {
  id: number;
  name: string;
  picture?: string;
}

interface MalMyListStatus {
  status?: string;
  score?: number;
  num_chapters_read?: number;
}

interface MalMangaNode {
  id: number;
  title: string;
  main_picture?: {
    medium?: string;
    large?: string;
  };
  alternative_titles?: {
    synonyms?: string[];
    en?: string;
    ja?: string;
  };
  num_chapters?: number;
  status?: string;
  media_type?: string;
  mean?: number;
  my_list_status?: MalMyListStatus;
}

interface MalSearchResponse {
  data?: Array<{ node: MalMangaNode }>;
}

function mapMalStatus(raw: string | undefined): TrackerStatus {
  switch (raw) {
    case 'reading':
    case 'completed':
    case 'on_hold':
    case 'dropped':
    case 'plan_to_read':
      return raw;
    default:
      return 'reading';
  }
}

function encodeFormBody(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join('&');
}

async function fetchMalMe(accessToken: string): Promise<MalUserResponse> {
  const response = await fetch(`${MAL_API_BASE}/users/@me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `Failed to fetch MyAnimeList profile (${response.status}): ${body || response.statusText}`,
    );
  }
  return (await response.json()) as MalUserResponse;
}

export async function exchangeMalCode(
  clientId: string,
  code: string,
  codeVerifier: string,
): Promise<StoredTrackerAuth> {
  const trimmedClientId = clientId.trim();
  const body = encodeFormBody({
    client_id: trimmedClientId,
    code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: MAL_REDIRECT_URI,
  });

  const response = await fetch(MAL_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `MyAnimeList sign-in failed (${response.status}): ${text || response.statusText}`,
    );
  }

  const tokenData = (await response.json()) as MalTokenResponse;
  const user = await fetchMalMe(tokenData.access_token);
  const expiresAt = Date.now() + (tokenData.expires_in ?? 3600) * 1000;

  const stored: StoredTrackerAuth = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt,
    clientId: trimmedClientId,
    username: user.name,
    userId: String(user.id),
    avatarUrl: user.picture,
  };

  await Promise.all([
    saveTrackerAuth('mal', stored),
    saveTrackerClientId('mal', trimmedClientId),
  ]);

  return stored;
}

async function refreshMalToken(
  auth: StoredTrackerAuth,
): Promise<StoredTrackerAuth> {
  const clientId = auth.clientId || (await getSavedTrackerClientId('mal'));
  if (!clientId || !auth.refreshToken) {
    throw new Error(
      'MyAnimeList session expired. Please reconnect your MyAnimeList account in More > Tracking.',
    );
  }

  const body = encodeFormBody({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: auth.refreshToken,
  });

  const response = await fetch(MAL_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
  });

  if (!response.ok) {
    throw new Error(
      'MyAnimeList session expired and refresh failed. Please reconnect in More > Tracking.',
    );
  }

  const tokenData = (await response.json()) as MalTokenResponse;
  const updated: StoredTrackerAuth = {
    ...auth,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
    clientId,
  };

  await saveTrackerAuth('mal', updated);
  return updated;
}

export async function getValidMalAccessToken(): Promise<string> {
  const auth = await getTrackerAuth('mal');
  if (!auth) {
    throw new Error('MyAnimeList is not connected.');
  }

  const expiresSoon =
    typeof auth.expiresAt === 'number' && auth.expiresAt - Date.now() <= 60_000;

  if (expiresSoon) {
    const refreshed = await refreshMalToken(auth);
    return refreshed.accessToken;
  }

  return auth.accessToken;
}

async function malAuthorizedFetch(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  let token = await getValidMalAccessToken();
  let response = await fetch(`${MAL_API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401) {
    const auth = await getTrackerAuth('mal');
    if (auth?.refreshToken) {
      const refreshed = await refreshMalToken(auth);
      token = refreshed.accessToken;
      response = await fetch(`${MAL_API_BASE}${path}`, {
        ...init,
        headers: {
          ...(init?.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
    }
  }

  return response;
}

function mapMalNodeToSearchResult(node: MalMangaNode): TrackerSearchResult {
  const altTitles: string[] = [];
  if (node.alternative_titles?.en) altTitles.push(node.alternative_titles.en);
  if (node.alternative_titles?.ja) altTitles.push(node.alternative_titles.ja);
  if (Array.isArray(node.alternative_titles?.synonyms)) {
    altTitles.push(...node.alternative_titles.synonyms);
  }

  return {
    trackerId: 'mal',
    remoteId: node.id,
    title: node.title,
    altTitles: altTitles.filter((t) => t && t !== node.title),
    coverUrl: node.main_picture?.large || node.main_picture?.medium,
    totalChapters:
      typeof node.num_chapters === 'number' && node.num_chapters > 0
        ? node.num_chapters
        : null,
    mediaType: node.media_type?.toUpperCase(),
    publishingStatus: node.status?.replace(/_/g, ' '),
    score: typeof node.mean === 'number' ? node.mean : null,
    siteUrl: `https://myanimelist.net/manga/${node.id}`,
    existingEntry: node.my_list_status?.status
      ? {
          status: mapMalStatus(node.my_list_status.status),
          lastChapterRead: node.my_list_status.num_chapters_read ?? 0,
          score: node.my_list_status.score ?? 0,
          isPrivateEntry: false,
        }
      : null,
  };
}

export async function searchMalManga(
  query: string,
): Promise<TrackerSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const params = new URLSearchParams({
    q: trimmed,
    limit: '15',
    fields:
      'id,title,main_picture,alternative_titles,num_chapters,status,media_type,mean,my_list_status',
  });

  const response = await malAuthorizedFetch(`/manga?${params.toString()}`);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `MyAnimeList search failed (${response.status}): ${text || response.statusText}`,
    );
  }

  const json = (await response.json()) as MalSearchResponse;
  return (json.data ?? []).map((entry) => mapMalNodeToSearchResult(entry.node));
}

export async function fetchMalMangaEntry(remoteId: number): Promise<{
  title: string;
  totalChapters: number;
  status: TrackerStatus;
  lastChapterRead: number;
  score: number;
  siteUrl: string;
  hasExistingEntry: boolean;
}> {
  const params = new URLSearchParams({
    fields: 'id,title,num_chapters,my_list_status',
  });
  const response = await malAuthorizedFetch(
    `/manga/${remoteId}?${params.toString()}`,
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `MyAnimeList entry fetch failed (${response.status}): ${text || response.statusText}`,
    );
  }

  const node = (await response.json()) as MalMangaNode;
  const hasExisting = Boolean(node.my_list_status?.status);
  return {
    title: node.title,
    totalChapters:
      typeof node.num_chapters === 'number' && node.num_chapters > 0
        ? node.num_chapters
        : 0,
    status: mapMalStatus(node.my_list_status?.status),
    lastChapterRead: node.my_list_status?.num_chapters_read ?? 0,
    score: node.my_list_status?.score ?? 0,
    siteUrl: `https://myanimelist.net/manga/${node.id}`,
    hasExistingEntry: hasExisting,
  };
}

export async function updateMalMangaEntry(
  remoteId: number,
  patch: TrackerUpdatePatch,
): Promise<{
  status: TrackerStatus;
  lastChapterRead: number;
  score: number;
}> {
  const fields: Record<string, string> = {};
  if (patch.status !== undefined) {
    fields.status = patch.status;
  }
  if (patch.lastChapterRead !== undefined) {
    fields.num_chapters_read = String(
      Math.max(0, Math.floor(patch.lastChapterRead)),
    );
  }
  if (patch.score !== undefined) {
    fields.score = String(
      Math.max(0, Math.min(10, Math.round(patch.score))),
    );
  }

  const response = await malAuthorizedFetch(
    `/manga/${remoteId}/my_list_status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: encodeFormBody(fields),
    },
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `MyAnimeList update failed (${response.status}): ${text || response.statusText}`,
    );
  }

  const updated = (await response.json()) as MalMyListStatus;
  return {
    status: mapMalStatus(updated.status ?? patch.status),
    lastChapterRead:
      updated.num_chapters_read ??
      Math.max(0, Math.floor(patch.lastChapterRead ?? 0)),
    score: updated.score ?? Math.round(patch.score ?? 0),
  };
}
