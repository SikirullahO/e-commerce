import { NextFunction, Request, Response } from "express";
import {
  checkOtpRestrictions,
  consumePasswordResetToken,
  isNonEmptyString,
  issuePasswordResetToken,
  requestPasswordReset,
  sendOtp,
  trackOtpRequests,
  validateEmail,
  validatePassword,
  validateRegistrationData,
  verifyOtp,
} from "../utils/auth.helper";
import {
  createSeller,
  createUser,
  EmailTakenError,
  findSellerByEmail,
  findSellerCredentialsByEmail,
  findSellerWithShopById,
  findUserByEmail,
  findUserById,
  findUserCredentialsByEmail,
  updateSellerPassword,
  updateUserPassword,
} from "@packages/db/repositories/accounts";
import { createShop as insertShop, ShopAlreadyExistsError } from "@packages/db/repositories/shops";
import {
  AuthError,
  ConflictError,
  ValidationError,
} from "@packages/error-handler";
import type { AccountRole, Role } from "@packages/middleware/types";
import {
  findActiveAdminById,
  findActiveAdminCredentialsByEmail,
  recordAdminLogin,
} from "@packages/db/repositories/admins";
import bcrypt from "bcryptjs";
import { withTransaction } from "@packages/db";
import {
  blockLegacyTokens,
  burnLegacyToken,
  claimLegacyExchange,
  legacyAccountId,
  legacyTokensBlocked,
} from "../utils/legacy-refresh";
import jwt from "jsonwebtoken";
import {
  AUTH_COOKIES,
  clearAuthCookies,
  setAuthCookies,
} from "../utils/cookies/setCookie";
import {
  createSession,
  refreshSessionToken,
  revokeByRefreshToken,
  revokeOtherSessions,
  revokeSession,
} from "@packages/db/repositories/auth-sessions";
import { deviceLabel } from "../utils/device";
const BCRYPT_ROUNDS = 10;
const INVALID_CREDENTIALS = "Invalid email or password!";
// Compared against when no account matches, so a login for an unknown email
// takes as long as one with a wrong password and does not reveal which
// emails are registered.
const TIMING_SAFE_DUMMY_HASH = bcrypt.hashSync("timing-safe-placeholder", BCRYPT_ROUNDS);
const PASSWORD_RESET_OTP_SENT =
  "If an account exists for this email, an OTP has been sent.";

/** A short-lived access token for one session (device). */
const signAccessToken = (id: string, role: Role, sessionId: string) =>
  jwt.sign({ id, role, sid: sessionId }, process.env.ACCESS_TOKEN_SECRET as string, {
    expiresIn: "15m",
  });

/**
 * Signs the account in on this device: a new session, its access token and
 * its rotating refresh token. A session this browser already had for the
 * role is ended first.
 */
const startSession = async (req: Request, res: Response, id: string, role: Role) => {
  const previous: unknown = req.cookies?.[AUTH_COOKIES[role].refresh];
  if (isNonEmptyString(previous)) await revokeByRefreshToken(previous, role);
  const { session, refreshToken } = await createSession(role, id, deviceLabel(req.get("user-agent")));
  clearAuthCookies(res, role);
  setAuthCookies(res, role, { accessToken: signAccessToken(id, role, session.id), refreshToken });
  return session;
};

// Register a new user
export const userRegistration = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    validateRegistrationData(req.body, "user");
    const email = validateEmail(req.body.email);
    const name = String(req.body.name).trim();

    if (await findUserByEmail(email)) {
      throw new ConflictError("User already exists with this email!");
    }

    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(name, email, "user-registration", "user-activation-mail");

    res.status(200).json({
      success: true,
      message: "OTP sent to email. Please verify your account",
    });
  } catch (error) {
    return next(error);
  }
};

