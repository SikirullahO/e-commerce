/**
 * The payment-provider interface. Services talk to a provider only through
 * these types, so a provider can be added (or swapped) without touching
 * order, payment or payout code. Paystack is the first implementation.
 *
 * Rules every provider follows:
 * - Amounts are integer minor units in the payment's currency.
 * - A payment is settled only from the provider's own verification API,
 *   never from what a browser or a webhook body claims.
 * - Webhooks are authenticated (signature) before anything is read from them.
 * - No card or bank secrets are stored; only provider references and codes.
 */

/**
 * Every payment provider. To add one: extend this union, implement it in
 * providers/, register it in index.ts, and add it to the CHECK constraints on
 * payments.provider and seller_payout_accounts.provider (a migration).
 */
export type PaymentProviderId = "paystack";

/** Provider-neutral result of verifying a payment. */
export type PaymentOutcome = "success" | "failed" | "abandoned" | "pending";

/** Any failure talking to a provider (unreachable, refused, misconfigured). */
export class PaymentProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: PaymentProviderId,
    public readonly status?: number,
  ) {
    super(message);
  }
}

/** One seller's part of an order payment. */
export interface SellerShare {
  shopOrderId: string;
  /** The seller's payout for this shop order, in minor units. */
  sellerPayoutMinor: number;
  /** The seller's settlement account with this provider, or null if not connected. */
  providerAccountCode: string | null;
}

/** How a payment's money is divided, kept with the payment for reconciliation. */
export interface SplitRecord {
  /** Shares the provider sends straight to sellers' settlement accounts. */
  paidBySplit: { shopOrderId: string; subaccountCode: string; shareMinor: number }[];
  /** Seller payouts that stay with the platform, to be paid out manually. */
  manual: { shopOrderId: string; amountMinor: number }[];
  platformMinor: number;
  /** Why connected sellers are paid manually this time, if they are. */
  note?: "platform_share_below_fee";
}

export interface SplitPlan {
  /** Provider-specific split instruction sent with the checkout, or null. */
  instruction: unknown | null;
  record: SplitRecord;
}

export interface CheckoutInput {
  email: string;
  amountMinor: number;
  currency: string;
  /** Our unique reference for this attempt. */
  reference: string;
  /** Where the buyer returns after paying. */
  callbackUrl: string;
  metadata?: Record<string, unknown>;
  /** From planSplit; null sends everything to the platform. */
  split: SplitPlan["instruction"];
}

export interface Verification {
  reference: string;
  outcome: PaymentOutcome;
  /** The provider's own status word, for records and support. */
  providerStatus: string;
  amountMinor: number;
  currency: string;
  /** The provider's full response, stored with the payment. */
  raw: unknown;
}

/** What a webhook turned out to be. */
export type WebhookResult =
  /** Missing or wrong signature: not from the provider. */
  | { status: "invalid_signature" }
  /** Correctly signed, but not a body we can read. */
  | { status: "malformed" }
  /** `reference` is a payment to re-verify, or null when the event is not one we act on. */
  | { status: "ok"; reference: string | null };

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  readonly displayName: string;
  supportsCurrency(currency: string): boolean;
  /**
   * Divides a payment between sellers (paid directly by the provider where
   * their settlement account is connected) and the platform. Pure: no calls.
   */
  planSplit(totalMinor: number, shares: SellerShare[]): SplitPlan;
  /** Starts a payment and returns the page the buyer is sent to. */
  startCheckout(input: CheckoutInput): Promise<{ authorizationUrl: string }>;
  /** Asks the provider for the authoritative state of a payment. */
  verify(reference: string): Promise<Verification>;
  /**
   * Authenticates a webhook from its exact raw bytes and headers.
   * Throws PaymentProviderError if the provider is not configured.
   */
  parseWebhook(rawBody: Buffer, header: (name: string) => string | undefined): WebhookResult;
}

export interface Bank {
  name: string;
  code: string;
}

export interface SettlementAccountInput {
  businessName: string;
  bankCode: string;
  accountNumber: string;
  /** The platform's default share, where the provider needs one (5 = 5%). */
  platformPercentage: number;
}

/** Banks and seller settlement accounts, for paying sellers through a provider. */
export interface PayoutProvider {
  readonly id: PaymentProviderId;
  readonly displayName: string;
  /** Test-mode credentials are configured (offers the provider's test bank). */
  isTestMode(): boolean;
  /** The provider's test bank, shown only in test mode. */
  readonly testBank: Bank | null;
  listBanks(): Promise<Bank[]>;
  /** Looks up the name on an account, which also proves the number exists. */
  resolveAccount(accountNumber: string, bankCode: string): Promise<{ accountNumber: string; accountName: string }>;
  /** Creates (or, given a code, updates) the seller's settlement account; returns its code. */
  saveSettlementAccount(input: SettlementAccountInput, existingCode: string | null): Promise<string>;
}
