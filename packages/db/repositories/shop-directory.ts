import { query, queryOne, Queryable } from "../index";
import { liveProductSql, openShopSql } from "./visibility";

/**
 * Public, read-only views of shops for the storefront. Only fields a buyer
 * may see are selected: never the seller's email, phone or payout details.
 */

export interface PublicShop {
  id: string;
  name: string;
  bio: string | null;
  category: string;
  address: string;
  openingHours: string | null;
  website: string | null;
  avatarUrl: string | null;
  coverBannerUrl: string | null;
  socialLinks: unknown[];
  rating: number;
  reviewCount: number;
  followerCount: number;
  productCount: number;
  createdAt: Date;
}

const LIVE_PRODUCT = liveProductSql("p");

const PUBLIC_SHOP_SELECT = `
  SELECT s.id, s.name, s.bio, s.category, s.address,
         s.opening_hours AS "openingHours", s.website,
         s.avatar_url AS "avatarUrl", s.cover_banner_url AS "coverBannerUrl",
         s.social_links AS "socialLinks", s.rating::float8 AS rating,
         (SELECT count(*)::int FROM shop_reviews r WHERE r.shop_id = s.id) AS "reviewCount",
         (SELECT count(*)::int FROM shop_followers f WHERE f.shop_id = s.id) AS "followerCount",
         (SELECT count(*)::int FROM products p WHERE p.shop_id = s.id AND ${LIVE_PRODUCT})
           AS "productCount",
         s.created_at AS "createdAt"
  FROM shops s`;

export type ShopSort = "newest" | "rating" | "popular";

const SHOP_ORDER_BY: Record<ShopSort, string> = {
  newest: `s.created_at DESC, s.id`,
  rating: `s.rating DESC, "reviewCount" DESC, s.id`,
  popular: `"followerCount" DESC, "productCount" DESC, s.id`,
};

export interface ShopListFilters {
  categories?: string[];
  sort: ShopSort;
  limit: number;
  offset: number;
}

/** A page of shops plus the total number of matches. */
export const listPublicShops = async (filters: ShopListFilters, db?: Queryable) => {
  const categories = filters.categories ?? [];
  const where = `${openShopSql("s")} AND (cardinality($1::text[]) = 0 OR s.category = ANY ($1))`;
  const [items, count] = await Promise.all([
    query<PublicShop>(
      `${PUBLIC_SHOP_SELECT}
       WHERE ${where}
       ORDER BY ${SHOP_ORDER_BY[filters.sort]}
       LIMIT $2 OFFSET $3`,
      [categories, filters.limit, filters.offset],
      db,
    ),
    queryOne<{ total: number }>(
      `SELECT count(*)::int AS total FROM shops s WHERE ${where}`,
      [categories],
      db,
    ),
  ]);
  return { items, total: count?.total ?? 0 };
};

/** An open shop by id; closed shops are hidden from buyers. */
export const findPublicShop = (shopId: string, db?: Queryable) =>
  queryOne<PublicShop>(`${PUBLIC_SHOP_SELECT} WHERE s.id = $1 AND ${openShopSql("s")}`, [shopId], db);

/** A shop by id even while closed, for its own seller. */
export const findShopForOwner = (shopId: string, db?: Queryable) =>
  queryOne<PublicShop>(`${PUBLIC_SHOP_SELECT} WHERE s.id = $1`, [shopId], db);

/** Categories that at least one shop uses, for the shop filter. */
export const listShopCategories = async (db?: Queryable) =>
  (
    await query<{ category: string }>(
      `SELECT DISTINCT category FROM shops s WHERE ${openShopSql("s")} ORDER BY category`,
      [],
      db,
    )
  ).map((row) => row.category);

export interface PublicShopReview {
  id: string;
  rating: number;
  review: string | null;
  /** First name only, to avoid publishing buyers' full names. */
  reviewerName: string;
  createdAt: Date;
}

export const listShopReviews = (
  shopId: string,
  options: { limit: number; offset: number },
  db?: Queryable,
) =>
  query<PublicShopReview>(
    `SELECT r.id, r.rating, r.review,
            split_part(trim(u.name), ' ', 1) AS "reviewerName",
            r.created_at AS "createdAt"
     FROM shop_reviews r JOIN users u ON u.id = r.user_id
     WHERE r.shop_id = $1
     ORDER BY r.created_at DESC, r.id
     LIMIT $2 OFFSET $3`,
    [shopId, options.limit, options.offset],
    db,
  );

export type FollowResult = { following: boolean; followerCount: number } | null;

const followState = async (shopId: string, userId: string, db?: Queryable): Promise<FollowResult> =>
  queryOne<{ following: boolean; followerCount: number }>(
    `SELECT EXISTS (SELECT 1 FROM shop_followers WHERE shop_id = $1 AND user_id = $2) AS following,
            (SELECT count(*)::int FROM shop_followers WHERE shop_id = $1) AS "followerCount"
     FROM shops WHERE id = $1`,
    [shopId, userId],
    db,
  );

/** Follows a shop; repeating it changes nothing. Null when the shop does not exist. */
export const followShop = async (shopId: string, userId: string, db?: Queryable) => {
  await query(
    `INSERT INTO shop_followers (shop_id, user_id)
     SELECT s.id, $2 FROM shops s WHERE s.id = $1 AND ${openShopSql("s")}
     ON CONFLICT DO NOTHING`,
    [shopId, userId],
    db,
  );
  return followState(shopId, userId, db);
};

/** Unfollows a shop; repeating it changes nothing. Null when the shop does not exist. */
export const unfollowShop = async (shopId: string, userId: string, db?: Queryable) => {
  await query("DELETE FROM shop_followers WHERE shop_id = $1 AND user_id = $2", [shopId, userId], db);
  return followState(shopId, userId, db);
};

export const getFollowState = followState;
