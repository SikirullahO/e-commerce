import { RateLimitError, ServiceUnavailableError, ValidationError } from "@packages/error-handler";

const store = new Map<string, string>();

jest.mock("@packages/libs/redis", () => ({
  __esModule: true,
  default: {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string | number, ...args: unknown[]) => {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, String(value));
      return "OK";
    }),
    del: jest.fn(async (...keys: string[]) => {
      keys.forEach((key) => store.delete(key));
      return keys.length;
    }),
    decr: jest.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) - 1;
      store.set(key, String(next));
      return next;
    }),
    getdel: jest.fn(async (key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    }),
  },
}));

const sendEmail = jest.fn();
jest.mock("./sendMail", () => ({ sendEmail: (...args: unknown[]) => sendEmail(...args) }));

const findUser = jest.fn();
jest.mock("@packages/db/repositories/accounts", () => ({
  findUserByEmail: (...args: unknown[]) => findUser(...args),
  findSellerByEmail: jest.fn(),
}));

import {
  checkOtpRestrictions,
  consumePasswordResetToken,
  issuePasswordResetToken,
  requestPasswordReset,
  sendOtp,
  trackOtpRequests,
  validateRegistrationData,
  verifyOtp,
} from "./auth.helper";

const EMAIL = "buyer@example.com";

beforeEach(() => {
  store.clear();
  sendEmail.mockResolvedValue(true);
  findUser.mockResolvedValue({ id: "u1", name: "Buyer", email: EMAIL });
});

const storedOtp = (purpose: string) => store.get(`otp:${purpose}:${EMAIL}`);

describe("validateRegistrationData", () => {
  it("requires seller contact fields", () => {
    expect(() =>
      validateRegistrationData({ name: "A", email: EMAIL, password: "secret1" }, "seller"),
    ).toThrow(ValidationError);
  });

  it("rejects short passwords and malformed emails", () => {
    expect(() =>
      validateRegistrationData({ name: "A", email: EMAIL, password: "123" }, "user"),
    ).toThrow(ValidationError);
    expect(() =>
      validateRegistrationData({ name: "A", email: "nope", password: "secret1" }, "user"),
    ).toThrow(ValidationError);
  });
});

describe("OTP restrictions", () => {
  it("throws instead of letting the request continue during cooldown", async () => {
    store.set(`otp_cooldown:${EMAIL}`, "true");
    await expect(checkOtpRestrictions(EMAIL)).rejects.toBeInstanceOf(RateLimitError);
  });

  it("locks after too many OTP requests", async () => {
    await trackOtpRequests(EMAIL);
    await trackOtpRequests(EMAIL);
    await expect(trackOtpRequests(EMAIL)).rejects.toBeInstanceOf(RateLimitError);
    expect(store.get(`otp_spam_lock:${EMAIL}`)).toBe("locked");
  });
});

describe("sendOtp", () => {
  it("does not store an OTP when the email fails to send", async () => {
    sendEmail.mockResolvedValue(false);
    await expect(
      sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail"),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(storedOtp("user-registration")).toBeUndefined();
  });

  it("does not count a failed send towards the hourly limit", async () => {
    sendEmail.mockResolvedValue(false);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await trackOtpRequests(EMAIL);
      await expect(
        sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail"),
      ).rejects.toBeInstanceOf(ServiceUnavailableError);
    }
    expect(store.has(`otp_request_count:${EMAIL}`)).toBe(false);

    sendEmail.mockResolvedValue(true);
    await trackOtpRequests(EMAIL);
    await sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail");
    expect(store.get(`otp_request_count:${EMAIL}`)).toBe("1");
  });

  it("generates a four digit code", async () => {
    await sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail");
    expect(storedOtp("user-registration")).toMatch(/^\d{4}$/);
  });
});

describe("verifyOtp", () => {
  it("does not accept a code issued for a different purpose", async () => {
    await sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail");
    const code = storedOtp("user-registration");

    await expect(verifyOtp(EMAIL, code, "user-password-reset")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("consumes the code on success", async () => {
    await sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail");
    const code = storedOtp("user-registration");

    await verifyOtp(EMAIL, code, "user-registration");
    await expect(verifyOtp(EMAIL, code, "user-registration")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("locks the account after three wrong attempts", async () => {
    await sendOtp("Buyer", EMAIL, "user-registration", "user-activation-mail");

    await expect(verifyOtp(EMAIL, "0000x", "user-registration")).rejects.toBeInstanceOf(ValidationError);
    await expect(verifyOtp(EMAIL, "0000x", "user-registration")).rejects.toBeInstanceOf(ValidationError);
    await expect(verifyOtp(EMAIL, "0000x", "user-registration")).rejects.toBeInstanceOf(RateLimitError);
    expect(store.get(`otp_lock:${EMAIL}`)).toBe("locked");
  });
});

describe("password reset", () => {
  it("does not reveal whether an account exists", async () => {
    findUser.mockResolvedValue(null);
    await expect(requestPasswordReset("ghost@example.com", "user")).resolves.toBeUndefined();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("issues a single-use token only after a valid OTP", async () => {
    await requestPasswordReset(EMAIL, "user");
    const code = storedOtp("user-password-reset");

    const token = await issuePasswordResetToken(EMAIL, code, "user");
    expect(token).toMatch(/^[a-f0-9]{64}$/);

    await expect(consumePasswordResetToken(EMAIL, token, "user")).resolves.toBeUndefined();
    await expect(consumePasswordResetToken(EMAIL, token, "user")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("rejects a missing, forged or cross-role token", async () => {
    await requestPasswordReset(EMAIL, "user");
    const token = await issuePasswordResetToken(
      EMAIL,
      storedOtp("user-password-reset"),
      "user",
    );

    await expect(consumePasswordResetToken(EMAIL, undefined, "user")).rejects.toBeInstanceOf(ValidationError);
    await expect(consumePasswordResetToken(EMAIL, "f".repeat(64), "user")).rejects.toBeInstanceOf(ValidationError);
    await expect(consumePasswordResetToken(EMAIL, token, "seller")).rejects.toBeInstanceOf(ValidationError);
  });
});
