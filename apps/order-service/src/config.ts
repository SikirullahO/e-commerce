import { DEFAULT_CURRENCY, toMinorUnits } from "@packages/utils/money";
import { activeProviderId } from "@packages/payments";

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

/** Days after delivery a buyer can ask for a return (or take a problem to Ebuy). */
const returnWindowDays = integerSetting("RETURN_WINDOW_DAYS", 7, 0, 60);
/** Days after a seller declines a request during which the buyer can take it to Ebuy. */
const escalationDays = integerSetting("CASE_ESCALATION_DAYS", 7, 1, 60);

export const orderConfig = {
  /** The provider new online payments go through (PAYMENT_PROVIDER, default Paystack). */
  paymentProvider: activeProviderId(),
  /** Platform commission on goods, in basis points (100 = 1%). */
  commissionBps: integerSetting("PLATFORM_COMMISSION_BPS", 0, 0, 10_000),
  /** Flat shipping fee charged per shop in an order, in minor units. */
  shippingPerShopMinor: amountSetting("SHIPPING_FLAT_FEE_PER_SHOP", DEFAULT_CURRENCY),
  /** Minutes stock stays reserved for an unpaid online order. */
  reservationMinutes: integerSetting("ORDER_RESERVATION_MINUTES", 30, 5, 24 * 60),
  /**
   * Days after delivery before a seller's held share is due. Never shorter
   * than the return and escalation windows, so money is not paid out while a
   * buyer can still ask for some of it back.
   */
  payoutHoldDays: Math.max(integerSetting("PAYOUT_HOLD_DAYS", 3, 0, 60), returnWindowDays, escalationDays),
  /** Rules for cancellation requests, returns and disputes. */
  casePolicy: {
    returnWindowDays,
    /** Days a seller has to answer a request before the buyer can take it to Ebuy. */
    answerDays: integerSetting("CASE_ANSWER_DAYS", 3, 1, 30),
    escalationDays,
  },
};
