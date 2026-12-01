import { PaymentProvider, PaymentProviderId, PayoutProvider } from "./provider";
import { paystackProvider } from "./providers/paystack";

export * from "./provider";

/** Every provider the platform can use. Add a provider here and to PaymentProviderId. */
const PROVIDERS: Record<PaymentProviderId, PaymentProvider & PayoutProvider> = {
  paystack: paystackProvider,
};

export const isPaymentProviderId = (value: unknown): value is PaymentProviderId =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, value);

/** The provider for a stored payment or webhook path. Throws for an unknown id. */
export const getPaymentProvider = (id: string): PaymentProvider => {
  if (!isPaymentProviderId(id)) throw new Error(`Unknown payment provider: ${id}`);
  return PROVIDERS[id];
};

/** The provider for sellers' payout (settlement) accounts. */
export const getPayoutProvider = (id: string): PayoutProvider => {
  if (!isPaymentProviderId(id)) throw new Error(`Unknown payment provider: ${id}`);
  return PROVIDERS[id];
};

/**
 * The provider new payments and payout accounts use: PAYMENT_PROVIDER, or
 * Paystack. An unknown value stops the service at startup (read once).
 */
export const activeProviderId = (): PaymentProviderId => {
  const configured = process.env.PAYMENT_PROVIDER || "paystack";
  if (!isPaymentProviderId(configured)) {
    throw new Error(`PAYMENT_PROVIDER must be one of: ${Object.keys(PROVIDERS).join(", ")}`);
  }
  return configured;
};
