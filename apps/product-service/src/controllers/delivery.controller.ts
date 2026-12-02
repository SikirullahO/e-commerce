import { NextFunction, Request, Response } from "express";
import { AuthError, ForbiddenError, NotFoundError, ValidationError } from "@packages/error-handler";
import { findDeliveryRates, removeDeliveryRates, saveDeliveryRates, ShopDeliveryRates } from "@packages/db/repositories/delivery-rates";
import { DEFAULT_CURRENCY, fromMinorUnits, toMinorUnits } from "@packages/utils/money";
import { flatShippingFeeMinor, NIGERIAN_STATES, NigerianState, REGIONS } from "@packages/utils/shipping";

/**
 * A shop's own delivery prices: its home state and what it charges to the
 * same state, the same region and the rest of Nigeria (or that it does not
 * deliver there). Without prices the platform's flat fee applies.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** The standard fee, read exactly as checkout reads it. */
const FLAT_FEE_MINOR = flatShippingFeeMinor();
/** The most a shop may charge for one delivery (matches the database limit). */
const MAX_FEE_MINOR = toMinorUnits("500000", DEFAULT_CURRENCY);

const ownShopId = (req: Request) => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
  return req.seller.shop.id;
};

const naira = (minor: number | null) => (minor === null ? null : fromMinorUnits(minor, DEFAULT_CURRENCY));

const regionOf = (state: NigerianState) => (Object.keys(REGIONS) as (keyof typeof REGIONS)[]).find((r) => (REGIONS[r] as readonly string[]).includes(state))!;

const view = (rates: ShopDeliveryRates | null) => ({
  flatFee: naira(FLAT_FEE_MINOR),
  states: NIGERIAN_STATES,
  rates: rates && {
    originState: rates.originState,
    region: regionOf(rates.originState),
    sameState: naira(rates.sameStateMinor),
    sameRegion: naira(rates.sameRegionMinor),
    elsewhere: naira(rates.elsewhereMinor),
    updatedAt: rates.updatedAt,
  },
});

/** A price in naira; null/"" only where `optional` (meaning "we don't deliver there"). */
const fee = (value: unknown, label: string, optional: boolean): number | null => {
  if (value === null || value === undefined || value === "") {
    if (optional) return null;
    throw new ValidationError(`Enter your ${label} price.`);
  }
  if (typeof value !== "number" && typeof value !== "string") throw new ValidationError(`The ${label} price must be an amount in naira.`);
  let minor: number;
  try {
    minor = toMinorUnits(value, DEFAULT_CURRENCY);
  } catch {
    throw new ValidationError(`The ${label} price must be an amount in naira, like 1500 or 1500.50.`);
  }
  if (minor > MAX_FEE_MINOR) throw new ValidationError(`The ${label} price can be at most ₦500,000.`);
  return minor;
};

/** GET /seller/shop/delivery */
export const getOwnDelivery = wrap(async (req, res) => {
  res.status(200).json({ success: true, ...view(await findDeliveryRates(ownShopId(req))) });
});

/** PUT /seller/shop/delivery { originState, sameState, sameRegion, elsewhere } */
export const putOwnDelivery = wrap(async (req, res) => {
  const shopId = ownShopId(req);
  const body = req.body ?? {};
  const originState = NIGERIAN_STATES.find((state) => state === body.originState);
  if (!originState) throw new ValidationError("Choose the state your shop sends parcels from.");
  const saved = await saveDeliveryRates(shopId, {
    originState,
    sameStateMinor: fee(body.sameState, "same-state", false)!,
    sameRegionMinor: fee(body.sameRegion, "same-region", true),
    elsewhereMinor: fee(body.elsewhere, "rest-of-Nigeria", true),
  });
  res.status(200).json({ success: true, ...view(saved) });
});

/** DELETE /seller/shop/delivery: back to the flat fee. */
export const deleteOwnDelivery = wrap(async (req, res) => {
  if (!(await removeDeliveryRates(ownShopId(req)))) throw new NotFoundError("Your shop uses the standard delivery fee already.");
  res.status(200).json({ success: true, ...view(null) });
});
