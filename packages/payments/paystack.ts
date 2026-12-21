import crypto from "crypto";
import { PaymentProviderError } from "./provider";

/**
 * Minimal Paystack client for the transaction initialize/verify API and
 * webhook signature checks. Amounts are integer minor units (kobo for NGN),
 * which is what Paystack expects.
 */

const REQUEST_TIMEOUT_MS = 15_000;

/** A Paystack failure; a PaymentProviderError, so callers can handle any provider alike. */
export class PaystackError extends PaymentProviderError {
  constructor(message: string, status?: number) {
    super(message, "paystack", status);
  }
}

export const PAYSTACK_API_BASE = "https://api.paystack.co";

/**
 * Where Paystack's API is: Paystack itself unless PAYSTACK_BASE_URL is set.
 * Only the browser tests set it (a fake Paystack, apps/web-e2e); production
 * refuses any other address (packages/utils/config/production.ts), since the
 * secret key is sent there.
 */
export const paystackApiBase = (configured: string | undefined = process.env.PAYSTACK_BASE_URL): string => {
  const value = (configured ?? "").trim();
  if (value === "") return PAYSTACK_API_BASE;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PaystackError("PAYSTACK_BASE_URL is not a valid address");
  }
  // The secret key is sent there: plain http only to this machine (the browser tests' fake).
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && local)) || url.username || url.password || url.search || url.hash) {
    throw new PaystackError("PAYSTACK_BASE_URL must be a plain https:// address (http:// only for localhost)");
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
};

export interface InitializeInput {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
  /** A dynamic split paying sellers' subaccounts; see split.ts. */
  split?: {
    type: "flat";
    bearer_type: "account";
    subaccounts: { subaccount: string; share: number }[];
  } | null;
}

export interface VerifiedTransaction {
  reference: string;
  /** Paystack status, e.g. "success", "failed", "abandoned". */
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: string | null;
  raw: unknown;
}

const secretKey = (): string => {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new PaystackError("PAYSTACK_SECRET_KEY is not configured");
  return key;
};

type Envelope<T> = { status?: boolean; message?: string; data?: T; meta?: Record<string, unknown> };

const requestEnvelope = async <T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> => {
  // Settings problems are reported as such, not as Paystack being unreachable.
  const base = paystackApiBase();
  const key = secretKey();
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new PaystackError(
      `Could not reach Paystack: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let body: Envelope<T>;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new PaystackError(`Paystack returned an unreadable response (${response.status})`, response.status);
  }

  if (!response.ok || body.status !== true) {
    throw new PaystackError(body.message || `Paystack request failed (${response.status})`, response.status);
  }
  return body;
};

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> =>
  (await requestEnvelope<T>(path, init)).data as T;

/** Starts a payment and returns the page the buyer is sent to. */
export const initializeTransaction = async (input: InitializeInput) => {
  const data = await request<{ authorization_url: string; reference: string }>(
    "/transaction/initialize",
    {
      method: "POST",
      body: JSON.stringify({
        email: input.email,
        amount: input.amountMinor,
        currency: input.currency,
        reference: input.reference,
        callback_url: input.callbackUrl,
        metadata: input.metadata,
        ...(input.split ? { split: input.split } : {}),
      }),
    },
  );
  return { authorizationUrl: data.authorization_url, reference: data.reference };
};

/** Asks Paystack for the authoritative state of a transaction. */
export const verifyTransaction = async (reference: string): Promise<VerifiedTransaction> => {
  const data = await request<{
    reference: string;
    status: string;
    amount: number;
    currency: string;
    paid_at: string | null;
  }>(`/transaction/verify/${encodeURIComponent(reference)}`);

  return {
    reference: data.reference,
    status: data.status,
    amountMinor: data.amount,
    currency: data.currency,
    paidAt: data.paid_at,
    raw: data,
  };
};

/**
 * Checks the x-paystack-signature header: an HMAC-SHA512 of the raw request
 * body keyed with the secret key. Must be given the exact bytes received.
 */
export const isValidWebhookSignature = (
  rawBody: Buffer,
  signature: string | undefined,
  key: string = secretKey(),
): boolean => {
  if (!signature) return false;
  const expected = crypto.createHmac("sha512", key).update(rawBody).digest("hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  const signatureBuffer = Buffer.from(signature, "hex");
  return (
    signatureBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  );
};

export type { Bank } from "./provider";
import type { Bank } from "./provider";

const MAX_BANK_PAGES = 20;

/** Nigerian banks that can receive transfers, sorted by name. */
export const listBanks = async (): Promise<Bank[]> => {
  const banks: Bank[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_BANK_PAGES; page += 1) {
    const params = new URLSearchParams({
      country: "nigeria",
      currency: "NGN",
      perPage: "100",
      use_cursor: "true",
    });
    if (cursor) params.set("next", cursor);
    const body = await requestEnvelope<
      { name: string; code: string; active: boolean; is_deleted: boolean; supports_transfer?: boolean }[]
    >(`/bank?${params}`);
    for (const bank of body.data ?? []) {
      if (bank.active && !bank.is_deleted && bank.supports_transfer !== false) {
        banks.push({ name: bank.name, code: bank.code });
      }
    }
    const next = body.meta?.next;
    if (typeof next !== "string" || !next) break;
    cursor = next;
  }
  const unique = new Map(banks.map((bank) => [bank.code, bank]));
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** Looks up the name on a bank account, which also proves the number exists. */
export const resolveAccount = async (accountNumber: string, bankCode: string) => {
  const params = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
  const data = await request<{ account_number: string; account_name: string }>(
    `/bank/resolve?${params}`,
  );
  return { accountNumber: data.account_number, accountName: data.account_name };
};

export interface SubaccountInput {
  businessName: string;
  bankCode: string;
  accountNumber: string;
  /**
   * Required by Paystack when creating a subaccount (5 = 5%). Payments here
   * send a dynamic split with each seller's exact payout, which takes
   * precedence, so this is only a default.
   */
  percentageCharge: number;
}

const subaccountBody = (input: SubaccountInput) =>
  JSON.stringify({
    business_name: input.businessName,
    settlement_bank: input.bankCode,
    account_number: input.accountNumber,
    percentage_charge: input.percentageCharge,
  });

/** Creates the subaccount that a seller's share of split payments settles into. */
export const createSubaccount = async (input: SubaccountInput) => {
  const data = await request<{ subaccount_code: string }>("/subaccount", {
    method: "POST",
    body: subaccountBody(input),
  });
  return { subaccountCode: data.subaccount_code };
};

/** Points an existing subaccount at a different bank account. */
export const updateSubaccount = async (subaccountCode: string, input: SubaccountInput) => {
  const data = await request<{ subaccount_code: string }>(
    `/subaccount/${encodeURIComponent(subaccountCode)}`,
    { method: "PUT", body: subaccountBody(input) },
  );
  return { subaccountCode: data.subaccount_code ?? subaccountCode };
};
