import { PoolClient } from "pg";
import { effectivePriceSql, liveProductSql, offerOpenSql } from "./visibility";
import { lockListedCategory } from "./categories";
import { isPgError, PG_ERROR, query, queryOne, Queryable, withTransaction } from "../index";

export type ProductStatus = "Active" | "Pending" | "Draft";

export interface ProductImage {
  id: string;
  fileId: string;
  url: string;
  position: number;
}

export interface ProductShopSummary {
  id: string;
  name: string;
  address: string;
  rating: number;
  avatarUrl: string | null;
}

export interface ProductSpecification {
  name: string;
  value: string;
}

export interface ProductProperty {
  label: string;
  values: string[];
}

export interface Product {
  id: string;
  shopId: string;
  title: string;
  slug: string;
  category: string;
  subCategory: string;
  shortDescription: string;
  detailedDescription: string;
  videoUrl: string | null;
  brand: string | null;
  warranty: string | null;
  tags: string[];
  colors: string[];
  sizes: string[];
  customSpecifications: ProductSpecification[];
  customProperties: ProductProperty[];
  currency: string;
  regularPriceMinor: number;
  /** The price buyers pay now: the event price while an event runs, else the sale price. */
  salePriceMinor: number;
  /** The selling price outside events. */
  normalPriceMinor: number;
  /** Event price, used only while the offer window is open. */
  offerPriceMinor: number | null;
  stock: number;
  cashOnDelivery: boolean;
  status: ProductStatus;
  startingDate: Date | null;
  endingDate: Date | null;
  rating: number;
  reviewCount: number;
  totalSales: number;
  deletedAt: Date | null;
  purgeAfter: Date | null;
  /** Set when an admin took the product down; hidden from buyers until restored. */
  removedAt: Date | null;
  removalReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  images: ProductImage[];
  discountCodeIds: string[];
}

export interface ProductWithShop extends Product {
  shop: ProductShopSummary;
}

export interface CreateProductInput {
  shopId: string;
  title: string;
  slug: string;
  category: string;
  subCategory: string;
  shortDescription: string;
  detailedDescription: string;
  videoUrl?: string;
  brand?: string;
  warranty?: string;
  tags: string[];
  colors: string[];
  sizes: string[];
  customSpecifications: ProductSpecification[];
  customProperties: ProductProperty[];
  currency: string;
  regularPriceMinor: number;
  salePriceMinor: number;
  stock: number;
  cashOnDelivery: boolean;
  status: "Active" | "Draft";
  /** Optional limited-time offer window; both or neither, end after start. */
  startingDate?: Date | null;
  endingDate?: Date | null;
  images: { fileId: string; url: string }[];
  discountCodeIds: string[];
}

export class SlugTakenError extends Error {
  constructor() {
    super("Slug already exists");
  }
}

export class ImageAlreadyUsedError extends Error {
  constructor() {
    super("An image is already attached to another product");
  }
}

/** A product row plus its images and attached discount codes, in one query. */
const PRODUCT_SELECT = `
  SELECT
    p.id, p.shop_id AS "shopId", p.title, p.slug, p.category,
    p.sub_category AS "subCategory", p.short_description AS "shortDescription",
    p.detailed_description AS "detailedDescription", p.video_url AS "videoUrl",
    p.brand, p.warranty, p.tags, p.colors, p.sizes,
    p.custom_specifications AS "customSpecifications",
    p.custom_properties AS "customProperties",
    p.currency, p.regular_price_minor AS "regularPriceMinor",
    ${effectivePriceSql("p")} AS "salePriceMinor", p.sale_price_minor AS "normalPriceMinor",
    p.offer_price_minor AS "offerPriceMinor", p.stock,
    p.cash_on_delivery AS "cashOnDelivery", p.status,
    p.starting_date AS "startingDate", p.ending_date AS "endingDate",
    p.rating::float8 AS rating, p.review_count AS "reviewCount", p.total_sales AS "totalSales",
    p.deleted_at AS "deletedAt", p.purge_after AS "purgeAfter",
    p.removed_at AS "removedAt", p.removal_reason AS "removalReason",
    p.created_at AS "createdAt", p.updated_at AS "updatedAt",
    COALESCE((
      SELECT json_agg(json_build_object(
               'id', i.id, 'fileId', i.file_id, 'url', i.url, 'position', i.position)
             ORDER BY i.position, i.created_at)
      FROM product_images i WHERE i.product_id = p.id
    ), '[]'::json) AS images,
    ARRAY(
      SELECT pdc.discount_code_id FROM product_discount_codes pdc
      WHERE pdc.product_id = p.id
    ) AS "discountCodeIds"`;

