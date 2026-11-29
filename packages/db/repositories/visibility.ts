/**
 * Shops buyers may see: not closed, and the seller is verified and not
 * suspended (`alias` is the shops table alias in the calling query).
 */
export const openShopSql = (alias = "s") =>
  `${alias}.closed_at IS NULL
   AND EXISTS (SELECT 1 FROM sellers selling
               WHERE selling.id = ${alias}.seller_id
                 AND selling.verification_status = 'verified' AND selling.suspended_at IS NULL)`;

/**
 * When buyers may see and buy a product: not deleted, published, not taken
 * down by an admin, and its shop is open (see openShopSql). Shared so the storefront, cart and
 * checkout agree. `alias` is the products table alias in the calling query.
 */
export const liveProductSql = (alias = "p") =>
  `${alias}.deleted_at IS NULL AND ${alias}.status = 'Active' AND ${alias}.removed_at IS NULL
   AND EXISTS (SELECT 1 FROM shops live_shop
               WHERE live_shop.id = ${alias}.shop_id AND ${openShopSql("live_shop")})`;

/** True while the product's limited-time offer (event) window is open. */
export const offerOpenSql = (alias = "p") =>
  `(${alias}.starting_date <= now() AND ${alias}.ending_date > now())`;

/**
 * The price a buyer pays now: the event price while its window is open,
 * otherwise the normal sale price. Used for listing, sorting, the cart and
 * checkout, so all of them agree.
 */
export const effectivePriceSql = (alias = "p") =>
  `(CASE WHEN ${alias}.offer_price_minor IS NOT NULL AND ${offerOpenSql(alias)}
         THEN ${alias}.offer_price_minor ELSE ${alias}.sale_price_minor END)`;
