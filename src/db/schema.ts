/**
 * Shiori SQLite Schema Definition (expo-sqlite)
 *
 * Privacy invariant:
 * - `manga.is_private` (0 | 1) and `reading_history.is_private` (0 | 1) are indexed
 *   NOT NULL columns defaulting to 0.
 * - Normal Library / Updates / History queries MUST filter `WHERE is_private = 0`.
 * - Private Vault queries filter `WHERE is_private = 1` and only run when Vault is unlocked.
 */

export const DATABASE_NAME = 'mihon.db';
export const SCHEMA_VERSION = 1;

export const TABLES = {
  MANGA: 'manga',
  CATEGORIES: 'categories',
  MANGA_CATEGORIES: 'manga_categories',
  CHAPTERS: 'chapters',
  READING_HISTORY: 'reading_history',
  SOURCE_COOKIES: 'source_cookies',
  APP_SETTINGS: 'app_settings',
  MANGA_TRACKERS: 'manga_trackers',
  DOWNLOADED_CHAPTERS: 'downloaded_chapters',
} as const;

export const PRAGMA_STATEMENTS: readonly string[] = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA foreign_keys = ON;',
];

export const CREATE_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS manga (
    id TEXT PRIMARY KEY NOT NULL,
    source_id TEXT NOT NULL,
    source_manga_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    cover_url TEXT NOT NULL DEFAULT '',
    author TEXT,
    artist TEXT,
    description TEXT,
    genres_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'unknown',
    in_library INTEGER NOT NULL DEFAULT 0,
    is_private INTEGER NOT NULL DEFAULT 0,
    reading_mode TEXT,
    notes TEXT,
    unread_count INTEGER NOT NULL DEFAULT 0,
    total_chapters INTEGER NOT NULL DEFAULT 0,
    last_read_chapter_id TEXT,
    last_read_chapter_number REAL,
    last_read_at INTEGER,
    date_added INTEGER NOT NULL,
    last_updated_at INTEGER,
    UNIQUE(source_id, source_manga_id)
  );`,

  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_private INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS manga_categories (
    manga_id TEXT NOT NULL,
    category_id TEXT NOT NULL,
    PRIMARY KEY (manga_id, category_id),
    FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY NOT NULL,
    manga_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    chapter_number REAL NOT NULL DEFAULT 0,
    volume_number REAL,
    scanlator TEXT,
    uploaded_at INTEGER,
    date_text TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    is_bookmarked INTEGER NOT NULL DEFAULT 0,
    last_page_read INTEGER NOT NULL DEFAULT 0,
    total_pages INTEGER NOT NULL DEFAULT 0,
    fetched_at INTEGER NOT NULL,
    FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS reading_history (
    id TEXT PRIMARY KEY NOT NULL,
    manga_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    manga_title TEXT NOT NULL,
    manga_cover_url TEXT NOT NULL DEFAULT '',
    chapter_id TEXT NOT NULL,
    chapter_title TEXT NOT NULL,
    chapter_number REAL NOT NULL DEFAULT 0,
    page_index INTEGER NOT NULL DEFAULT 0,
    total_pages INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER NOT NULL,
    is_private INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS source_cookies (
    source_id TEXT PRIMARY KEY NOT NULL,
    cookie TEXT NOT NULL,
    user_agent TEXT,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER
  );`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS manga_trackers (
    id TEXT PRIMARY KEY NOT NULL,
    manga_id TEXT NOT NULL,
    tracker_id TEXT NOT NULL,
    remote_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    remote_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'reading',
    last_chapter_read REAL NOT NULL DEFAULT 0,
    total_chapters INTEGER NOT NULL DEFAULT 0,
    score REAL NOT NULL DEFAULT 0,
    is_private_entry INTEGER NOT NULL DEFAULT 0,
    pending_sync INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER,
    updated_at INTEGER NOT NULL,
    UNIQUE(manga_id, tracker_id),
    FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS downloaded_chapters (
    id TEXT PRIMARY KEY NOT NULL,
    manga_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    source_manga_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    chapter_title TEXT NOT NULL,
    chapter_number REAL NOT NULL DEFAULT 0,
    manga_title TEXT NOT NULL,
    manga_cover_url TEXT NOT NULL DEFAULT '',
    is_private INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    page_count INTEGER NOT NULL DEFAULT 0,
    downloaded_pages INTEGER NOT NULL DEFAULT 0,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    local_dir TEXT NOT NULL DEFAULT '',
    page_files_json TEXT NOT NULL DEFAULT '[]',
    error_message TEXT,
    downloaded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(manga_id, chapter_id)
  );`,
];

export const CREATE_INDEX_STATEMENTS: readonly string[] = [
  // Strict private/public isolation & library sorting
  `CREATE INDEX IF NOT EXISTS idx_manga_private_library
   ON manga (is_private, in_library, date_added DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_manga_private_last_read
   ON manga (is_private, last_read_at DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_manga_source_lookup
   ON manga (source_id, source_manga_id);`,

  // Category queries isolated by privacy flag
  `CREATE INDEX IF NOT EXISTS idx_categories_private_order
   ON categories (is_private, sort_order ASC);`,

  `CREATE INDEX IF NOT EXISTS idx_manga_categories_category
   ON manga_categories (category_id, manga_id);`,

  // Chapter listing & read-state filtering
  `CREATE INDEX IF NOT EXISTS idx_chapters_manga_number
   ON chapters (manga_id, chapter_number DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_chapters_manga_read
   ON chapters (manga_id, is_read);`,

  // Strict private/public isolation on reading history
  `CREATE INDEX IF NOT EXISTS idx_history_private_read_at
   ON reading_history (is_private, read_at DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_history_manga_private
   ON reading_history (manga_id, is_private, read_at DESC);`,

  // Tracker links and offline retry queue
  `CREATE INDEX IF NOT EXISTS idx_manga_trackers_manga
   ON manga_trackers (manga_id, tracker_id);`,

  `CREATE INDEX IF NOT EXISTS idx_manga_trackers_pending
   ON manga_trackers (pending_sync);`,

  // Offline downloads isolated by privacy flag and manga
  `CREATE INDEX IF NOT EXISTS idx_downloaded_chapters_private_status
   ON downloaded_chapters (is_private, status, downloaded_at DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_downloaded_chapters_manga_status
   ON downloaded_chapters (manga_id, status);`,
];

/**
 * Full SQL script combining PRAGMAs, tables, and indexes for one-shot initialization.
 */
export const FULL_SCHEMA_SQL = [
  ...PRAGMA_STATEMENTS,
  ...CREATE_TABLE_STATEMENTS,
  ...CREATE_INDEX_STATEMENTS,
].join('\n\n');

/**
 * Minimal executor interface matching expo-sqlite's SQLiteDatabase.execAsync
 * so schema bootstrap stays decoupled from runtime SQLite instantiation.
 */
export interface SQLiteExecutor {
  execAsync(source: string): Promise<void>;
}

/**
 * Initializes all Shiori SQLite tables, PRAGMAs, and privacy-isolated indexes.
 */
export async function initializeSchema(db: SQLiteExecutor): Promise<void> {
  for (const statement of PRAGMA_STATEMENTS) {
    await db.execAsync(statement);
  }
  for (const statement of CREATE_TABLE_STATEMENTS) {
    await db.execAsync(statement);
  }
  // Idempotent schema migrations for existing databases
  try {
    await db.execAsync('ALTER TABLE manga ADD COLUMN notes TEXT;');
  } catch {
    // Column already exists on freshly created or previously migrated databases
  }
  for (const statement of CREATE_INDEX_STATEMENTS) {
    await db.execAsync(statement);
  }
}
