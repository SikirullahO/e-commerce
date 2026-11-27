import crypto from "crypto";

/**
 * Minimal Paystack client for the transaction initialize/verify API and
 * webhook signature checks. Amounts are integer minor units (kobo for NGN),
 * which is what Paystack expects.
 */

const API_BASE = "https://api.paystack.co";
const REQUEST_TIMEOUT_MS = 15_000;

export class PaystackError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

export interface InitializeInput {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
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

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${secretKey()}`,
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

  let body: { status?: boolean; message?: string; data?: unknown };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new PaystackError(`Paystack returned an unreadable response (${response.status})`, response.status);
  }

  if (!response.ok || body.status !== true) {
    throw new PaystackError(body.message || `Paystack request failed (${response.status})`, response.status);
  }
  return body.data as T;
};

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
