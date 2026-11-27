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
import { prisma } from "@packages/libs/prisma";
import {
  AuthError,
  ForbiddenError,
  ValidationError,
} from "@packages/error-handler";
import type { Role } from "@packages/middleware/types";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  AUTH_COOKIES,
  clearAuthCookies,
  setAuthCookies,
} from "../utils/cookies/setCookie";
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-02-25.clover",
});

const BCRYPT_ROUNDS = 10;
const INVALID_CREDENTIALS = "Invalid email or password!";
const PASSWORD_RESET_OTP_SENT =
  "If an account exists for this email, an OTP has been sent.";

const sellerUiUrl = () =>
  (process.env.SELLER_UI_URL || "http://localhost:3001").replace(/\/+$/, "");

const signTokens = (id: string, role: Role) => ({
  accessToken: jwt.sign({ id, role }, process.env.ACCESS_TOKEN_SECRET as string, {
    expiresIn: "15m",
  }),
  refreshToken: jwt.sign(
    { id, role },
    process.env.REFRESH_TOKEN_SECRET as string,
    { expiresIn: "7d" },
  ),
});

const startSession = (res: Response, id: string, role: Role) => {
  clearAuthCookies(res, role);
  setAuthCookies(res, role, signTokens(id, role));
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

    const existingUser = await prisma.users.findUnique({ where: { email } });
    if (existingUser) {
      throw new ValidationError("User already exists with this email!");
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

    const existingUser = await prisma.users.findUnique({ where: { email } });
    if (existingUser) {
      throw new ValidationError("User already exists with this email!");
    }

    await verifyOtp(email, otp, "user-registration");
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

    await prisma.users.create({
      data: { name: name.trim(), email, password: hashedPassword },
    });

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
      ? await prisma.users.findUnique({ where: { email } })
      : await prisma.sellers.findUnique({ where: { email } });

  // Accounts created through social login have no password.
  if (!account || !account.password) {
    throw new AuthError(INVALID_CREDENTIALS);
  }

  const isMatch = await bcrypt.compare(password, account.password);
  if (!isMatch) {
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
    startSession(res, user.id, "user");

    res.status(200).json({
      success: true,
      message: "Login successful!",
      user: { id: user.id, email: user.email, name: user.name },
    });
  } catch (error) {
    return next(error);
  }
};

const refreshSession = (role: Role) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token: unknown = req.cookies?.[AUTH_COOKIES[role].refresh];
      if (!isNonEmptyString(token)) {
        throw new AuthError("Unauthorized! No refresh token.");
      }

      let decoded: jwt.JwtPayload;
      try {
        const verified = jwt.verify(
          token,
          process.env.REFRESH_TOKEN_SECRET as string,
        );
        if (typeof verified !== "object") throw new Error("Malformed token");
        decoded = verified;
      } catch {
        throw new AuthError("Unauthorized! Invalid or expired refresh token.");
      }

      if (typeof decoded.id !== "string" || decoded.role !== role) {
        throw new AuthError("Unauthorized! Invalid refresh token.");
      }

      const account =
        role === "user"
          ? await prisma.users.findUnique({
              where: { id: decoded.id },
              select: { id: true },
            })
          : await prisma.sellers.findUnique({
              where: { id: decoded.id },
              select: { id: true },
            });

      if (!account) {
        clearAuthCookies(res, role);
        throw new AuthError("Unauthorized! Account not found.");
      }

      const { accessToken } = signTokens(account.id, role);
      setAuthCookies(res, role, { accessToken });

      return res.status(200).json({ success: true });
    } catch (error) {
      return next(error);
    }
  };

// refresh access tokens
export const refreshUserToken = refreshSession("user");
export const refreshSellerToken = refreshSession("seller");

// logout
export const logoutUser = (_req: Request, res: Response) => {
  clearAuthCookies(res, "user");
  res.status(200).json({ success: true, message: "Logged out successfully." });
};

export const logoutSeller = (_req: Request, res: Response) => {
  clearAuthCookies(res, "seller");
  res.status(200).json({ success: true, message: "Logged out successfully." });
};

// get logged in user
export const getUser = (req: Request, res: Response) => {
  res.status(200).json({ success: true, user: req.user });
};

// forgot password (request OTP)
const forgotPassword =
  (role: Role) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      await requestPasswordReset(req.body.email, role);
      res.status(200).json({ success: true, message: PASSWORD_RESET_OTP_SENT });
    } catch (error) {
      next(error);
    }
  };

// verify forgot password OTP, returning a single-use reset token
const verifyForgotPassword =
  (role: Role) => async (req: Request, res: Response, next: NextFunction) => {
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
  (role: Role) => async (req: Request, res: Response, next: NextFunction) => {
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
          ? await prisma.users.findUnique({ where: { email } })
          : await prisma.sellers.findUnique({ where: { email } });
      if (!account) throw new ValidationError("Account not found.");

      if (account.password && (await bcrypt.compare(newPassword, account.password))) {
        throw new ValidationError(
          "New password can not be the same as the old password!",
        );
      }

      const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      if (role === "user") {
        await prisma.users.update({
          where: { email },
          data: { password: hashedPassword },
        });
      } else {
        await prisma.sellers.update({
          where: { email },
          data: { password: hashedPassword },
        });
      }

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

    const existingSeller = await prisma.sellers.findUnique({
      where: { email },
    });
    if (existingSeller) {
      throw new ValidationError("Seller already exists with this email!");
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

    const existingSeller = await prisma.sellers.findUnique({
      where: { email },
    });
    if (existingSeller) {
      throw new ValidationError("Seller already exists with this email!");
    }

    await verifyOtp(email, otp, "seller-registration");
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const seller = await prisma.sellers.create({
      data: {
        name: name.trim(),
        email,
        password: hashedPassword,
        country: country.trim(),
        phone_number: phone_number.trim(),
      },
      omit: { password: true },
    });

    startSession(res, seller.id, "seller");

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
      throw new ForbiddenError("You already have a shop.");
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

    const shop = await prisma.shops.create({
      data: {
        name: name.trim(),
        bio: bio.trim(),
        address: address.trim(),
        opening_hours: opening_hours.trim(),
        website: optionalString(website),
        category: category.trim(),
        sellerId: seller.id,
      },
    });

    res.status(201).json({ success: true, shop });
  } catch (error) {
    next(error);
  }
};

// create a stripe connect onboarding link for the authenticated seller
export const createStripeConnectLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = req.seller;
    if (!seller) throw new AuthError();

    let accountId = seller.stripeAccountId;
    if (!accountId) {
      const account = await stripe.accounts.create({
        type: "express",
        email: seller.email,
        country: "NG",
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
      });
      accountId = account.id;

      await prisma.sellers.update({
        where: { id: seller.id },
        data: { stripeId: accountId },
      });
    }

    const accountLink = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${sellerUiUrl()}/success`,
      return_url: `${sellerUiUrl()}/success`,
      type: "account_onboarding",
    });

    res.status(200).json({ success: true, url: accountLink.url });
  } catch (error) {
    return next(error);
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
    startSession(res, seller.id, "seller");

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
