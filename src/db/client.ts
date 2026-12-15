import * as SQLite from 'expo-sqlite';
import { DATABASE_NAME, initializeSchema } from './schema';

export type SQLiteTransactionExecutor = Pick<
  SQLite.SQLiteDatabase,
  'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'
>;

let dbInstance: SQLite.SQLiteDatabase | null = null;
let dbInitPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/**
 * Returns the singleton Mihon SQLite database connection.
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
        dbInstance = db;
        return db;
      } catch (error) {
        dbInitPromise = null;
        throw error;
      }
    })();
  }

  return dbInitPromise;
}

/**
 * Runs an atomic SQLite transaction using `withExclusiveTransactionAsync` on
 * native platforms (preventing interleaved async writes), with fallback to
 * `withTransactionAsync` where exclusive transactions are unsupported.
 */
export async function runInTransaction<T>(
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
 * Closes the singleton database handle and resets cached state.
 */
export async function closeDb(): Promise<void> {
  const active = dbInstance;
  dbInstance = null;
  dbInitPromise = null;
  if (active) {
    await active.closeAsync();
  }
}
