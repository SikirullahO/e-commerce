import { query, queryOne, Queryable } from "../index";
import type { DeliveryRates, NigerianState } from "../../utils/shipping";

/**
 * Shops' own delivery prices. The shop always comes from the seller's
 * session; checkout reads the prices of the shops in the buyer's cart.
 */

export interface ShopDeliveryRates extends DeliveryRates {
  shopId: string;
  updatedAt: Date;
}

// bigint columns come back as strings; the cap (₦500,000) keeps them safe integers.
const COLUMNS = `shop_id AS "shopId", origin_state AS "originState",
  same_state_minor::int AS "sameStateMinor", same_region_minor::int AS "sameRegionMinor",
  elsewhere_minor::int AS "elsewhereMinor", updated_at AS "updatedAt"`;

export const findDeliveryRates = (shopId: string, db?: Queryable) =>
  queryOne<ShopDeliveryRates>(`SELECT ${COLUMNS} FROM shop_delivery_rates WHERE shop_id = $1`, [shopId], db);

/** The prices of several shops (shops without any are left out: they use the flat fee). */
export const deliveryRatesFor = async (shopIds: string[], db?: Queryable) =>
  new Map(
    (await query<ShopDeliveryRates>(`SELECT ${COLUMNS} FROM shop_delivery_rates WHERE shop_id = ANY($1::uuid[])`, [shopIds], db)).map(
      (rates) => [rates.shopId, rates] as const,
    ),
  );

export const saveDeliveryRates = (shopId: string, rates: DeliveryRates, db?: Queryable) =>
  queryOne<ShopDeliveryRates>(
    `INSERT INTO shop_delivery_rates (shop_id, origin_state, same_state_minor, same_region_minor, elsewhere_minor)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (shop_id) DO UPDATE SET origin_state = EXCLUDED.origin_state, same_state_minor = EXCLUDED.same_state_minor,
       same_region_minor = EXCLUDED.same_region_minor, elsewhere_minor = EXCLUDED.elsewhere_minor
     RETURNING ${COLUMNS}`,
    [shopId, rates.originState satisfies NigerianState, rates.sameStateMinor, rates.sameRegionMinor, rates.elsewhereMinor],
    db,
  ) as Promise<ShopDeliveryRates>;

/** Back to the platform's flat fee. */
export const removeDeliveryRates = async (shopId: string, db?: Queryable) =>
  (await query("DELETE FROM shop_delivery_rates WHERE shop_id = $1 RETURNING shop_id", [shopId], db)).length === 1;
