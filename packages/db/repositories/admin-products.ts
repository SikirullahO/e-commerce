import { query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";
import { liveProductSql } from "./visibility";

/**
 * Product moderation for platform administrators. Every function here must
 * only be reachable through admin-authenticated routes.
 */

/** "live": visible to buyers; "hidden": not visible for another reason. */
export type ModerationFilter = "live" | "hidden" | "taken_down";

export interface AdminProductSummary {
  id: string;
  title: string;
  slug: string;
  imageUrl: string | null;
  category: string;
  subCategory: string;
  currency: string;
  salePriceMinor: number;
  stock: number;
  status: string;
  shopId: string;
  shopName: string;
  sellerId: string;
  sellerName: string;
  /** Buyers can see and buy it right now. */
  live: boolean;
  removedAt: Date | null;
  removalReason: string | null;
  createdAt: Date;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

const FILTER_SQL: Record<ModerationFilter, string> = {
  live: liveProductSql("p"),
  hidden: `p.removed_at IS NULL AND NOT (${liveProductSql("p")})`,
  taken_down: "p.removed_at IS NOT NULL",
};

/**
 * Products not deleted by their seller, newest first (taken-down ones by
 * when they were taken down), with an optional title or shop-name search.
 */
export const listProductsForAdmin = (
  options: { filter?: ModerationFilter; search?: string; limit: number; offset: number },
  db?: Queryable,
) =>
  query<AdminProductSummary>(
    `SELECT p.id, p.title, p.slug,
            (SELECT i.url FROM product_images i WHERE i.product_id = p.id
             ORDER BY i.position, i.created_at LIMIT 1) AS "imageUrl",
            p.category, p.sub_category AS "subCategory", p.currency,
            p.sale_price_minor AS "salePriceMinor", p.stock, p.status,
            s.id AS "shopId", s.name AS "shopName", se.id AS "sellerId", se.name AS "sellerName",
            (${liveProductSql("p")}) AS live,
            p.removed_at AS "removedAt", p.removal_reason AS "removalReason", p.created_at AS "createdAt"
     FROM products p
     JOIN shops s ON s.id = p.shop_id
     JOIN sellers se ON se.id = s.seller_id
     WHERE p.deleted_at IS NULL
       AND ${options.filter ? FILTER_SQL[options.filter] : "true"}
       AND ($1::text IS NULL OR p.title ILIKE $1 OR s.name ILIKE $1)
     ORDER BY ${options.filter === "taken_down" ? "p.removed_at DESC," : ""} p.created_at DESC, p.id
     LIMIT $2 OFFSET $3`,
    [options.search ? `%${escapeLike(options.search)}%` : null, options.limit, options.offset],
    db,
  );

export type ModerationResult = "done" | "not_found" | "unchanged";

/**
 * Takes a product down (hidden from buyers at once, the seller is told why)
 * or restores it. The update locks the product row, as checkout does, so a
 * checkout in progress either finishes first or sees the takedown.
 * Products the seller deleted are not moderated.
 */
export const setProductTakedown = (
  productId: string,
  actor: Actor,
  change: { takeDown: string } | { restore: true },
  details: Record<string, unknown> = {},
) => withTransaction((client) => setProductTakedownIn(client, productId, actor, change, details));

/** setProductTakedown inside the caller's transaction; `details` are added to the audit entry. */
export const setProductTakedownIn = async (
  client: Queryable,
  productId: string,
  actor: Actor,
  change: { takeDown: string } | { restore: true },
  details: Record<string, unknown> = {},
): Promise<ModerationResult> => {
  const takeDown = "takeDown" in change;
  const updated = await queryOne<{ title: string; shopId: string }>(
    takeDown
      ? `UPDATE products SET removed_at = now(), removal_reason = $2
         WHERE id = $1 AND deleted_at IS NULL AND removed_at IS NULL
         RETURNING title, shop_id AS "shopId"`
      : `UPDATE products SET removed_at = NULL, removal_reason = NULL
         WHERE id = $1 AND deleted_at IS NULL AND removed_at IS NOT NULL
         RETURNING title, shop_id AS "shopId"`,
    takeDown ? [productId, change.takeDown] : [productId],
    client,
  );
  if (!updated) {
    const exists = await queryOne(
      "SELECT 1 FROM products WHERE id = $1 AND deleted_at IS NULL",
      [productId],
      client,
    );
    return exists ? "unchanged" : "not_found";
  }
  await recordAuditEvent(client, actor, {
    action: takeDown ? "product.taken_down" : "product.restored",
    targetType: "product",
    targetId: productId,
    details: {
      title: updated.title,
      shopId: updated.shopId,
      ...(takeDown ? { reason: change.takeDown } : {}),
      ...details,
    },
  });
  return "done";
};
