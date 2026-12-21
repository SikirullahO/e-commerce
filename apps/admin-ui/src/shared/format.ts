import { AxiosError } from "axios";

export const money = (amount: number, currency = "NGN") =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

/** Decimal places a currency uses (NGN 2, JPY 0, KWD 3). */
export const currencyDigits = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** An amount stored in minor units (e.g. kobo), shown in the currency. */
export const moneyFromMinor = (amountMinor: number, currency: string) =>
  money(amountMinor / 10 ** currencyDigits(currency), currency);

/** Dates from the API are UTC; the team works in Lagos time. */
export const formatDateTime = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(
        new Date(iso),
      )
    : "—";

export const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

export const ORDER_STATUS: Record<string, { text: string; style: string }> = {
  pending_payment: { text: "Awaiting payment", style: "bg-amber-500/15 text-amber-300" },
  confirmed: { text: "Pay on delivery", style: "bg-sky-500/15 text-sky-300" },
  paid: { text: "Paid", style: "bg-emerald-500/15 text-emerald-300" },
  cancelled: { text: "Cancelled", style: "bg-slate-500/20 text-slate-300" },
  expired: { text: "Expired", style: "bg-slate-500/20 text-slate-400" },
};

export const SHOP_ORDER_STATUS: Record<string, string> = {
  awaiting_payment: "Awaiting payment",
  processing: "To pack",
  packed: "Packed",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const PAYMENT_STATUS: Record<string, string> = {
  initialized: "Started",
  succeeded: "Succeeded",
  failed: "Failed",
  abandoned: "Abandoned",
};

/** A seller's standing; suspension overrides verification. */
export const sellerStatus = (seller: { verificationStatus: string; suspendedAt: string | null }) =>
  seller.suspendedAt
    ? { text: "Suspended", style: "bg-red-500/15 text-red-300" }
    : (
        {
          pending: { text: "Awaiting review", style: "bg-amber-500/15 text-amber-300" },
          verified: { text: "Verified", style: "bg-emerald-500/15 text-emerald-300" },
          rejected: { text: "Needs changes", style: "bg-slate-500/20 text-slate-300" },
        } as Record<string, { text: string; style: string }>
      )[seller.verificationStatus] ?? { text: seller.verificationStatus, style: "bg-slate-800 text-slate-300" };

/** Why a payment is owed back, in plain words. */
export const REFUND_REASON: Record<string, string> = {
  amount_mismatch: "The amount paid did not match the order",
  duplicate_payment: "The order had already been paid",
  order_not_payable: "Paid after the order had expired or been cancelled",
};
