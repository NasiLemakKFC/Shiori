import { getDb } from './client';

interface SettingRow {
  key: string;
  value: string;
  updated_at: number;
}

/**
 * Reads a JSON-encoded setting from `app_settings`, returning `fallback` if
 * not set or if stored JSON cannot be parsed.
 */
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb();
  const row = await db.getFirstAsync<SettingRow>(
    'SELECT key, value, updated_at FROM app_settings WHERE key = ? LIMIT 1',
    [key],
  );
  if (!row) {
    return fallback;
  }
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Writes a JSON-serializable setting into `app_settings`.
 */
export async function setSetting<T>(key: string, value: T): Promise<void> {
  const db = await getDb();
  const serialized = JSON.stringify(value);
  const updatedAt = Date.now();
  await db.runAsync(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
    [key, serialized, updatedAt],
  );
}

/**
 * Removes a setting key from `app_settings`.
 */
export async function deleteSetting(key: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM app_settings WHERE key = ?', [key]);
}
