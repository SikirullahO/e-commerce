/**
 * Splitting one order payment between sellers and the platform with a
 * Paystack dynamic split. Each seller whose bank is connected (has a
 * subaccount) receives exactly their payout for their part of the order:
 * goods and shipping less the platform commission, as recorded at checkout.
 * Everything else stays with the platform's main account, which also bears
 * Paystack's fee.
 */

export interface SplitPart {
  shopOrderId: string;
  /** The seller's payout for this shop order, in minor units. */
  sellerPayoutMinor: number;
  /** The seller's Paystack subaccount, or null if their bank is not connected. */
  subaccountCode: string | null;
}

export interface PaymentSplit {
  /** Sent to Paystack, or null when no seller can be paid through Paystack. */
  paystack: {
    type: "flat";
    bearer_type: "account";
    subaccounts: { subaccount: string; share: number }[];
  } | null;
  /** Kept in the record of the payment for reconciliation. */
  record: {
    paidBySplit: { shopOrderId: string; subaccountCode: string; shareMinor: number }[];
    /** Seller payouts that stay with the platform to be paid out manually. */
    manual: { shopOrderId: string; amountMinor: number }[];
    platformMinor: number;
    /** Why connected sellers are paid manually this time, if they are. */
    note?: "platform_share_below_fee";
  };
}

export class SplitError extends Error {}

/**
 * Paystack's fee for a local (NGN) card payment: 1.5% plus ₦100, the ₦100
 * waived under ₦2,500, capped at ₦2,000. Rounded up to be safe.
 */
export const estimatePaystackFeeMinor = (amountMinor: number) => {
  const percentage = Math.ceil(amountMinor * 0.015);
  const flat = amountMinor < 250_000 ? 0 : 10_000;
  return Math.min(percentage + flat, 200_000);
};

export const buildPaymentSplit = (totalMinor: number, parts: SplitPart[]): PaymentSplit => {
  if (!Number.isInteger(totalMinor) || totalMinor <= 0) {
    throw new SplitError("The payment total must be a positive whole number of minor units");
  }
  const paidBySplit: PaymentSplit["record"]["paidBySplit"] = [];
  const manual: PaymentSplit["record"]["manual"] = [];
  let payouts = 0;

  for (const part of parts) {
    if (!Number.isInteger(part.sellerPayoutMinor) || part.sellerPayoutMinor < 0) {
      throw new SplitError(`Invalid seller payout for shop order ${part.shopOrderId}`);
    }
    payouts += part.sellerPayoutMinor;
    if (part.sellerPayoutMinor === 0) continue;
    if (part.subaccountCode) {
      paidBySplit.push({
        shopOrderId: part.shopOrderId,
        subaccountCode: part.subaccountCode,
        shareMinor: part.sellerPayoutMinor,
      });
    } else {
      manual.push({ shopOrderId: part.shopOrderId, amountMinor: part.sellerPayoutMinor });
    }
  }
  if (payouts > totalMinor) {
    throw new SplitError("Seller payouts are more than the payment total");
  }

  // One subaccount may appear once per split: merge a seller's parts.
  const shares = new Map<string, number>();
  for (const item of paidBySplit) {
    shares.set(item.subaccountCode, (shares.get(item.subaccountCode) ?? 0) + item.shareMinor);
  }
  const splitTotal = [...shares.values()].reduce((sum, share) => sum + share, 0);

  // The platform's share pays Paystack's fee. If it cannot, take the whole
  // payment and pay the sellers manually rather than lose money on the order.
  if (shares.size > 0 && totalMinor - splitTotal < estimatePaystackFeeMinor(totalMinor)) {
    return {
      paystack: null,
      record: {
        paidBySplit: [],
        manual: [
          ...paidBySplit.map((item) => ({ shopOrderId: item.shopOrderId, amountMinor: item.shareMinor })),
          ...manual,
        ],
        platformMinor: totalMinor,
        note: "platform_share_below_fee",
      },
    };
  }

  return {
    paystack:
      shares.size === 0
        ? null
        : {
            type: "flat",
            bearer_type: "account",
            subaccounts: [...shares].map(([subaccount, share]) => ({ subaccount, share })),
          },
    record: { paidBySplit, manual, platformMinor: totalMinor - splitTotal },
  };
};
