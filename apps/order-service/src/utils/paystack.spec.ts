import crypto from "crypto";
import {
  createSubaccount,
  initializeTransaction,
  listBanks,
  resolveAccount,
  updateSubaccount,
  isValidWebhookSignature,
  PaystackError,
  verifyTransaction,
} from "@packages/payments/paystack";

const KEY = "sk_test_example";
const sign = (body: string, key = KEY) =>
  crypto.createHmac("sha512", key).update(body).digest("hex");

describe("isValidWebhookSignature", () => {
  const body = JSON.stringify({ event: "charge.success", data: { reference: "r1" } });

  it("accepts the signature Paystack computes over the raw body", () => {
    expect(isValidWebhookSignature(Buffer.from(body), sign(body), KEY)).toBe(true);
  });

  it("rejects a missing, forged or differently-keyed signature", () => {
    expect(isValidWebhookSignature(Buffer.from(body), undefined, KEY)).toBe(false);
    expect(isValidWebhookSignature(Buffer.from(body), "abc", KEY)).toBe(false);
    expect(isValidWebhookSignature(Buffer.from(body), sign(body, "other"), KEY)).toBe(false);
  });

  it("rejects a body that was changed after signing", () => {
    const tampered = body.replace("r1", "r2");
    expect(isValidWebhookSignature(Buffer.from(tampered), sign(body), KEY)).toBe(false);
  });
});

describe("API calls", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = KEY;
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockReset();
  });

  const reply = (status: number, body: unknown) =>
    fetchMock.mockResolvedValue({ ok: status < 400, status, json: async () => body });

  it("initializes with the amount in minor units and the secret key", async () => {
    reply(200, {
      status: true,
      data: { authorization_url: "https://checkout.paystack.com/x", reference: "ref-1" },
    });

    const result = await initializeTransaction({
      email: "b@example.com",
      amountMinor: 2550050,
      currency: "NGN",
      reference: "ref-1",
      callbackUrl: "http://localhost:3000/checkout/callback",
    });

    expect(result).toEqual({
      authorizationUrl: "https://checkout.paystack.com/x",
      reference: "ref-1",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body)).toMatchObject({ amount: 2550050, currency: "NGN" });
  });

  it("sends a dynamic split only when there is one", async () => {
    reply(200, { status: true, data: { authorization_url: "https://x", reference: "r" } });
    const base = {
      email: "b@example.com",
      amountMinor: 2_300_000,
      currency: "NGN",
      reference: "r",
      callbackUrl: "http://localhost:3000/checkout/callback",
    };
    const split = {
      type: "flat" as const,
      bearer_type: "account" as const,
      subaccounts: [{ subaccount: "ACCT_a", share: 1_100_000 }],
    };
    await initializeTransaction({ ...base, split });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).split).toEqual(split);

    await initializeTransaction({ ...base, split: null });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty("split");
  });

  it("maps a verified transaction", async () => {
    reply(200, {
      status: true,
      data: { reference: "ref-1", status: "success", amount: 2550050, currency: "NGN", paid_at: "t" },
    });
    expect(await verifyTransaction("ref-1")).toMatchObject({
      status: "success",
      amountMinor: 2550050,
      currency: "NGN",
    });
  });

  it("raises PaystackError for API errors and network failures", async () => {
    reply(400, { status: false, message: "Invalid key" });
    await expect(verifyTransaction("x")).rejects.toThrow(new PaystackError("Invalid key"));

    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    await expect(verifyTransaction("x")).rejects.toBeInstanceOf(PaystackError);
  });

  it("refuses to call Paystack without a secret key", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    await expect(verifyTransaction("x")).rejects.toThrow("PAYSTACK_SECRET_KEY is not configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists active transfer banks across pages, sorted and without duplicates", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: true,
          data: [
            { name: "Zenith Bank", code: "057", active: true, is_deleted: false, supports_transfer: true },
            { name: "Closed Bank", code: "999", active: false, is_deleted: false },
          ],
          meta: { next: "cursor-2" },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: true,
          data: [
            { name: "Access Bank", code: "044", active: true, is_deleted: false },
            { name: "Zenith Bank", code: "057", active: true, is_deleted: false },
          ],
          meta: { next: null },
        }),
      });

    expect(await listBanks()).toEqual([
      { name: "Access Bank", code: "044" },
      { name: "Zenith Bank", code: "057" },
    ]);
    expect(fetchMock.mock.calls[1][0]).toContain("next=cursor-2");
  });

  it("resolves an account name", async () => {
    reply(200, { status: true, data: { account_number: "0123456789", account_name: "ADA OBI" } });
    expect(await resolveAccount("0123456789", "057")).toEqual({
      accountNumber: "0123456789",
      accountName: "ADA OBI",
    });
    expect(fetchMock.mock.calls[0][0]).toContain("account_number=0123456789&bank_code=057");
  });

  it("creates and updates subaccounts with the platform percentage", async () => {
    const input = {
      businessName: "Ada Shop",
      bankCode: "057",
      accountNumber: "0123456789",
      percentageCharge: 5,
    };
    reply(200, { status: true, data: { subaccount_code: "ACCT_1" } });
    expect(await createSubaccount(input)).toEqual({ subaccountCode: "ACCT_1" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      business_name: "Ada Shop",
      settlement_bank: "057",
      account_number: "0123456789",
      percentage_charge: 5,
    });

    await updateSubaccount("ACCT_1", input);
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.paystack.co/subaccount/ACCT_1");
    expect(fetchMock.mock.calls[1][1].method).toBe("PUT");
  });
});
