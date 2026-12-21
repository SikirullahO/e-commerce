import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import redis from "@packages/libs/redis";
import { parseRefreshToken } from "@packages/db/repositories/auth-sessions";
import { isUuid } from "@packages/utils/ids";
import type { Role } from "@packages/middleware/types";

/**
 * Refresh cookies from before sessions existed were JWTs signed with
 * REFRESH_TOKEN_SECRET. Until they expire (7 days after issue), each one can
 * be exchanged once for a new session, so nobody is signed out by the
 * change. A password change or reset blocks the account's old cookies, and
 * signing out with one uses it up.
 *
 * Remove REFRESH_TOKEN_SECRET from the environment a week after deploying
 * sessions; that closes this path for good.
 */

/** Old cookies lived 7 days; remembering for a day longer covers them all. */
const TTL_SECONDS = 8 * 24 * 60 * 60;

const usedKey = (token: string) => `legacy_refresh:${createHash("sha256").update(token).digest("hex")}`;
const blockedKey = (role: Role, accountId: string) => `legacy_refresh_block:${role}:${accountId}`;

/** The account an old-style refresh cookie belongs to, or null when it is not a valid one. */
export const legacyAccountId = (token: string, role: Role): string | null => {
  const secret = process.env.REFRESH_TOKEN_SECRET;
  if (!secret || parseRefreshToken(token)) return null;
  try {
    const decoded = jwt.verify(token, secret);
    return typeof decoded === "object" && isUuid(decoded.id) && decoded.role === role ? decoded.id : null;
  } catch {
    return null;
  }
};

// One step in Redis: refuse when the account is blocked, else take the token's single use.
const CLAIM = `
if redis.call("EXISTS", KEYS[1]) == 1 then return "blocked" end
if redis.call("SET", KEYS[2], "1", "EX", ARGV[1], "NX") then return "ok" end
return "used"`;

export type LegacyClaim = "ok" | "used" | "blocked";

/**
 * Takes the one exchange this old cookie allows: "used" when it was already
 * exchanged or used to sign out (perhaps by another tab a moment ago),
 * "blocked" when the account's password changed since.
 */
export const claimLegacyExchange = async (token: string, role: Role, accountId: string) =>
  (await redis.eval(CLAIM, 2, blockedKey(role, accountId), usedKey(token), TTL_SECONDS)) as LegacyClaim;

/** Whether the account's old cookies have been blocked (checked again once a session exists). */
export const legacyTokensBlocked = async (role: Role, accountId: string) => (await redis.exists(blockedKey(role, accountId))) === 1;

/** Signing out with an old cookie uses it up. */
export const burnLegacyToken = async (token: string, role: Role) => {
  if (legacyAccountId(token, role)) await redis.set(usedKey(token), "1", "EX", TTL_SECONDS);
};

/**
 * After a password change or reset, none of the account's old cookies can be
 * exchanged. Called before the password changes, so no exchange can slip in
 * between the change and the block.
 */
export const blockLegacyTokens = async (role: Role, accountId: string) => {
  if (process.env.REFRESH_TOKEN_SECRET) await redis.set(blockedKey(role, accountId), "1", "EX", TTL_SECONDS);
};