// Verify user with otp
export const verifyUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { otp, password, name } = req.body;
    if (!isNonEmptyString(req.body.email) || !otp || !password || !isNonEmptyString(name)) {
      throw new ValidationError("All fields are required!");
    }
    const email = validateEmail(req.body.email);
    validatePassword(password);

    if (await findUserByEmail(email)) {
      throw new ConflictError("User already exists with this email!");
    }

    await verifyOtp(email, otp, "user-registration");
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    try {
      await createUser({ name: name.trim(), email, passwordHash });
    } catch (error) {
      // Another verification for the same email won the race.
      if (error instanceof EmailTakenError) {
        throw new ConflictError("User already exists with this email!");
      }
      throw error;
    }

    res.status(201).json({
      success: true,
      message: "User registered successfully!",
    });
  } catch (error) {
    return next(error);
  }
};

const authenticateWithPassword = async (
  req: Request,
  role: Role,
) => {
  const { email: rawEmail, password } = req.body;
  if (!isNonEmptyString(rawEmail) || !isNonEmptyString(password)) {
    throw new ValidationError("Email and password are required!");
  }
  const email = validateEmail(rawEmail);

  const account =
    role === "user"
      ? await findUserCredentialsByEmail(email)
      : role === "seller"
        ? await findSellerCredentialsByEmail(email)
        : await findActiveAdminCredentialsByEmail(email);

  // Accounts created through social login have no password hash.
  const isMatch = await bcrypt.compare(
    password,
    account?.passwordHash ?? TIMING_SAFE_DUMMY_HASH,
  );
  if (!account || !account.passwordHash || !isMatch) {
    throw new AuthError(INVALID_CREDENTIALS);
  }

  return account;
};

// Login user
export const loginUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = await authenticateWithPassword(req, "user");
    await startSession(req, res, user.id, "user");

    res.status(200).json({
      success: true,
      message: "Login successful!",
      user: { id: user.id, email: user.email, name: user.name },
    });
  } catch (error) {
    return next(error);
  }
};

const findAccount = (role: Role, id: string) =>
  role === "user" ? findUserById(id) : role === "seller" ? findSellerWithShopById(id) : findActiveAdminById(id);

/**
 * Renews the access token from the refresh cookie, replacing the refresh
 * token each time. A refresh token replaced more than 30 seconds ago and
 * used again ends the session: the cookie has been copied.
 */
const refreshSession = (role: Role) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token: unknown = req.cookies?.[AUTH_COOKIES[role].refresh];
      if (!isNonEmptyString(token)) {
        throw new AuthError("Unauthorized! No refresh token.");
      }

      // A cookie from before sessions existed: exchanged once for a session.
      const legacyId = legacyAccountId(token, role);
      if (legacyId) {
        const claim = await claimLegacyExchange(token, role, legacyId);
        if (claim !== "ok") {
          // "used": another tab may have exchanged it a moment ago, so its new
          // cookies are left alone. "blocked": the password changed since.
          if (claim === "blocked") clearAuthCookies(res, role);
          throw new AuthError("Unauthorized! Your session has ended. Please sign in again.");
        }
        const account = await findAccount(role, legacyId);
        // A suspended seller signs in with their password instead.
        if (!account || ("suspendedAt" in account && account.suspendedAt)) {
          clearAuthCookies(res, role);
          throw new AuthError("Unauthorized! Your session has ended. Please sign in again.");
        }
        const session = await startSession(req, res, legacyId, role);
        // The password may have changed while this exchange ran: undo it.
        if (await legacyTokensBlocked(role, legacyId)) {
          await revokeSession(session.id, role, legacyId, "password_changed");
          clearAuthCookies(res, role);
          throw new AuthError("Unauthorized! Your session has ended. Please sign in again.");
        }
        return res.status(200).json({ success: true });
      }

      const result = await refreshSessionToken(token, role);
      if (result.status === "invalid") {
        clearAuthCookies(res, role);
        throw new AuthError("Unauthorized! Your session has ended. Please sign in again.");
      }
      if (result.status === "reused") {
        clearAuthCookies(res, role);
        console.warn(
          JSON.stringify({ event: "auth.refresh_token_reused", role, sessionId: result.session.id, at: new Date().toISOString() }),
        );
        throw new AuthError("Unauthorized! Your session has ended for your safety. Please sign in again.");
      }

      const accountId = result.session.accountId;
      const account = await findAccount(role, accountId);

      if (!account) {
        await revokeOtherSessions(role, accountId, null, "signed_out");
        clearAuthCookies(res, role);
        throw new AuthError("Unauthorized! Account not found.");
      }

      setAuthCookies(res, role, {
        accessToken: signAccessToken(account.id, role, result.session.id),
        refreshToken: result.refreshToken,
      });

      return res.status(200).json({ success: true });
    } catch (error) {
      return next(error);
    }
  };

