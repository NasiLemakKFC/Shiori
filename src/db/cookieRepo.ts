import type { SourceCookieEntry } from '../types/manga';
import { getDb } from './client';

interface SourceCookieRow {
  source_id: string;
  cookie: string;
  user_agent: string | null;
  updated_at: number;
  expires_at: number | null;
}

function mapCookieRow(row: SourceCookieRow): SourceCookieEntry {
  return {
    sourceId: row.source_id,
    cookie: row.cookie,
    userAgent: row.user_agent ?? undefined,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at ?? undefined,
  };
}

/**
 * Retrieves stored cookies for a source (returning `null` if absent or expired).
 */
export async function getCookies(
  sourceId: string,
): Promise<SourceCookieEntry | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<SourceCookieRow>(
    'SELECT * FROM source_cookies WHERE source_id = ? LIMIT 1',
    [sourceId],
  );
  if (!row) {
    return null;
  }
  if (row.expires_at !== null && row.expires_at <= Date.now()) {
    await db.runAsync('DELETE FROM source_cookies WHERE source_id = ?', [
      sourceId,
    ]);
    return null;
  }
  return mapCookieRow(row);
}

/**
 * Convenience helper returning just the raw Cookie header string for a source,
 * ready to wire directly into `setCookieProvider` in `src/sources/http.ts`.
 */
export async function getCookieHeader(sourceId: string): Promise<string | null> {
  const entry = await getCookies(sourceId);
  return entry?.cookie ?? null;
}

/**
 * Persists a Cloudflare/session cookie string and optional User-Agent for a source.
 */
export async function saveCookies(
  sourceId: string,
  cookieString: string,
  userAgent?: string,
  expiresAt?: number,
): Promise<SourceCookieEntry> {
  const db = await getDb();
  const updatedAt = Date.now();
  await db.runAsync(
    `INSERT INTO source_cookies (source_id, cookie, user_agent, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       cookie = excluded.cookie,
       user_agent = COALESCE(excluded.user_agent, source_cookies.user_agent),
       updated_at = excluded.updated_at,
       expires_at = excluded.expires_at`,
    [
      sourceId,
      cookieString,
      userAgent ?? null,
      updatedAt,
      expiresAt ?? null,
    ],
  );

  return {
    sourceId,
    cookie: cookieString,
    userAgent,
    updatedAt,
    expiresAt,
  };
}

/**
 * Clears stored cookies for a source.
 */
export async function clearCookies(sourceId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM source_cookies WHERE source_id = ?', [
    sourceId,
  ]);
}

/**
 * Lists all non-expired stored source cookie entries.
 */
export async function getAllCookies(): Promise<SourceCookieEntry[]> {
  const db = await getDb();
  const now = Date.now();
  const rows = await db.getAllAsync<SourceCookieRow>(
    `SELECT * FROM source_cookies
     WHERE expires_at IS NULL OR expires_at > ?
     ORDER BY updated_at DESC`,
    [now],
  );
  return rows.map(mapCookieRow);
}
