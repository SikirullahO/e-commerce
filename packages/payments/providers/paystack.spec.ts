import crypto from "crypto";
import { activeProviderId, getPaymentProvider, getPayoutProvider, isPaymentProviderId, PaymentProviderError } from "../index";
import { PaystackError } from "../paystack";
import { paystackOutcome, paystackProvider } from "./paystack";

const KEY = "sk_test_example";
const sign = (body: string) => crypto.createHmac("sha512", KEY).update(body).digest("hex");

describe("paystack outcome", () => {
  it("maps Paystack's statuses to the provider-neutral outcome", () => {
    expect(paystackOutcome("success")).toBe("success");
    expect(paystackOutcome("failed")).toBe("failed");
    expect(paystackOutcome("reversed")).toBe("failed");
    expect(paystackOutcome("abandoned")).toBe("abandoned");
    for (const status of ["ongoing", "pending", "processing", "queued", "send_otp", "something_new"]) {
      expect(paystackOutcome(status)).toBe("pending");
    }
  });
});

describe("paystack provider", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = KEY;
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockReset();
  });
  afterAll(() => {
    delete process.env.PAYSTACK_SECRET_KEY;
  });

  const reply = (data: unknown, status = 200) =>
    fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => ({ status: status < 400, data }) });

  it("takes NGN only", () => {
    expect(paystackProvider.supportsCurrency("NGN")).toBe(true);
    expect(paystackProvider.supportsCurrency("USD")).toBe(false);
  });

  it("plans a split from sellers' settlement accounts", () => {
    const plan = paystackProvider.planSplit(2_000_000, [
      { shopOrderId: "a", sellerPayoutMinor: 900_000, providerAccountCode: "ACCT_a" },
      { shopOrderId: "b", sellerPayoutMinor: 800_000, providerAccountCode: null },
    ]);
    expect(plan.record.paidBySplit).toEqual([{ shopOrderId: "a", subaccountCode: "ACCT_a", shareMinor: 900_000 }]);
    expect(plan.record.manual).toEqual([{ shopOrderId: "b", amountMinor: 800_000 }]);
    expect(plan.instruction).toMatchObject({ subaccounts: [{ subaccount: "ACCT_a", share: 900_000 }] });
  });

  it("verifies through Paystack and reports the neutral outcome with the raw status", async () => {
    reply({ reference: "r1", status: "ongoing", amount: 500, currency: "NGN", paid_at: null });
    expect(await paystackProvider.verify("r1")).toMatchObject({
      reference: "r1",
      outcome: "pending",
      providerStatus: "ongoing",
      amountMinor: 500,
      currency: "NGN",
    });
  });

  it("accepts only signed webhooks, and acts only on successful charges", () => {
    const success = JSON.stringify({ event: "charge.success", data: { reference: "ebuy_1" } });
    const header = (signature: string | undefined) => (name: string) =>
      name === "x-paystack-signature" ? signature : undefined;
    expect(paystackProvider.parseWebhook(Buffer.from(success), header(sign(success)))).toEqual({ status: "ok", reference: "ebuy_1" });
    expect(paystackProvider.parseWebhook(Buffer.from(success), header("forged"))).toEqual({ status: "invalid_signature" });
    expect(paystackProvider.parseWebhook(Buffer.from(success), header(undefined))).toEqual({ status: "invalid_signature" });

    const other = JSON.stringify({ event: "transfer.success", data: { reference: "x" } });
    expect(paystackProvider.parseWebhook(Buffer.from(other), header(sign(other)))).toEqual({ status: "ok", reference: null });

    // Signed but unreadable: told apart from a forged signature.
    for (const body of ["not json", "null", "42"]) {
      expect(paystackProvider.parseWebhook(Buffer.from(body), header(sign(body)))).toEqual({ status: "malformed" });
    }
    const noData = JSON.stringify({ event: "charge.success", data: null });
    expect(paystackProvider.parseWebhook(Buffer.from(noData), header(sign(noData)))).toEqual({ status: "ok", reference: null });
  });

  it("refuses webhooks when the key is not configured", () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    expect(() => paystackProvider.parseWebhook(Buffer.from("{}"), () => "sig")).toThrow(PaymentProviderError);
  });

  it("creates a settlement account, or updates the existing one", async () => {
    const input = { businessName: "Ada Fabrics", bankCode: "057", accountNumber: "0123456789", platformPercentage: 5 };
    reply({ subaccount_code: "ACCT_new" });
    expect(await paystackProvider.saveSettlementAccount(input, null)).toBe("ACCT_new");
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/subaccount$/);
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ percentage_charge: 5, settlement_bank: "057" });

    reply({ subaccount_code: "ACCT_old" });
    expect(await paystackProvider.saveSettlementAccount(input, "ACCT_old")).toBe("ACCT_old");
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/subaccount\/ACCT_old$/);
    expect(fetchMock.mock.calls[1][1].method).toBe("PUT");
  });

  it("reports Paystack failures as provider errors", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ status: false, message: "Bad account" }) });
    const failure = paystackProvider.resolveAccount("0000000000", "057");
    await expect(failure).rejects.toBeInstanceOf(PaystackError);
    await expect(failure).rejects.toBeInstanceOf(PaymentProviderError);
  });

  it("offers its test bank only with a test key", () => {
    expect(paystackProvider.isTestMode()).toBe(true);
    process.env.PAYSTACK_SECRET_KEY = "sk_live_example";
    expect(paystackProvider.isTestMode()).toBe(false);
  });
});

describe("provider registry", () => {
  afterEach(() => {
    delete process.env.PAYMENT_PROVIDER;
  });

  it("returns the configured provider, Paystack by default", () => {
    expect(activeProviderId()).toBe("paystack");
    process.env.PAYMENT_PROVIDER = "paystack";
    expect(getPaymentProvider(activeProviderId()).displayName).toBe("Paystack");
    expect(getPayoutProvider("paystack").id).toBe("paystack");
  });

  it("refuses unknown providers", () => {
    process.env.PAYMENT_PROVIDER = "acmepay";
    expect(() => activeProviderId()).toThrow(/PAYMENT_PROVIDER/);
    expect(() => getPaymentProvider("acmepay")).toThrow(/Unknown payment provider/);
    expect(isPaymentProviderId("paystack")).toBe(true);
    expect(isPaymentProviderId("__proto__")).toBe(false);
  });
});
