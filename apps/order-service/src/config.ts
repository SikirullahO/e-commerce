import { DEFAULT_CURRENCY, toMinorUnits } from "@packages/utils/money";

/**
 * Order settings from the environment. Invalid values stop the service at
 * startup instead of silently producing wrong prices.
 */

const integerSetting = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number between ${min} and ${max}`);
  }
  return value;
};

const amountSetting = (name: string, currency: string) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return 0;
  try {
    return toMinorUnits(raw, currency);
  } catch {
    throw new Error(`${name} must be an amount in ${currency}, e.g. 1500 or 1500.50`);
  }
};

export const orderConfig = {
  /** Platform commission on goods, in basis points (100 = 1%). */
  commissionBps: integerSetting("PLATFORM_COMMISSION_BPS", 0, 0, 10_000),
  /** Flat shipping fee charged per shop in an order, in minor units. */
  shippingPerShopMinor: amountSetting("SHIPPING_FLAT_FEE_PER_SHOP", DEFAULT_CURRENCY),
  /** Minutes stock stays reserved for an unpaid online order. */
  reservationMinutes: integerSetting("ORDER_RESERVATION_MINUTES", 30, 5, 24 * 60),
  /** Days after delivery before a seller's held share is due (time for the buyer to report a problem). */
  payoutHoldDays: integerSetting("PAYOUT_HOLD_DAYS", 3, 0, 60),
};
