import { NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import redis from "@packages/libs/redis";
import { AuthError, RateLimitError, ValidationError } from "@packages/error-handler";
import {
  findUserCredentialsByEmail,
  updateUserPassword,
} from "@packages/db/repositories/accounts";
import { validatePassword } from "../utils/auth.helper";

const BCRYPT_ROUNDS = 10;
const MAX_WRONG_ATTEMPTS = 5;
const WRONG_ATTEMPT_WINDOW_SECONDS = 15 * 60;

const attemptsKey = (userId: string) => `password_change_failures:${userId}`;

/**
 * Changes a signed-in buyer's password after checking the current one.
 * Repeated wrong current passwords lock the form for 15 minutes, so a
 * session left open cannot be used to guess the password.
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

    const key = attemptsKey(user.id);
    const failures = Number(await redis.get(key)) || 0;
    if (failures >= MAX_WRONG_ATTEMPTS) {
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
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, WRONG_ATTEMPT_WINDOW_SECONDS);
      throw new ValidationError("Your current password is not correct.");
    }
    if (currentPassword === nextPassword) {
      throw new ValidationError("Choose a new password that is different from the current one.");
    }

    const passwordHash = await bcrypt.hash(nextPassword, BCRYPT_ROUNDS);
    if (!(await updateUserPassword(account.email, passwordHash))) throw new AuthError();
    await redis.del(key);

    res.status(200).json({ success: true, message: "Your password has been changed." });
  } catch (error) {
    next(error);
  }
};
