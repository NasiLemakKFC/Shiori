import type { Category } from '../types/manga';
import { getDb, runInTransaction } from './client';

interface CategoryRow {
  id: string;
  name: string;
  sort_order: number;
  is_private: number;
  created_at: number;
}

function mapCategoryRow(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    isPrivate: row.is_private === 1,
    createdAt: row.created_at,
  };
}

function generateCategoryId(isPrivate: boolean): string {
  const prefix = isPrivate ? 'vcat' : 'cat';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

/**
 * Lists categories strictly isolated by `isPrivate` (`0` = normal, `1` = Private Vault).
 */
export async function getCategories(isPrivate: boolean): Promise<Category[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<CategoryRow>(
    `SELECT * FROM categories
     WHERE is_private = ?
     ORDER BY sort_order ASC, created_at ASC`,
    [isPrivate ? 1 : 0],
  );
  return rows.map(mapCategoryRow);
}

/**
 * Creates a new category scoped strictly to either normal library or Private Vault.
 */
export async function createCategory(
  name: string,
  isPrivate: boolean,
): Promise<Category> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Category name cannot be empty.');
  }

  const db = await getDb();
  const privateFlag = isPrivate ? 1 : 0;
  const now = Date.now();
  const id = generateCategoryId(isPrivate);

  return runInTransaction(db, async (txn) => {
    const maxRow = await txn.getFirstAsync<{ max_order: number | null }>(
      'SELECT MAX(sort_order) AS max_order FROM categories WHERE is_private = ?',
      [privateFlag],
    );
    const sortOrder = (maxRow?.max_order ?? -1) + 1;

    await txn.runAsync(
      `INSERT INTO categories (id, name, sort_order, is_private, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [id, trimmed, sortOrder, privateFlag, now],
    );

    return {
      id,
      name: trimmed,
      sortOrder,
      isPrivate,
      createdAt: now,
    };
  });
}

/**
 * Renames an existing category by ID.
 */
export async function renameCategory(
  id: string,
  name: string,
): Promise<Category | null> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Category name cannot be empty.');
  }

  const db = await getDb();
  await db.runAsync('UPDATE categories SET name = ? WHERE id = ?', [trimmed, id]);
  const row = await db.getFirstAsync<CategoryRow>(
    'SELECT * FROM categories WHERE id = ? LIMIT 1',
    [id],
  );
  return row ? mapCategoryRow(row) : null;
}

/**
 * Deletes a category by ID. Cascading FK automatically clears `manga_categories` links.
 */
export async function deleteCategory(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM categories WHERE id = ?', [id]);
}

/**
 * Updates `sort_order` for categories within the given privacy scope.
 */
export async function reorderCategories(
  isPrivate: boolean,
  orderedIds: string[],
): Promise<void> {
  const db = await getDb();
  const privateFlag = isPrivate ? 1 : 0;

  await runInTransaction(db, async (txn) => {
    for (let index = 0; index < orderedIds.length; index += 1) {
      await txn.runAsync(
        'UPDATE categories SET sort_order = ? WHERE id = ? AND is_private = ?',
        [index, orderedIds[index], privateFlag],
      );
    }
  });
}

/**
 * Replaces the category assignments for a manga, enforcing strict isolation so a
 * private manga can only be assigned to private categories (and normal to normal).
 *
 * Returns the final validated list of assigned category IDs.
 */
export async function setMangaCategories(
  mangaKey: string,
  categoryIds: string[],
): Promise<string[]> {
  const db = await getDb();
  const uniqueIds = Array.from(new Set(categoryIds.filter(Boolean)));

  return runInTransaction(db, async (txn) => {
    const mangaRow = await txn.getFirstAsync<{ is_private: number }>(
      'SELECT is_private FROM manga WHERE id = ? LIMIT 1',
      [mangaKey],
    );
    if (!mangaRow) {
      return [];
    }

    await txn.runAsync('DELETE FROM manga_categories WHERE manga_id = ?', [
      mangaKey,
    ]);

    if (uniqueIds.length === 0) {
      return [];
    }

    // Only allow categories matching this manga's privacy scope
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const validRows = await txn.getAllAsync<{ id: string }>(
      `SELECT id FROM categories
       WHERE is_private = ? AND id IN (${placeholders})`,
      [mangaRow.is_private, ...uniqueIds],
    );

    const validIds = validRows.map((r) => r.id);
    for (const categoryId of validIds) {
      await txn.runAsync(
        'INSERT OR IGNORE INTO manga_categories (manga_id, category_id) VALUES (?, ?)',
        [mangaKey, categoryId],
      );
    }

    return validIds;
  });
}

/**
 * Returns category IDs assigned to a manga within its own privacy scope.
 */
export async function getMangaCategoryIds(mangaKey: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ category_id: string }>(
    `SELECT mc.category_id
     FROM manga_categories mc
     INNER JOIN manga m ON m.id = mc.manga_id
     INNER JOIN categories c ON c.id = mc.category_id
     WHERE mc.manga_id = ? AND c.is_private = m.is_private
     ORDER BY c.sort_order ASC, c.created_at ASC`,
    [mangaKey],
  );
  return rows.map((r) => r.category_id);
}
