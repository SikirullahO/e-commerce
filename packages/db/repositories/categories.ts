import { PoolClient } from "pg";
import { isPgError, PG_ERROR, query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";

/**
 * Product categories (two levels). Products store the category and
 * subcategory names as text; these functions keep the two in step.
 */

/** The public list sellers choose from and buyers browse by. */
export interface CategoryLists {
  categories: string[];
  subCategories: Record<string, string[]>;
}

export const getCategoryLists = async (db?: Queryable): Promise<CategoryLists> => {
  const rows = await query<{ name: string; subs: string[] }>(
    `SELECT top.name,
            COALESCE(array_agg(sub.name ORDER BY lower(sub.name)) FILTER (WHERE sub.id IS NOT NULL), '{}') AS subs
     FROM product_categories top
     LEFT JOIN product_categories sub ON sub.parent_id = top.id
     WHERE top.parent_id IS NULL
     GROUP BY top.id, top.name
     ORDER BY lower(top.name)`,
    [],
    db,
  );
  return {
    categories: rows.map((row) => row.name),
    subCategories: Object.fromEntries(rows.map((row) => [row.name, row.subs])),
  };
};

/** Raised when a product names a category and subcategory that are not on the list. */
export class CategoryNotListedError extends Error {
  constructor() {
    super("Choose a category and subcategory from the list.");
  }
}

/**
 * Inside a product write: checks the category pair is listed and share-locks
 * it, so an admin cannot rename or delete it until the write commits.
 */
export const lockListedCategory = async (client: PoolClient, category: string, subCategory: string) => {
  const row = await queryOne(
    `SELECT 1 FROM product_categories sub
     JOIN product_categories top ON top.id = sub.parent_id
     WHERE top.parent_id IS NULL AND top.name = $1 AND sub.name = $2
     FOR SHARE OF sub, top`,
    [category, subCategory],
    client,
  );
  if (!row) throw new CategoryNotListedError();
};

// ------------------------------------------------------------------ admin

export interface AdminCategory {
  id: string;
  name: string;
  /** Products not purged that use this name (deleted ones may be restored). */
  productCount: number;
  subcategories: { id: string; name: string; productCount: number }[];
}

/** The whole tree with how many products use each entry, in one query. */
export const listCategoriesForAdmin = (db?: Queryable) =>
  query<AdminCategory>(
    `WITH usage AS (
       SELECT category, sub_category, count(*)::int AS n FROM products GROUP BY category, sub_category
     )
     SELECT top.id, top.name,
            COALESCE((SELECT sum(n)::int FROM usage WHERE usage.category = top.name), 0) AS "productCount",
            COALESCE((
              SELECT json_agg(json_build_object(
                       'id', sub.id, 'name', sub.name,
                       'productCount', COALESCE((SELECT usage.n FROM usage
                                                 WHERE usage.category = top.name
                                                   AND usage.sub_category = sub.name), 0))
                     ORDER BY lower(sub.name))
              FROM product_categories sub WHERE sub.parent_id = top.id
            ), '[]'::json) AS subcategories
     FROM product_categories top
     WHERE top.parent_id IS NULL
     ORDER BY lower(top.name)`,
    [],
    db,
  );

/** Category pairs products use that are not on the list (older data). */
export const listUnlistedCategoryPairs = (db?: Queryable) =>
  query<{ category: string; subCategory: string; productCount: number }>(
    `SELECT p.category, p.sub_category AS "subCategory", count(*)::int AS "productCount"
     FROM products p
     WHERE NOT EXISTS (
       SELECT 1 FROM product_categories sub
       JOIN product_categories top ON top.id = sub.parent_id
       WHERE top.name = p.category AND sub.name = p.sub_category
     )
     GROUP BY p.category, p.sub_category
     ORDER BY p.category, p.sub_category`,
    [],
    db,
  );

export class CategoryChangeError extends Error {
  constructor(
    public readonly code:
      | "not_found"
      | "duplicate_name"
      /** A subcategory's parent must be a top-level category. */
      | "invalid_parent"
      | "has_subcategories"
      | "in_use",
    public readonly productCount = 0,
  ) {
    super(code);
  }
}

const rethrowDuplicate = (error: unknown): never => {
  if (
    isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "product_categories_top_name_key") ||
    isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "product_categories_sub_name_key")
  ) {
    throw new CategoryChangeError("duplicate_name");
  }
  throw error;
};

/** Adds a top-level category, or a subcategory under `parentId`. */
export const createCategory = (actor: Actor, input: { name: string; parentId: string | null }) =>
  withTransaction(async (client) => {
    let parentName: string | null = null;
    if (input.parentId) {
      const parent = await queryOne<{ name: string }>(
        "SELECT name FROM product_categories WHERE id = $1 AND parent_id IS NULL FOR SHARE",
        [input.parentId],
        client,
      );
      if (!parent) throw new CategoryChangeError("invalid_parent");
      parentName = parent.name;
    }
    const created = await queryOne<{ id: string }>(
      "INSERT INTO product_categories (parent_id, name) VALUES ($1, $2) RETURNING id",
      [input.parentId, input.name],
      client,
    ).catch(rethrowDuplicate);
    await recordAuditEvent(client, actor, {
      action: "category.created",
      targetType: "category",
      targetId: created!.id,
      details: { name: input.name, ...(parentName ? { parent: parentName } : {}) },
    });
    return created!.id;
  });

