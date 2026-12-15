export type TrackerId = 'mal' | 'anilist';

export type TrackerStatus =
  | 'reading'
  | 'completed'
  | 'on_hold'
  | 'dropped'
  | 'plan_to_read';

export interface TrackerAccount {
  trackerId: TrackerId;
  connected: boolean;
  username?: string;
  userId?: string;
  avatarUrl?: string;
  expiresAt?: number | null;
}

export interface TrackerSearchResult {
  trackerId: TrackerId;
  remoteId: number;
  title: string;
  altTitles?: string[];
  coverUrl?: string;
  totalChapters: number | null;
  mediaType?: string;
  publishingStatus?: string;
  score?: number | null;
  siteUrl?: string;
  existingEntry?: {
    status: TrackerStatus;
    lastChapterRead: number;
    score: number;
    isPrivateEntry: boolean;
  } | null;
}

export interface MangaTrackRecord {
  id: string;
  mangaKey: string;
  trackerId: TrackerId;
  remoteId: number;
  title: string;
  remoteUrl: string;
  status: TrackerStatus;
  lastChapterRead: number;
  totalChapters: number;
  score: number;
  isPrivateEntry: boolean;
  pendingSync: boolean;
  lastSyncedAt: number | null;
  updatedAt: number;
}

export interface TrackerUpdatePatch {
  status?: TrackerStatus;
  lastChapterRead?: number;
  score?: number;
  isPrivateEntry?: boolean;
}
