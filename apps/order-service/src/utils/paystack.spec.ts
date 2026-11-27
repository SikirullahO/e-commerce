import crypto from "crypto";
import {
  initializeTransaction,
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
});
