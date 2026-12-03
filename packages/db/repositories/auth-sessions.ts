import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { query, queryOne, Queryable, withTransaction } from "../index";

/**
 * Signed-in sessions with rotating refresh tokens.
 *
 * The refresh cookie holds "<session id>.<secret>"; the database keeps only
 * a hash of the secret. Every refresh replaces the secret:
 *  - a secret replaced less than GRACE_SECONDS ago is still accepted, and
 *    rotates again (tabs refreshing together; a response that never reached
 *    the browser, which then still holds the older secret);
 *  - a secret replaced longer ago means someone has a copy of the cookie, so
 *    the session is ended for everyone holding it;
 *  - a secret the session never issued is just refused: knowing a session's
 *    id is not enough to sign it out.
 */

export type SessionRole = "user" | "seller" | "admin";
export type RevokeReason = "signed_out" | "signed_out_elsewhere" | "password_changed" | "reuse_detected";

export interface AuthSession {
  id: string;
  role: SessionRole;
  accountId: string;
  device: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

/** A session ends after this many days without use... */
export const IDLE_DAYS = 7;
/** ...and after this many days in any case, so a stolen cookie cannot live forever. */
export const MAX_DAYS = 30;
/**
 * How long a replaced secret is still accepted. Long enough for slow mobile
 * networks to finish a refresh; short enough that a copied cookie is caught
 * at its next use after that.
 */
export const GRACE_SECONDS = 30;
/** Replaced secrets remembered per session, to recognise a copied cookie. */
const RETIRED_KEPT = 10;
/** "Last active" is written at most this often while a session is in use. */
const TOUCH_MINUTES = 5;

const COLUMNS = `id, role, account_id AS "accountId", device, created_at AS "createdAt",
  last_used_at AS "lastUsedAt", expires_at AS "expiresAt"`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");
const sameHash = (a: string | null, b: string) => a !== null && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Splits a refresh cookie into session id and secret, or null when it is not one of ours. */
export const parseRefreshToken = (token: string): { id: string; secret: string } | null => {
  const [id, secret, extra] = token.split(".");
  return extra === undefined && UUID.test(id ?? "") && SECRET.test(secret ?? "") ? { id, secret } : null;
};

/** Starts a session; returns it with the refresh token for the cookie. */
export const createSession = async (role: SessionRole, accountId: string, device: string, db?: Queryable) => {
  const secret = newSecret();
  const session = await queryOne<AuthSession>(
    `INSERT INTO auth_sessions (role, account_id, token_hash, device, expires_at, max_expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5), now() + make_interval(days => $6))
     RETURNING ${COLUMNS}`,
    [role, accountId, hash(secret), device.slice(0, 120) || "Unknown device", IDLE_DAYS, MAX_DAYS],
    db,
  );
  return { session: session!, refreshToken: `${session!.id}.${secret}` };
};

export type RefreshResult =
  /** A new secret: set both cookies. */
  | { status: "rotated"; session: AuthSession; refreshToken: string }
  /** An old secret came back after the grace period: the session has been ended. */
  | { status: "reused"; session: AuthSession }
  | { status: "invalid" };

interface Retired {
  h: string;
  at: string;
}

/** Renews a session from its refresh token, rotating the secret. */
export const refreshSessionToken = (token: string, role: SessionRole) =>
  withTransaction(async (client): Promise<RefreshResult> => {
    const parsed = parseRefreshToken(token);
    if (!parsed) return { status: "invalid" };
    const row = await queryOne<AuthSession & { tokenHash: string; retired: Retired[]; active: boolean }>(
      `SELECT ${COLUMNS}, token_hash AS "tokenHash", retired_hashes AS retired,
              (revoked_at IS NULL AND expires_at > now()) AS active
       FROM auth_sessions WHERE id = $1 FOR UPDATE`,
      [parsed.id],
      client,
    );
    if (!row || row.role !== role || !row.active) return { status: "invalid" };
    const { tokenHash, retired, active: _active, ...session } = row;
    const presented = hash(parsed.secret);

    if (!sameHash(tokenHash, presented)) {
      const earlier = retired.find((entry) => sameHash(entry.h, presented));
      // Never issued by this session: refuse, but leave the session alone.
      if (!earlier) return { status: "invalid" };
      if (Date.now() - Date.parse(earlier.at) > GRACE_SECONDS * 1000) {
        // A secret replaced a while ago: a copy of the cookie is in use.
        await client.query("UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'reuse_detected' WHERE id = $1", [session.id]);
        return { status: "reused", session };
      }
    }

    const secret = newSecret();
    const nextRetired = [{ h: tokenHash, at: new Date().toISOString() }, ...retired].slice(0, RETIRED_KEPT);
    const updated = await queryOne<AuthSession>(
      `UPDATE auth_sessions
       SET token_hash = $2, retired_hashes = $3::jsonb, last_used_at = now(),
           expires_at = LEAST(now() + make_interval(days => $4), max_expires_at)
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [session.id, hash(secret), JSON.stringify(nextRetired), IDLE_DAYS],
      client,
    );
    return { status: "rotated", session: updated!, refreshToken: `${session.id}.${secret}` };
  });

/**
 * Whether an access token's session may still be used (checked on every
 * request), noting the session as active at most every few minutes.
 */
export const isSessionActive = async (id: string, role: SessionRole, accountId: string, db?: Queryable) => {
  const row = await queryOne<{ stale: boolean }>(
    `SELECT last_used_at < now() - make_interval(mins => $4) AS stale FROM auth_sessions
     WHERE id = $1 AND role = $2 AND account_id = $3 AND revoked_at IS NULL AND expires_at > now()`,
    [id, role, accountId, TOUCH_MINUTES],
    db,
  );
  if (!row) return false;
  if (row.stale) await query("UPDATE auth_sessions SET last_used_at = now() WHERE id = $1", [id], db);
  return true;
};

/** The account's active sessions, most recently used first. */
export const listSessions = (role: SessionRole, accountId: string, db?: Queryable) =>
  query<AuthSession>(
    `SELECT ${COLUMNS} FROM auth_sessions
     WHERE role = $1 AND account_id = $2 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY last_used_at DESC LIMIT 50`,
    [role, accountId],
    db,
  );

/** Ends one of the account's own sessions; false when it is not theirs or already ended. */
export const revokeSession = async (id: string, role: SessionRole, accountId: string, reason: RevokeReason, db?: Queryable) =>
  (
    await query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = $4
       WHERE id = $1 AND role = $2 AND account_id = $3 AND revoked_at IS NULL RETURNING id`,
      [id, role, accountId, reason],
      db,
    )
  ).length === 1;

/** Ends every session of the account except `keepId` (all of them when null); returns how many. */
export const revokeOtherSessions = async (
  role: SessionRole,
  accountId: string,
  keepId: string | null,
  reason: RevokeReason,
  db?: Queryable,
) =>
  (
    await query(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = $4
       WHERE role = $1 AND account_id = $2 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid) RETURNING id`,
      [role, accountId, keepId, reason],
      db,
    )
  ).length;

/**
 * Signs out the session a refresh cookie belongs to, if the cookie is
 * genuine: its current secret, or one replaced within the grace period.
 */
export const revokeByRefreshToken = async (token: string, role: SessionRole, db?: Queryable) => {
  const parsed = parseRefreshToken(token);
  if (!parsed) return false;
  const presented = hash(parsed.secret);
  return (
    (
      await query(
        `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'signed_out'
         WHERE id = $1 AND role = $2 AND revoked_at IS NULL
           AND (token_hash = $3 OR EXISTS (
             SELECT 1 FROM jsonb_array_elements(retired_hashes) r
             WHERE r->>'h' = $3 AND (r->>'at')::timestamptz > now() - make_interval(secs => $4)))
         RETURNING id`,
        [parsed.id, role, presented, GRACE_SECONDS],
        db,
      )
    ).length === 1
  );
};

/** Removes sessions that ended more than 30 days ago (kept a while for support questions). */
export const removeOldSessions = async (db?: Queryable) => {
  // Two statements, each using its own index.
  const ended = await query("DELETE FROM auth_sessions WHERE revoked_at < now() - interval '30 days' RETURNING id", [], db);
  const expired = await query("DELETE FROM auth_sessions WHERE expires_at < now() - interval '30 days' RETURNING id", [], db);
  return ended.length + expired.length;
};
