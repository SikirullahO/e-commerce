import { NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import redis from "@packages/libs/redis";
import { AuthError, RateLimitError, ValidationError } from "@packages/error-handler";
import {
  findUserCredentialsByEmail,
  updateUserPassword,
} from "@packages/db/repositories/accounts";
import { revokeOtherSessions } from "@packages/db/repositories/auth-sessions";
import { withTransaction } from "@packages/db";
import { blockLegacyTokens } from "../utils/legacy-refresh";
import { validatePassword } from "../utils/auth.helper";

const BCRYPT_ROUNDS = 10;
const MAX_WRONG_ATTEMPTS = 5;
const WRONG_ATTEMPT_WINDOW_SECONDS = 15 * 60;

const attemptsKey = (userId: string) => `password_change_failures:${userId}`;

/**
 * Changes a signed-in buyer's password after checking the current one.
 * Other devices are signed out. More than five tries with a wrong current password within 15 minutes are
 * refused, so a session left open cannot be used to guess the password.
 */
export const changeUserPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user;
    if (!user) throw new AuthError();

    const { currentPassword, newPassword } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      throw new ValidationError("Enter your current password.");
    }
    const nextPassword = validatePassword(newPassword);

    // Count the attempt before checking it, in one step, so requests sent in
    // parallel cannot all pass the limit. The window starts at the first try.
    const key = attemptsKey(user.id);
    const result = await redis
      .multi()
      .incr(key)
      .expire(key, WRONG_ATTEMPT_WINDOW_SECONDS, "NX")
      .exec();
    const attempts = Number(result?.[0]?.[1]);
    if (!Number.isFinite(attempts)) throw new Error("Could not record the password attempt");
    if (attempts > MAX_WRONG_ATTEMPTS) {
      throw new RateLimitError("Too many wrong passwords. Please wait 15 minutes and try again.");
    }

    const account = await findUserCredentialsByEmail(user.email);
    if (!account || account.id !== user.id) throw new AuthError();
    if (!account.passwordHash) {
      throw new ValidationError(
        "Your account has no password yet. Use “Forgot password” on the login page to set one.",
      );
    }

    if (!(await bcrypt.compare(currentPassword, account.passwordHash))) {
      throw new ValidationError("Your current password is not correct.");
    }
    // The right password clears the count of earlier mistakes.
    await redis.del(key);
    if (currentPassword === nextPassword) {
      throw new ValidationError("Choose a new password that is different from the current one.");
    }

    const passwordHash = await bcrypt.hash(nextPassword, BCRYPT_ROUNDS);
    // Old-style cookies are blocked first, so none can be exchanged once the password has changed.
    await blockLegacyTokens("user", user.id);
    // The new password and signing out every other device happen together;
    // this device stays signed in.
    const signedOut = await withTransaction(async (client) => {
      if (!(await updateUserPassword(account.email, passwordHash, client))) throw new AuthError();
      return revokeOtherSessions("user", user.id, req.sessionId ?? null, "password_changed", client);
    });

    res.status(200).json({
      success: true,
      message:
        signedOut > 0
          ? `Your password has been changed, and ${signedOut === 1 ? "1 other device was" : `${signedOut} other devices were`} signed out.`
          : "Your password has been changed.",
    });
  } catch (error) {
    next(error);
  }
};