// refresh access tokens
export const refreshUserToken = refreshSession("user");
export const refreshSellerToken = refreshSession("seller");

// logout: ends this device's session, then clears its cookies
const signOut = (role: Role) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token: unknown = req.cookies?.[AUTH_COOKIES[role].refresh];
    clearAuthCookies(res, role);
    if (isNonEmptyString(token)) {
      await revokeByRefreshToken(token, role);
      // Using up an old-style cookie is a precaution: a Redis hiccup must not stop the sign-out.
      await burnLegacyToken(token, role).catch((error: unknown) => console.error("Could not use up an old refresh cookie:", error));
    }
    res.status(200).json({ success: true, message: "Logged out successfully." });
  } catch (error) {
    next(error);
  }
};

export const logoutUser = signOut("user");

export const logoutSeller = signOut("seller");

// get logged in user
export const getUser = (req: Request, res: Response) => {
  res.status(200).json({ success: true, user: req.user });
};

// forgot password (request OTP)
const forgotPassword =
  (role: AccountRole) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      await requestPasswordReset(req.body.email, role);
      res.status(200).json({ success: true, message: PASSWORD_RESET_OTP_SENT });
    } catch (error) {
      next(error);
    }
  };

// verify forgot password OTP, returning a single-use reset token
const verifyForgotPassword =
  (role: AccountRole) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const resetToken = await issuePasswordResetToken(
        req.body.email,
        req.body.otp,
        role,
      );
      res.status(200).json({
        success: true,
        message: "OTP verified. You can now reset your password.",
        resetToken,
      });
    } catch (error) {
      next(error);
    }
  };

// reset password using the token issued after OTP verification
const resetPassword =
  (role: AccountRole) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { newPassword, resetToken } = req.body;
      if (!isNonEmptyString(req.body.email) || !newPassword) {
        throw new ValidationError("Email and new password are required!");
      }
      const email = validateEmail(req.body.email);
      validatePassword(newPassword);

      await consumePasswordResetToken(email, resetToken, role);

      const account =
        role === "user"
          ? await findUserCredentialsByEmail(email)
          : await findSellerCredentialsByEmail(email);
      if (!account) throw new ValidationError("Account not found.");

      if (
        account.passwordHash &&
        (await bcrypt.compare(newPassword, account.passwordHash))
      ) {
        throw new ValidationError(
          "New password can not be the same as the old password!",
        );
      }

      const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      // Old-style cookies are blocked first, so none can be exchanged once the password has changed.
      await blockLegacyTokens(role, account.id);
      // The new password and signing out everywhere happen together: whoever
      // knew the old password loses access the moment it stops working.
      const updated = await withTransaction(async (client) => {
        const changed =
          role === "user"
            ? await updateUserPassword(email, passwordHash, client)
            : await updateSellerPassword(email, passwordHash, client);
        if (changed) await revokeOtherSessions(role, account.id, null, "password_changed", client);
        return changed;
      });
      if (!updated) throw new ValidationError("Account not found.");

      res
        .status(200)
        .json({ success: true, message: "Password reset successfully!" });
    } catch (error) {
      next(error);
    }
  };

export const userForgotPassword = forgotPassword("user");
export const verifyUserForgotPassword = verifyForgotPassword("user");
export const resetUserPassword = resetPassword("user");
export const sellerForgotPassword = forgotPassword("seller");
export const verifySellerForgotPassword = verifyForgotPassword("seller");
export const resetSellerPassword = resetPassword("seller");

