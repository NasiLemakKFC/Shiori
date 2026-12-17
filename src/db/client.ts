import { AppState, type AppStateStatus } from 'react-native';
import * as SQLite from 'expo-sqlite';
import { DATABASE_NAME, initializeSchema } from './schema';

export type SQLiteTransactionExecutor = Pick<
  SQLite.SQLiteDatabase,
  'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'
>;

let dbInstance: SQLite.SQLiteDatabase | null = null;
let dbInitPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let txQueue: Promise<unknown> = Promise.resolve();
let appStateListenerAttached = false;

/**
 * Synchronously checkpoints the SQLite WAL journal into the main database file.
 * Safe to invoke inside iOS `AppState` `'inactive'` / `'background'` handlers so
 * committed writes survive an immediate force-quit (swipe up from App Switcher).
 */
export function checkpointDbSync(): void {
  const active = dbInstance;
  if (!active) {
    return;
  }
  try {
    if (
      typeof active.isInTransactionSync === 'function' &&
      active.isInTransactionSync()
    ) {
      return;
    }
    if (typeof active.execSync === 'function') {
      try {
        active.execSync('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        active.execSync('PRAGMA wal_checkpoint(PASSIVE);');
      }
    }
  } catch {
    // Non-fatal; WAL remains valid and will be recovered on next open
  }
}

/**
 * Asynchronously runs a passive WAL checkpoint to flush committed frames into
 * the main database file without blocking active readers.
 */
export async function checkpointDbAsync(): Promise<void> {
  const active = dbInstance;
  if (!active) {
    return;
  }
  try {
    await active.execAsync('PRAGMA wal_checkpoint(PASSIVE);');
  } catch {
    // Non-fatal
  }
}

function ensureAppStateCheckpointListener(): void {
  if (appStateListenerAttached) {
    return;
  }
  appStateListenerAttached = true;
  AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState === 'inactive' || nextState === 'background') {
      checkpointDbSync();
    }
  });
}

/**
 * Returns the already-initialized singleton database handle synchronously,
 * or `null` if `getDb()` has not finished opening yet.
 */
export function getDbSync(): SQLite.SQLiteDatabase | null {
  return dbInstance;
}

/**
 * Returns the singleton Shiori SQLite database connection.
 * Opens `mihon.db` and runs `initializeSchema(db)` (WAL pragma, foreign keys,
 * tables, and privacy-isolated indexes) exactly once across concurrent callers.
 */
export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) {
    return dbInstance;
  }

  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      try {
        const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
        await initializeSchema(db);
        // Ensure durability across iOS force-quits and prevent SQLITE_BUSY on concurrent writes
        await db.execAsync('PRAGMA busy_timeout = 5000;');
        await db.execAsync('PRAGMA synchronous = FULL;');
        dbInstance = db;
        ensureAppStateCheckpointListener();
        return db;
      } catch (error) {
        dbInitPromise = null;
        throw error;
      }
    })();
  }

  return dbInitPromise;
}

async function executeTransaction<T>(
  db: SQLite.SQLiteDatabase,
  task: (txn: SQLiteTransactionExecutor) => Promise<T>,
): Promise<T> {
  let result!: T;
  if (typeof db.withExclusiveTransactionAsync === 'function') {
    try {
      await db.withExclusiveTransactionAsync(async (txn) => {
        result = await task(txn);
      });
      return result;
    } catch (error) {
      // Fallback only if platform explicitly does not support exclusive transactions (e.g. web)
      const message = error instanceof Error ? error.message : String(error);
      if (message.toLowerCase().includes('not supported')) {
        await db.withTransactionAsync(async () => {
          result = await task(db);
        });
        return result;
      }
      throw error;
    }
  }

  await db.withTransactionAsync(async () => {
    result = await task(db);
  });
  return result;
}

/**
 * Runs an atomic SQLite transaction serialized through an in-process queue so
 * concurrent write transactions never collide with `SQLITE_BUSY` / write-upgrade
 * deadlocks under WAL mode.
 */
export async function runInTransaction<T>(
  db: SQLite.SQLiteDatabase,
  task: (txn: SQLiteTransactionExecutor) => Promise<T>,
): Promise<T> {
  const run = txQueue.then(
    () => executeTransaction(db, task),
    () => executeTransaction(db, task),
  );
  // Keep queue alive regardless of whether this transaction resolves or rejects
  txQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Closes the singleton database handle and resets cached state.
 */
export async function closeDb(): Promise<void> {
  checkpointDbSync();
  const active = dbInstance;
  dbInstance = null;
  dbInitPromise = null;
  txQueue = Promise.resolve();
  if (active) {
    await active.closeAsync();
  }
}
