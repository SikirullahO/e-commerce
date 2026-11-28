/**
 * When buyers may see and buy a product: not deleted, published, and its
 * shop is open. Shared so the storefront, cart and checkout agree.
 * `alias` is the products table alias in the calling query.
 */
export const liveProductSql = (alias = "p") =>
  `${alias}.deleted_at IS NULL AND ${alias}.status = 'Active'
   AND NOT EXISTS (SELECT 1 FROM shops closed_shop
                   WHERE closed_shop.id = ${alias}.shop_id AND closed_shop.closed_at IS NOT NULL)`;

/** Open shops only (`alias` is the shops table alias). */
export const openShopSql = (alias = "s") => `${alias}.closed_at IS NULL`;