const SHOP_SUMMARY = `
    json_build_object(
      'id', s.id, 'name', s.name, 'address', s.address,
      'rating', s.rating::float8, 'avatarUrl', s.avatar_url
    ) AS shop`;

/** Live = visible to buyers. */
const LIVE = liveProductSql("p");

// ------------------------------------------------------------------ write

const insertProduct = async (client: PoolClient, input: CreateProductInput) => {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO products (
       shop_id, title, slug, category, sub_category, short_description,
       detailed_description, video_url, brand, warranty, tags, colors, sizes,
       custom_specifications, custom_properties, currency, regular_price_minor,
       sale_price_minor, stock, cash_on_delivery, status, starting_date, ending_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14::jsonb, $15::jsonb, $16, $17, $18, $19, $20, $21, $22, $23)
     RETURNING id`,
    [
      input.shopId,
      input.title,
      input.slug,
      input.category,
      input.subCategory,
      input.shortDescription,
      input.detailedDescription,
      input.videoUrl ?? null,
      input.brand ?? null,
      input.warranty ?? null,
      input.tags,
      input.colors,
      input.sizes,
      JSON.stringify(input.customSpecifications),
      JSON.stringify(input.customProperties),
      input.currency,
      input.regularPriceMinor,
      input.salePriceMinor,
      input.stock,
      input.cashOnDelivery,
      input.status,
      input.startingDate ?? null,
      input.endingDate ?? null,
    ],
    client,
  );
  return row!.id;
};

/**
 * Creates a product with its images and discount codes atomically. Discount
 * codes must already have been checked to belong to the shop's seller.
 */
export const createProduct = async (input: CreateProductInput): Promise<Product> => {
  try {
    return await withTransaction(async (client) => {
      // Only listed categories; held until commit so an admin rename waits.
      await lockListedCategory(client, input.category, input.subCategory);
      const productId = await insertProduct(client, input);

      if (input.images.length > 0) {
        await client.query(
          `INSERT INTO product_images (product_id, file_id, url, position)
           SELECT $1, image.file_id, image.url, image.position - 1
           FROM unnest($2::text[], $3::text[]) WITH ORDINALITY
                AS image(file_id, url, position)`,
          [productId, input.images.map((i) => i.fileId), input.images.map((i) => i.url)],
        );
      }

      if (input.discountCodeIds.length > 0) {
        await client.query(
          `INSERT INTO product_discount_codes (product_id, discount_code_id)
           SELECT $1, unnest($2::uuid[])`,
          [productId, input.discountCodeIds],
        );
      }

      const product = await queryOne<Product>(
        `${PRODUCT_SELECT} FROM products p WHERE p.id = $1`,
        [productId],
        client,
      );
      return product!;
    });
  } catch (error) {
    if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "products_slug_key")) {
      throw new SlugTakenError();
    }
    if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "product_images_file_id_key")) {
      throw new ImageAlreadyUsedError();
    }
    throw error;
  }
};

export interface UpdateProductInput extends Omit<
  CreateProductInput,
  "currency" | "startingDate" | "endingDate" | "slug"
> {
  productId: string;
  /** The stock the seller saw. A sale since then is never overwritten. */
  expectedStock: number;
  /** Images the caller checked as already on this product (the rest were checked as the seller's uploads). */
  keptFileIds: string[];
}

/** An image the caller saw on the product was removed by another save meanwhile. */
export class ProductChangedError extends Error {
  constructor() {
    super("The product was changed by another save");
  }
}

/**
 * A stored image file that orders still show (their copy of the product's
 * first image), matched without ImageKit's ?tr= effects: its file must stay.
 */
const imageInOrdersSql = (productId: string, url: string) =>
  `EXISTS (SELECT 1 FROM order_items oi
           WHERE oi.product_id = ${productId} AND split_part(oi.image_url, '?', 1) = split_part(${url}, '?', 1))`;

export type UpdateProductResult =
  /** `removedFileIds`: images taken off the product whose files nothing uses any more. */
  | { status: "updated"; product: Product; removedFileIds: string[] }
  | { status: "not_found" }
  /** The seller changed the stock, and it also changed (a sale) since they opened the product. */
  | { status: "stock_changed"; stock: number }
  /** A running or coming offer must stay below the selling price. */
  | { status: "below_offer"; offerPriceMinor: number };

/**
 * Saves a seller's edit of their own product (not deleted) atomically: its
 * details, prices, stock, images (in the given order) and discount codes.
 * The slug (orders and shared links use it), currency and offer window are
 * kept. A stock the seller left alone stays as it is now (sales meanwhile
 * count). Returns the images no longer used, whose stored files the caller
 * deletes once this has committed. Images and discount codes must already
 * have been checked to be the seller's.
 */
export const updateShopProduct = (input: UpdateProductInput): Promise<UpdateProductResult> =>
  withTransaction(async (client): Promise<UpdateProductResult> => {
    const current = await queryOne<{ stock: number; offerPriceMinor: number | null; offerOk: boolean }>(
      `SELECT stock, offer_price_minor AS "offerPriceMinor",
                (offer_price_minor IS NULL OR ending_date <= now() OR offer_price_minor < $3) AS "offerOk"
         FROM products WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
         FOR UPDATE`,
      [input.productId, input.shopId, input.salePriceMinor],
      client,
    );
    if (!current) return { status: "not_found" };
    const stockEdited = input.stock !== input.expectedStock;
    if (stockEdited && current.stock !== input.expectedStock && input.stock !== current.stock) {
      return { status: "stock_changed", stock: current.stock };
    }
    const stock = stockEdited ? input.stock : current.stock;

    // The images the caller saw on the product must still be there (another save may have removed them).
    const kept = await queryOne<{ count: number }>(
      "SELECT count(*)::int AS count FROM product_images WHERE product_id = $1 AND file_id = ANY($2::text[])",
      [input.productId, input.keptFileIds],
      client,
    );
    if (kept!.count !== new Set(input.keptFileIds).size) throw new ProductChangedError();
    if (!current.offerOk) return { status: "below_offer", offerPriceMinor: current.offerPriceMinor! };

    await lockListedCategory(client, input.category, input.subCategory);
    await client.query(
      `UPDATE products SET
           title = $3, category = $4, sub_category = $5, short_description = $6,
           detailed_description = $7, video_url = $8, brand = $9, warranty = $10, tags = $11,
           colors = $12, sizes = $13, custom_specifications = $14::jsonb, custom_properties = $15::jsonb,
           regular_price_minor = $16, sale_price_minor = $17, stock = $18, cash_on_delivery = $19, status = $20
         WHERE id = $1 AND shop_id = $2`,
      [
        input.productId,
        input.shopId,
        input.title,
        input.category,
        input.subCategory,
        input.shortDescription,
        input.detailedDescription,
        input.videoUrl ?? null,
        input.brand ?? null,
        input.warranty ?? null,
        input.tags,
        input.colors,
        input.sizes,
        JSON.stringify(input.customSpecifications),
        JSON.stringify(input.customProperties),
        input.regularPriceMinor,
        input.salePriceMinor,
        stock,
        input.cashOnDelivery,
        input.status,
      ],
    );

    const removed = await query<{ fileId: string; inOrders: boolean }>(
      `DELETE FROM product_images img WHERE img.product_id = $1 AND NOT (img.file_id = ANY($2::text[]))
         RETURNING img.file_id AS "fileId", ${imageInOrdersSql("img.product_id", "img.url")} AS "inOrders"`,
      [input.productId, input.images.map((i) => i.fileId)],
      client,
    );
    // Kept images take their new place and address (e.g. an enhancement); new ones are added.
    await client.query(
      `INSERT INTO product_images (product_id, file_id, url, position)
         SELECT $1, image.file_id, image.url, image.position - 1
         FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS image(file_id, url, position)
         ON CONFLICT (file_id) DO UPDATE SET url = EXCLUDED.url, position = EXCLUDED.position
           WHERE product_images.product_id = EXCLUDED.product_id`,
      [input.productId, input.images.map((i) => i.fileId), input.images.map((i) => i.url)],
    );
    const attached = await queryOne<{ count: number }>(
      "SELECT count(*)::int AS count FROM product_images WHERE product_id = $1",
      [input.productId],
      client,
    );
    // An image of another product would have been skipped by the upsert above.
    if (attached!.count !== input.images.length) throw new ImageAlreadyUsedError();

    await client.query("DELETE FROM product_discount_codes WHERE product_id = $1", [input.productId]);
    if (input.discountCodeIds.length > 0) {
      await client.query(
        `INSERT INTO product_discount_codes (product_id, discount_code_id)
           SELECT $1, unnest($2::uuid[])`,
        [input.productId, input.discountCodeIds],
      );
    }

    const product = await queryOne<Product>(
      `${PRODUCT_SELECT} FROM products p WHERE p.id = $1`,
      [input.productId],
      client,
    );
    return {
      status: "updated",
      product: product!,
      removedFileIds: removed.filter((r) => !r.inOrders).map((r) => r.fileId),
    };
  });

export type SoftDeleteResult =
  | { status: "deleted"; purgeAfter: Date }
  | { status: "already_deleted" }
  | { status: "not_found" };

/** Soft-deletes a product of the given shop. Other shops' products are "not_found". */
export const softDeleteShopProduct = async (
  productId: string,
  shopId: string,
  purgeAfter: Date,
  db?: Queryable,
): Promise<SoftDeleteResult> => {
  const updated = await queryOne<{ purgeAfter: Date }>(
    `UPDATE products SET deleted_at = now(), purge_after = $3
     WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
     RETURNING purge_after AS "purgeAfter"`,
    [productId, shopId, purgeAfter],
    db,
  );
  if (updated) return { status: "deleted", purgeAfter: updated.purgeAfter };

  const existing = await queryOne<{ id: string }>(
    "SELECT id FROM products WHERE id = $1 AND shop_id = $2",
    [productId, shopId],
    db,
  );
  return existing ? { status: "already_deleted" } : { status: "not_found" };
};

export type RestoreResult = "restored" | "not_deleted" | "not_found";

/** Restores a soft-deleted product of the given shop before it is purged. */
export const restoreShopProduct = async (
  productId: string,
  shopId: string,
  db?: Queryable,
): Promise<RestoreResult> => {
  const restored = await queryOne<{ id: string }>(
    `UPDATE products SET deleted_at = NULL, purge_after = NULL
     WHERE id = $1 AND shop_id = $2 AND deleted_at IS NOT NULL
     RETURNING id`,
    [productId, shopId],
    db,
  );
  if (restored) return "restored";

  const existing = await queryOne<{ id: string }>(
    "SELECT id FROM products WHERE id = $1 AND shop_id = $2",
    [productId, shopId],
    db,
  );
  return existing ? "not_deleted" : "not_found";
};

/**
 * Permanently deletes up to `limit` products whose restore window has
 * passed, returning the ImageKit file ids of their images so the caller can
 * delete the stored files. SKIP LOCKED lets several workers run safely.
 */
export const purgeExpiredProducts = async (
  limit: number,
  db?: Queryable,
): Promise<{ productId: string; imageFileIds: string[] }[]> =>
  query<{ productId: string; imageFileIds: string[] }>(
    `WITH expired AS (
       SELECT id FROM products
       WHERE deleted_at IS NOT NULL AND purge_after < now()
       ORDER BY purge_after
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     ),
     files AS (
       -- Files that orders still show are kept.
       SELECT e.id AS product_id,
              ARRAY(SELECT i.file_id FROM product_images i
                    WHERE i.product_id = e.id AND NOT ${imageInOrdersSql("i.product_id", "i.url")}) AS file_ids
       FROM expired e
     ),
     removed AS (
       DELETE FROM products p USING expired e WHERE p.id = e.id RETURNING p.id
     )
     SELECT f.product_id AS "productId", f.file_ids AS "imageFileIds"
     FROM files f JOIN removed r ON r.id = f.product_id`,
    [limit],
    db,
  );

// ------------------------------------------------------------------- read

/** A shop's own products (including drafts and soft-deleted), newest first. */
export const listShopProducts = (shopId: string, db?: Queryable) =>
  query<Product>(
    `${PRODUCT_SELECT} FROM products p WHERE p.shop_id = $1 ORDER BY p.created_at DESC`,
    [shopId],
    db,
  );

/** One product of this shop (not deleted), or null: the shop check is part of the query. */
export const findShopProduct = (shopId: string, productId: string, db?: Queryable) =>
  queryOne<{ id: string; title: string; stock: number }>(
    "SELECT id, title, stock FROM products WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL",
    [productId, shopId],
    db,
  );

/**
 * Sets a product's stock only if it is still `expectedStock` (so a sale made
 * in between is never overwritten). False if it changed or is not this shop's.
 */
export const setShopProductStock = async (
  input: { shopId: string; productId: string; expectedStock: number; stock: number },
  db?: Queryable,
) =>
  (
    await query(
      `UPDATE products SET stock = $4
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL AND stock = $3
       RETURNING id`,
      [input.productId, input.shopId, input.expectedStock, input.stock],
      db,
    )
  ).length === 1;

/**
 * Sets a product's prices only if both are still what the seller reviewed
 * and any running or coming offer stays below the new selling price.
 * False if they changed, or the product is not this shop's.
 */
export const setShopProductPrices = async (
  input: {
    shopId: string;
    productId: string;
    expected: { saleMinor: number; regularMinor: number };
    saleMinor: number;
    regularMinor: number;
  },
  db?: Queryable,
) =>
  (
    await query(
      `UPDATE products SET sale_price_minor = $5, regular_price_minor = $6
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL AND sale_price_minor = $3 AND regular_price_minor = $4
         -- A running or coming offer must stay below the selling price.
         AND (offer_price_minor IS NULL OR ending_date <= now() OR offer_price_minor < $5)
       RETURNING id`,
      [input.productId, input.shopId, input.expected.saleMinor, input.expected.regularMinor, input.saleMinor, input.regularMinor],
      db,
    )
  ).length === 1;

/** Sets a product's short description only if it is still `expected`. */
export const setShopProductShortDescription = async (
  input: { shopId: string; productId: string; expected: string; text: string },
  db?: Queryable,
) =>
  (
    await query(
      `UPDATE products SET short_description = $4
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL AND short_description = $3
       RETURNING id`,
      [input.productId, input.shopId, input.expected, input.text],
      db,
    )
  ).length === 1;

/** Publishes a draft of this shop that has at least one image and was not taken down by Ebuy. False otherwise. */
export const publishShopDraft = async (input: { shopId: string; productId: string }, db?: Queryable) =>
  (
    await query(
      `UPDATE products p SET status = 'Active'
       WHERE p.id = $1 AND p.shop_id = $2 AND p.deleted_at IS NULL AND p.status = 'Draft' AND p.removed_at IS NULL
         AND EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = p.id)
       RETURNING p.id`,
      [input.productId, input.shopId],
      db,
    )
  ).length === 1;

/** One of the shop's products (drafts too, not deleted), in full; null if not theirs. */
export const findShopProductDetails = (shopId: string, productId: string, db?: Queryable) =>
  queryOne<Product>(
    `${PRODUCT_SELECT} FROM products p WHERE p.id = $1 AND p.shop_id = $2 AND p.deleted_at IS NULL`,
    [productId, shopId],
    db,
  );

export type LiveProductOrder = "latest" | "top_sales";

const ORDER_BY: Record<LiveProductOrder, string> = {
  latest: "p.created_at DESC, p.id",
  top_sales: "p.total_sales DESC, p.created_at DESC, p.id",
};

/** Products visible to buyers, with images and shop, in a single query. */
export const listLiveProducts = (
  options: { order: LiveProductOrder; limit: number; offset: number },
  db?: Queryable,
) =>
  query<ProductWithShop>(
    `${PRODUCT_SELECT}, ${SHOP_SUMMARY}
     FROM products p JOIN shops s ON s.id = p.shop_id
     WHERE ${LIVE}
     ORDER BY ${ORDER_BY[options.order]}
     LIMIT $1 OFFSET $2`,
    [options.limit, options.offset],
    db,
  );

export const countLiveProducts = async (db?: Queryable): Promise<number> => {
  const row = await queryOne<{ count: number }>(
    `SELECT count(*)::int AS count FROM products p WHERE ${LIVE}`,
    [],
    db,
  );
  return row?.count ?? 0;
};

export type BrowseSort = "latest" | "top_sales" | "price_asc" | "price_desc";

const BROWSE_ORDER_BY: Record<BrowseSort, string> = {
  latest: "p.created_at DESC, p.id",
  top_sales: "p.total_sales DESC, p.created_at DESC, p.id",
  price_asc: `${effectivePriceSql("p")} ASC, p.id`,
  price_desc: `${effectivePriceSql("p")} DESC, p.id`,
};

export interface BrowseFilters {
  /** Any of these categories (empty or omitted: all). */
  categories?: string[];
  /** Products offered in any of these colours. */
  colors?: string[];
  /** Products offered in any of these sizes. */
  sizes?: string[];
  /** Price bounds in minor units of `currency`; other currencies are excluded when set. */
  minPriceMinor?: number;
  maxPriceMinor?: number;
  currency: string;
  shopId?: string;
  /** Only products whose limited-time offer window is open now. */
  offersOnly?: boolean;
  sort: BrowseSort;
  limit: number;
  offset: number;
}

const browseWhere = `${LIVE}
  AND (cardinality($1::text[]) = 0 OR p.category = ANY ($1))
  AND (cardinality($2::text[]) = 0 OR p.colors && $2)
  AND (cardinality($3::text[]) = 0 OR p.sizes && $3)
  AND ($4::bigint IS NULL OR (p.currency = $6 AND ${effectivePriceSql("p")} >= $4))
  AND ($5::bigint IS NULL OR (p.currency = $6 AND ${effectivePriceSql("p")} <= $5))
  AND ($7::uuid IS NULL OR p.shop_id = $7)
  AND (NOT $8 OR ${offerOpenSql("p")})`;

const browseParams = (filters: BrowseFilters) => [
  filters.categories ?? [],
  filters.colors ?? [],
  filters.sizes ?? [],
  filters.minPriceMinor ?? null,
  filters.maxPriceMinor ?? null,
  filters.currency,
  filters.shopId ?? null,
  filters.offersOnly ?? false,
];

/** A filtered page of live products plus the total number of matches. */
export const browseLiveProducts = async (filters: BrowseFilters, db?: Queryable) => {
  const params = browseParams(filters);
  const [items, count] = await Promise.all([
    query<ProductWithShop>(
      `${PRODUCT_SELECT}, ${SHOP_SUMMARY}
       FROM products p JOIN shops s ON s.id = p.shop_id
       WHERE ${browseWhere}
       ORDER BY ${BROWSE_ORDER_BY[filters.sort]}
       LIMIT $9 OFFSET $10`,
      [...params, filters.limit, filters.offset],
      db,
    ),
    queryOne<{ total: number }>(
      `SELECT count(*)::int AS total FROM products p WHERE ${browseWhere}`,
      params,
      db,
    ),
  ]);
  return { items, total: count?.total ?? 0 };
};

export interface BrowseFacets {
  colors: string[];
  sizes: string[];
  /** Highest live price in minor units of `currency`, or 0 when there is none. */
  maxPriceMinor: number;
}

/** Values the storefront offers as filters, drawn from live products. */
export const getBrowseFacets = async (currency: string, db?: Queryable): Promise<BrowseFacets> => {
  const row = await queryOne<BrowseFacets>(
    `SELECT
       ARRAY(SELECT DISTINCT c FROM products p, unnest(p.colors) c WHERE ${LIVE} ORDER BY c)
         AS colors,
       ARRAY(SELECT DISTINCT z FROM products p, unnest(p.sizes) z WHERE ${LIVE} ORDER BY z)
         AS sizes,
       COALESCE((SELECT max(${effectivePriceSql("p")}) FROM products p
                 WHERE ${LIVE} AND p.currency = $1), 0) AS "maxPriceMinor"`,
    [currency],
    db,
  );
  return row ?? { colors: [], sizes: [], maxPriceMinor: 0 };
};

/** Live products by id, in the order given (for ranked lists such as recommendations). */
export const findLiveProductsByIds = (ids: string[], db?: Queryable) =>
  ids.length === 0
    ? Promise.resolve([] as ProductWithShop[])
    : query<ProductWithShop>(
        `${PRODUCT_SELECT}, ${SHOP_SUMMARY}
         FROM products p JOIN shops s ON s.id = p.shop_id
         WHERE p.id = ANY ($1::uuid[]) AND ${LIVE}
         ORDER BY array_position($1::uuid[], p.id)`,
        [ids],
        db,
      );

export const findLiveProductBySlug = (slug: string, db?: Queryable) =>
  queryOne<ProductWithShop>(
    `${PRODUCT_SELECT}, ${SHOP_SUMMARY}
     FROM products p JOIN shops s ON s.id = p.shop_id
     WHERE p.slug = $1 AND ${LIVE}`,
    [slug],
    db,
  );

/** Minimal product reference used by analytics; includes soft-deleted products. */
export const findProductShopId = async (productId: string, db?: Queryable) => {
  const row = await queryOne<{ shopId: string }>(
    `SELECT shop_id AS "shopId" FROM products WHERE id = $1 AND deleted_at IS NULL`,
    [productId],
    db,
  );
  return row?.shopId ?? null;
};

export interface ProductSearchResult {
  id: string;
  title: string;
  slug: string;
  currency: string;
  salePriceMinor: number;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Case-insensitive title match or exact tag match among live products. */
export const searchLiveProducts = (term: string, limit: number, db?: Queryable) =>
  query<ProductSearchResult>(
    `SELECT p.id, p.title, p.slug, p.currency, ${effectivePriceSql("p")} AS "salePriceMinor"
     FROM products p
     WHERE ${LIVE} AND (p.title ILIKE $1 OR $2 = ANY (p.tags))
     ORDER BY p.total_sales DESC, p.title
     LIMIT $3`,
    [`%${escapeLike(term)}%`, term.toLowerCase(), limit],
    db,
  );

/**
 * Live products matching words in the title or a tag, optionally in one
 * category and up to a price (in minor units of `currency`), best sellers
 * first. Filters apply before the limit, so matches are never missed.
 */
/** Words that say nothing about which product is meant. */
const FILLER_WORDS = new Set([
  "a", "an", "and", "any", "best", "buy", "can", "cheap", "for", "from", "get", "good", "have", "i", "in", "is", "me",
  "my", "need", "new", "nice", "of", "on", "or", "please", "show", "some", "the", "to", "under", "want", "with", "you",
]);

/** "hats" → "hat", "shoes" → "shoe", "dresses" → "dress", "watches" → "watch"; short words stay. */
const singular = (word: string) => {
  if (word.length > 4 && /(ches|shes|xes|zes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
};

/** The words of a search worth matching, singular, at most six. */
export const searchWords = (term: string) => {
  const words = term
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 2 && !FILLER_WORDS.has(word))
    .map(singular);
  return [...new Set(words)].slice(0, 6);
};

/**
 * Live products matching a search, most matching words first, with the
 * category and price filters applied in SQL before the limit (so matches
 * are never cut off). Each word is looked for in the title, category,
 * subcategory, brand and tags; plurals match singulars ("hats" finds "Red Hat").
 */
export const searchLiveProductIds = (
  filters: { term: string; category?: string; maxPriceMinor?: number; currency: string; limit: number },
  db?: Queryable,
) => {
  const words = searchWords(filters.term);
  const patterns = (words.length > 0 ? words : [filters.term.toLowerCase()]).map((word) => `%${escapeLike(word)}%`);
  return query<{ id: string }>(
    `SELECT p.id
     FROM products p
     JOIN unnest($1::text[]) AS w(pattern)
       ON p.title ILIKE w.pattern OR p.category ILIKE w.pattern OR p.sub_category ILIKE w.pattern
          OR COALESCE(p.brand, '') ILIKE w.pattern
          OR EXISTS (SELECT 1 FROM unnest(p.tags) AS tag WHERE tag ILIKE w.pattern)
     WHERE ${LIVE}
       AND ($2::text IS NULL OR p.category = $2)
       AND ($3::bigint IS NULL OR (p.currency = $4 AND ${effectivePriceSql("p")} <= $3))
     GROUP BY p.id, p.total_sales, p.title
     ORDER BY count(*) DESC, p.total_sales DESC, p.title
     LIMIT $5`,
    [patterns, filters.category ?? null, filters.maxPriceMinor ?? null, filters.currency, filters.limit],
    db,
  );
};

/** Which shop's product, if any, an uploaded image is attached to. */
export const findImageAttachment = (fileId: string, db?: Queryable) =>
  queryOne<{ imageId: string; shopId: string }>(
    `SELECT i.id AS "imageId", p.shop_id AS "shopId"
     FROM product_images i JOIN products p ON p.id = i.product_id
     WHERE i.file_id = $1`,
    [fileId],
    db,
  );

/** Removes an image record if it belongs to one of the shop's products. */
export const deleteShopProductImage = async (
  fileId: string,
  shopId: string,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    `DELETE FROM product_images i USING products p
     WHERE i.product_id = p.id AND i.file_id = $1 AND p.shop_id = $2
     RETURNING i.id`,
    [fileId, shopId],
    db,
  );
  return row !== null;
};