// Register a new seller
export const registerSeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    validateRegistrationData(req.body, "seller");
    const email = validateEmail(req.body.email);
    const name = String(req.body.name).trim();

    if (await findSellerByEmail(email)) {
      throw new ConflictError("Seller already exists with this email!");
    }

    await checkOtpRestrictions(email);
    await trackOtpRequests(email);
    await sendOtp(name, email, "seller-registration", "seller-activation");

    res.status(200).json({
      success: true,
      message: "OTP sent to email. Please verify your account.",
    });
  } catch (error) {
    next(error);
  }
};

// Verify seller with OTP and start a seller session for shop onboarding
export const verifySeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { otp, password, name, phone_number, country } = req.body;

    if (
      !isNonEmptyString(req.body.email) ||
      !otp ||
      !password ||
      !isNonEmptyString(name) ||
      !isNonEmptyString(phone_number) ||
      !isNonEmptyString(country)
    ) {
      throw new ValidationError("All fields are required!");
    }
    const email = validateEmail(req.body.email);
    validatePassword(password);

    if (await findSellerByEmail(email)) {
      throw new ConflictError("Seller already exists with this email!");
    }

    await verifyOtp(email, otp, "seller-registration");
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    let seller;
    try {
      seller = await createSeller({
        name: name.trim(),
        email,
        passwordHash,
        country: country.trim(),
        phoneNumber: phone_number.trim(),
      });
    } catch (error) {
      // Another verification for the same email won the race.
      if (error instanceof EmailTakenError) {
        throw new ConflictError("Seller already exists with this email!");
      }
      throw error;
    }

    await startSession(req, res, seller.id, "seller");

    res.status(201).json({
      success: true,
      seller,
      message: "Seller registered successfully!",
    });
  } catch (error) {
    next(error);
  }
};

const optionalString = (value: unknown) =>
  isNonEmptyString(value) ? value.trim() : undefined;

// create a shop for the authenticated seller
export const createShop = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = req.seller;
    if (!seller) throw new AuthError();

    if (seller.shop) {
      throw new ConflictError("You already have a shop.");
    }

    const { name, bio, address, opening_hours, website, category } = req.body;

    if (
      !isNonEmptyString(name) ||
      !isNonEmptyString(bio) ||
      !isNonEmptyString(address) ||
      !isNonEmptyString(opening_hours) ||
      !isNonEmptyString(category)
    ) {
      throw new ValidationError("All required fields must be filled!");
    }

    let shop;
    try {
      shop = await insertShop({
        sellerId: seller.id,
        name: name.trim(),
        bio: bio.trim(),
        address: address.trim(),
        openingHours: opening_hours.trim(),
        website: optionalString(website),
        category: category.trim(),
      });
    } catch (error) {
      // A concurrent request created the shop first.
      if (error instanceof ShopAlreadyExistsError) {
        throw new ConflictError("You already have a shop.");
      }
      throw error;
    }

    res.status(201).json({ success: true, shop });
  } catch (error) {
    next(error);
  }
};

// login seller
export const loginSeller = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = await authenticateWithPassword(req, "seller");
    await startSession(req, res, seller.id, "seller");

    res.status(200).json({
      success: true,
      message: "Login successful!",
      seller: { id: seller.id, email: seller.email, name: seller.name },
    });
  } catch (error) {
    next(error);
  }
};

// get logged in seller
export const getSeller = (req: Request, res: Response) => {
  res.status(200).json({ success: true, seller: req.seller });
};

// ------------------------------------------------------------------ admins

export const loginAdmin = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const admin = await authenticateWithPassword(req, "admin");
    await startSession(req, res, admin.id, "admin");
    await recordAdminLogin(admin.id);
    res.status(200).json({
      success: true,
      message: "Login successful!",
      admin: { id: admin.id, email: admin.email, name: admin.name },
    });
  } catch (error) {
    next(error);
  }
};

export const refreshAdminToken = refreshSession("admin");

export const logoutAdmin = signOut("admin");

export const getAdmin = (req: Request, res: Response) => {
  res.status(200).json({ success: true, admin: req.admin });
};
