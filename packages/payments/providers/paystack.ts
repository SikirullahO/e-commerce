import {
  createSubaccount,
  initializeTransaction,
  isValidWebhookSignature,
  listBanks,
  resolveAccount,
  updateSubaccount,
  verifyTransaction,
} from "../paystack";
import { buildPaymentSplit } from "../split";
import type { Bank, PaymentOutcome, PaymentProvider, PayoutProvider, SplitPlan } from "../provider";

/**
 * Paystack behind the provider interface: card and bank payments in NGN,
 * dynamic splits to sellers' subaccounts, and subaccounts as settlement
 * accounts.
 */

/** Paystack's statuses mapped to the provider-neutral outcome. */
export const paystackOutcome = (status: string): PaymentOutcome => {
  switch (status) {
    case "success":
      return "success";
    case "failed":
    case "reversed":
      return "failed";
    case "abandoned":
      return "abandoned";
    default:
      // ongoing, pending, processing, queued, send_otp… and anything new:
      // not final, so nothing is decided from it.
      return "pending";
  }
};

/** Paystack's test bank: test keys can verify account 0000000000 there. */
const TEST_BANK: Bank = { name: "Paystack Test Bank (test mode)", code: "001" };

export const paystackProvider: PaymentProvider & PayoutProvider = {
  id: "paystack",
  displayName: "Paystack",
  testBank: TEST_BANK,

  supportsCurrency: (currency) => currency === "NGN",

  planSplit: (totalMinor, shares): SplitPlan => {
    const split = buildPaymentSplit(
      totalMinor,
      shares.map((share) => ({
        shopOrderId: share.shopOrderId,
        sellerPayoutMinor: share.sellerPayoutMinor,
        subaccountCode: share.providerAccountCode,
      })),
    );
    return { instruction: split.paystack, record: split.record };
  },

  startCheckout: async (input) => {
    const { authorizationUrl } = await initializeTransaction({
      email: input.email,
      amountMinor: input.amountMinor,
      currency: input.currency,
      reference: input.reference,
      callbackUrl: input.callbackUrl,
      metadata: input.metadata,
      split: (input.split as Parameters<typeof initializeTransaction>[0]["split"]) ?? null,
    });
    return { authorizationUrl };
  },

  verify: async (reference) => {
    const verified = await verifyTransaction(reference);
    return {
      reference: verified.reference,
      outcome: paystackOutcome(verified.status),
      providerStatus: verified.status,
      amountMinor: verified.amountMinor,
      currency: verified.currency,
      raw: verified.raw,
    };
  },

  parseWebhook: (rawBody, header) => {
    if (!isValidWebhookSignature(rawBody, header("x-paystack-signature"))) return { status: "invalid_signature" };
    let event: unknown;
    try {
      event = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return { status: "malformed" };
    }
    if (typeof event !== "object" || event === null) return { status: "malformed" };
    const { event: name, data } = event as { event?: unknown; data?: unknown };
    const reference =
      typeof data === "object" && data !== null ? (data as { reference?: unknown }).reference : undefined;
    return {
      status: "ok",
      reference: name === "charge.success" && typeof reference === "string" ? reference : null,
    };
  },

  isTestMode: () => (process.env.PAYSTACK_SECRET_KEY ?? "").startsWith("sk_test_"),

  listBanks,

  resolveAccount,

  saveSettlementAccount: async (input, existingCode) => {
    const subaccount = {
      businessName: input.businessName,
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
      percentageCharge: input.platformPercentage,
    };
    const { subaccountCode } = existingCode
      ? await updateSubaccount(existingCode, subaccount)
      : await createSubaccount(subaccount);
    return subaccountCode;
  },
};