/**
 * Renames a category and every product that uses the old name, together.
 * Returns how many products were updated.
 */
export const renameCategory = (actor: Actor, categoryId: string, name: string) =>
  withTransaction(async (client) => {
    const current = await queryOne<{ name: string; parentName: string | null }>(
      `SELECT c.name, parent.name AS "parentName"
       FROM product_categories c LEFT JOIN product_categories parent ON parent.id = c.parent_id
       WHERE c.id = $1 FOR UPDATE OF c`,
      [categoryId],
      client,
    );
    if (!current) throw new CategoryChangeError("not_found");
    if (current.name === name) return 0;

    await client.query("UPDATE product_categories SET name = $2 WHERE id = $1", [categoryId, name]).catch(
      rethrowDuplicate,
    );
    const updated =
      current.parentName === null
        ? await client.query("UPDATE products SET category = $2 WHERE category = $1", [current.name, name])
        : await client.query(
            "UPDATE products SET sub_category = $3 WHERE category = $1 AND sub_category = $2",
            [current.parentName, current.name, name],
          );
    await recordAuditEvent(client, actor, {
      action: "category.renamed",
      targetType: "category",
      targetId: categoryId,
      details: {
        from: current.name,
        to: name,
        ...(current.parentName ? { parent: current.parentName } : {}),
        productsUpdated: updated.rowCount ?? 0,
      },
    });
    return updated.rowCount ?? 0;
  });

/** Deletes a category no product uses (and, for a top-level one, with no subcategories). */
export const deleteCategory = (actor: Actor, categoryId: string) =>
  withTransaction(async (client) => {
    const current = await queryOne<{ name: string; parentName: string | null }>(
      `SELECT c.name, parent.name AS "parentName"
       FROM product_categories c LEFT JOIN product_categories parent ON parent.id = c.parent_id
       WHERE c.id = $1 FOR UPDATE OF c`,
      [categoryId],
      client,
    );
    if (!current) throw new CategoryChangeError("not_found");
    // A separate statement after the lock sees subcategories added meanwhile.
    const subs = await queryOne<{ n: number }>(
      "SELECT count(*)::int AS n FROM product_categories WHERE parent_id = $1",
      [categoryId],
      client,
    );
    if (subs && subs.n > 0) throw new CategoryChangeError("has_subcategories");

    const usage = await queryOne<{ n: number }>(
      current.parentName === null
        ? "SELECT count(*)::int AS n FROM products WHERE category = $1"
        : "SELECT count(*)::int AS n FROM products WHERE category = $1 AND sub_category = $2",
      current.parentName === null ? [current.name] : [current.parentName, current.name],
      client,
    );
    if (usage && usage.n > 0) throw new CategoryChangeError("in_use", usage.n);

    await client.query("DELETE FROM product_categories WHERE id = $1", [categoryId]).catch((error) => {
      if (isPgError(error, PG_ERROR.FOREIGN_KEY_VIOLATION)) throw new CategoryChangeError("has_subcategories");
      throw error;
    });
    await recordAuditEvent(client, actor, {
      action: "category.deleted",
      targetType: "category",
      targetId: categoryId,
      details: { name: current.name, ...(current.parentName ? { parent: current.parentName } : {}) },
    });
  });

/**
 * Moves every product in one category pair (usually an unlisted one from
 * older data) to a listed subcategory. Returns how many moved.
 */
export const moveCategoryProducts = (
  actor: Actor,
  from: { category: string; subCategory: string },
  toSubcategoryId: string,
) =>
  withTransaction(async (client) => {
    const target = await queryOne<{ category: string; subCategory: string }>(
      `SELECT top.name AS category, sub.name AS "subCategory"
       FROM product_categories sub JOIN product_categories top ON top.id = sub.parent_id
       WHERE sub.id = $1 FOR SHARE OF sub, top`,
      [toSubcategoryId],
      client,
    );
    if (!target) throw new CategoryChangeError("not_found");
    if (target.category === from.category && target.subCategory === from.subCategory) return 0;

    const moved = await client.query(
      `UPDATE products SET category = $3, sub_category = $4
       WHERE category = $1 AND sub_category = $2`,
      [from.category, from.subCategory, target.category, target.subCategory],
    );
    if (moved.rowCount) {
      await recordAuditEvent(client, actor, {
        action: "category.products_moved",
        targetType: "category",
        targetId: toSubcategoryId,
        details: { from, to: target, products: moved.rowCount },
      });
    }
    return moved.rowCount ?? 0;
  });
