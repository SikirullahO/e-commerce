import crypto from "crypto";
import {
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import redis from "@packages/libs/redis";
import { sendEmail } from "./sendMail";
import { findSellerByEmail, findUserByEmail } from "@packages/db/repositories/accounts";
import type { AccountRole } from "@packages/middleware/types";

const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const OTP_TTL_SECONDS = 300;
const OTP_COOLDOWN_SECONDS = 60;
const OTP_REQUEST_WINDOW_SECONDS = 3600;
const OTP_MAX_REQUESTS_PER_WINDOW = 2;
const OTP_MAX_FAILED_ATTEMPTS = 3;
const OTP_LOCK_SECONDS = 1800;
const PASSWORD_RESET_TOKEN_TTL_SECONDS = 900;
export const MIN_PASSWORD_LENGTH = 6;

/**
 * Each OTP is bound to the flow that issued it, so a registration code cannot
 * be replayed to reset a password (or a buyer code used for a seller account).
 */
export type OtpPurpose = `${AccountRole}-registration` | `${AccountRole}-password-reset`;

interface RegistrationInput {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  phone_number?: unknown;
  country?: unknown;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export const validatePassword = (password: unknown): string => {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new ValidationError(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    );
  }
  return password;
};

export const validateEmail = (email: unknown): string => {
  if (!isNonEmptyString(email) || !emailRegex.test(email.trim())) {
    throw new ValidationError("Invalid email format!");
  }
  return normalizeEmail(email);
};

export const validateRegistrationData = (
  data: RegistrationInput,
  userType: AccountRole,
) => {
  const { name, email, password, phone_number, country } = data;

  if (
    !isNonEmptyString(name) ||
    !isNonEmptyString(email) ||
    !isNonEmptyString(password) ||
    (userType === "seller" &&
      (!isNonEmptyString(phone_number) || !isNonEmptyString(country)))
  ) {
    throw new ValidationError("Missing required fields!");
  }

  validateEmail(email);
  validatePassword(password);
};

export const checkOtpRestrictions = async (email: string) => {
  if (await redis.get(`otp_lock:${email}`)) {
    throw new RateLimitError(
      "Account locked due to multiple failed attempts! Try again after 30 minutes.",
    );
  }
  if (await redis.get(`otp_spam_lock:${email}`)) {
    throw new RateLimitError(
      "Too many OTP requests! Please wait 1 hour before requesting again.",
    );
  }
  if (await redis.get(`otp_cooldown:${email}`)) {
    throw new RateLimitError(
      "Please wait 1 minute before requesting a new OTP!",
    );
  }
};

const otpRequestKey = (email: string) => `otp_request_count:${email}`;

export const trackOtpRequests = async (email: string) => {
  const requestKey = otpRequestKey(email);
  const otpRequests = parseInt((await redis.get(requestKey)) || "0", 10);

  if (otpRequests >= OTP_MAX_REQUESTS_PER_WINDOW) {
    await redis.set(
      `otp_spam_lock:${email}`,
      "locked",
      "EX",
      OTP_REQUEST_WINDOW_SECONDS,
    );
    throw new RateLimitError(
      "Too many OTP requests. Please wait 1 hour before requesting again.",
    );
  }
  await redis.set(
    requestKey,
    otpRequests + 1,
    "EX",
    OTP_REQUEST_WINDOW_SECONDS,
  );
};

export const sendOtp = async (
  name: string,
  email: string,
  purpose: OtpPurpose,
  template: string,
) => {
  const otp = crypto.randomInt(1000, 10000).toString();

  const sent = await sendEmail(email, "Verify Your Email", template, {
    name,
    otp,
  });
  if (!sent) {
    // Nothing reached the inbox, so this attempt does not count towards the
    // hourly request limit.
    const remaining = await redis.decr(otpRequestKey(email));
    if (remaining <= 0) await redis.del(otpRequestKey(email));
    throw new ServiceUnavailableError(
      "We could not send the verification email. Please try again shortly.",
    );
  }

  await redis.set(`otp:${purpose}:${email}`, otp, "EX", OTP_TTL_SECONDS);
  await redis.set(
    `otp_cooldown:${email}`,
    "true",
    "EX",
    OTP_COOLDOWN_SECONDS,
  );
};

/** Throws a ValidationError unless the OTP matches; consumes it on success. */
export const verifyOtp = async (
  email: string,
  otp: unknown,
  purpose: OtpPurpose,
) => {
  if (await redis.get(`otp_lock:${email}`)) {
    throw new RateLimitError(
      "Account locked due to multiple failed attempts! Try again after 30 minutes.",
    );
  }

  const otpKey = `otp:${purpose}:${email}`;
  const storedOtp = await redis.get(otpKey);
  if (!storedOtp) {
    throw new ValidationError("Invalid or expired OTP!");
  }

  const failedAttemptsKey = `otp_attempts:${purpose}:${email}`;
  const failedAttempts = parseInt(
    (await redis.get(failedAttemptsKey)) || "0",
    10,
  );

  const provided = typeof otp === "string" ? otp : String(otp ?? "");
  if (storedOtp !== provided) {
    const attemptsUsed = failedAttempts + 1;
    if (attemptsUsed >= OTP_MAX_FAILED_ATTEMPTS) {
      await redis.set(`otp_lock:${email}`, "locked", "EX", OTP_LOCK_SECONDS);
      await redis.del(otpKey, failedAttemptsKey);
      throw new RateLimitError(
        "Too many attempts. Your account is locked for 30 minutes!",
      );
    }
    await redis.set(failedAttemptsKey, attemptsUsed, "EX", OTP_TTL_SECONDS);

    throw new ValidationError(
      `Incorrect OTP. ${OTP_MAX_FAILED_ATTEMPTS - attemptsUsed} attempts left.`,
    );
  }

  await redis.del(otpKey, failedAttemptsKey);
};

const findAccountByEmail = (email: string, role: AccountRole) =>
  role === "user" ? findUserByEmail(email) : findSellerByEmail(email);

const hashToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

const passwordResetKey = (role: AccountRole, email: string) =>
  `password_reset:${role}:${email}`;

/**
 * Sends a password reset OTP. The response is identical whether or not the
 * account exists so the endpoint cannot be used to enumerate accounts.
 */
export const requestPasswordReset = async (rawEmail: unknown, role: AccountRole) => {
  if (!isNonEmptyString(rawEmail)) {
    throw new ValidationError("Email is required!");
  }
  const email = validateEmail(rawEmail);

  const account = await findAccountByEmail(email, role);
  if (!account) return;

  await checkOtpRestrictions(email);
  await trackOtpRequests(email);
  await sendOtp(
    account.name,
    email,
    `${role}-password-reset`,
    role === "user" ? "forgot-password-user-mail" : "forgot-password-seller-mail",
  );
};

/** Verifies the reset OTP and issues a single-use password reset token. */
export const issuePasswordResetToken = async (
  rawEmail: unknown,
  otp: unknown,
  role: AccountRole,
): Promise<string> => {
  if (!isNonEmptyString(rawEmail) || !isNonEmptyString(otp)) {
    throw new ValidationError("Email and OTP are required!");
  }
  const email = validateEmail(rawEmail);

  await verifyOtp(email, otp, `${role}-password-reset`);

  const token = crypto.randomBytes(32).toString("hex");
  await redis.set(
    passwordResetKey(role, email),
    hashToken(token),
    "EX",
    PASSWORD_RESET_TOKEN_TTL_SECONDS,
  );
  return token;
};

/** Consumes a password reset token. Throws if it is missing or invalid. */
export const consumePasswordResetToken = async (
  email: string,
  token: unknown,
  role: AccountRole,
) => {
  if (!isNonEmptyString(token)) {
    throw new ValidationError("Password reset token is required!");
  }

  const stored = await redis.getdel(passwordResetKey(role, email));
  const expected = Buffer.from(stored ?? "", "hex");
  const actual = Buffer.from(hashToken(token), "hex");

  if (
    !stored ||
    expected.length !== actual.length ||
    !crypto.timingSafeEqual(expected, actual)
  ) {
    throw new ValidationError(
      "Password reset session is invalid or has expired. Please request a new code.",
    );
  }
};
