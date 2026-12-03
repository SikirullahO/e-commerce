import { randomUUID } from "node:crypto";
import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import {
  createSession,
  isSessionActive,
  listSessions,
  parseRefreshToken,
  refreshSessionToken,
  removeOldSessions,
  revokeByRefreshToken,
  revokeOtherSessions,
  revokeSession,
} from "./auth-sessions";

beforeEach(resetTables);
afterAll(closePool);

const rotated = (token: string) => rotated2(token, "user");
const rotated2 = async (token: string, role: "user" | "seller") => {
  const result = await refreshSessionToken(token, role);
  if (result.status !== "rotated") throw new Error(`expected rotation, got ${result.status}`);
  return result;
};

describe("auth sessions", () => {
  it("rotate the refresh token on every use, and store only its hash", async () => {
    const account = randomUUID();
    const { session, refreshToken } = await createSession("user", account, "Chrome on Windows");
    expect(parseRefreshToken(refreshToken)).toMatchObject({ id: session.id });
    const [row] = await query<{ token_hash: string }>("SELECT token_hash FROM auth_sessions WHERE id = $1", [session.id]);
    expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(refreshToken).not.toContain(row.token_hash);

    const first = await rotated(refreshToken);
    expect(first.refreshToken).not.toBe(refreshToken);
    const second = await rotated(first.refreshToken);
    expect(second.session.id).toBe(session.id);
    expect(await isSessionActive(session.id, "user", account)).toBe(true);
  });

  it("accept just-replaced tokens (tabs together, lost responses), and end the session when an old one comes back later", async () => {
    const account = randomUUID();
    const { session, refreshToken: t0 } = await createSession("user", account, "Chrome on Windows");
    // Three tabs at once: A and C rotate in turn, B's request with T0 arrives last.
    const t1 = (await rotated(t0)).refreshToken;
    const t2 = (await rotated(t1)).refreshToken;
    // Within the grace period, the old tokens get the current one back, not a new one,
    // so whichever answer the browser keeps last, its cookie is current.
    expect((await rotated(t0)).refreshToken).toBe(t2);
    expect((await rotated(t1)).refreshToken).toBe(t2);
    const t4 = (await rotated(t2)).refreshToken;
    expect(new Set([t0, t1, t2, t4]).size).toBe(4);

    // Much later, a replaced token is a copy in someone else's hands.
    await query(
      `UPDATE auth_sessions SET retired_hashes = (
         SELECT jsonb_agg(jsonb_set(r, '{at}', to_jsonb((now() - interval '5 minutes')::text))) FROM jsonb_array_elements(retired_hashes) r)
       WHERE id = $1`,
      [session.id],
    );
    expect(await refreshSessionToken(t1, "user")).toMatchObject({ status: "reused" });
    expect(await isSessionActive(session.id, "user", account)).toBe(false);
    // The genuine holder is signed out too.
    expect(await refreshSessionToken(t4, "user")).toEqual({ status: "invalid" });
  });

  it("rotate rather than end the session when a just-replaced token comes back and the current one cannot be read", async () => {
    const account = randomUUID();
    const { session, refreshToken: t0 } = await createSession("user", account, "Chrome on Windows");
    const t1 = (await rotated(t0)).refreshToken;
    // As after the signing key changed, or for a session rotated before the current token was stored.
    await query("UPDATE auth_sessions SET current_secret_enc = NULL WHERE id = $1", [session.id]);
    const again = await rotated(t0);
    expect(again.refreshToken).not.toBe(t1);
    expect(await isSessionActive(session.id, "user", account)).toBe(true);
  });

  it("refuse a made-up secret without ending the session, so a session id alone cannot sign anyone out", async () => {
    const account = randomUUID();
    const { session, refreshToken } = await createSession("seller", account, "Firefox on Linux");
    expect(await refreshSessionToken("not-a-token", "seller")).toEqual({ status: "invalid" });
    expect(await refreshSessionToken(`${session.id}.${"A".repeat(43)}`, "seller")).toEqual({ status: "invalid" });
    expect(await isSessionActive(session.id, "seller", account)).toBe(true);
    expect(await refreshSessionToken(refreshToken, "user")).toEqual({ status: "invalid" });
    await rotated2(refreshToken, "seller");
  });

  it("refuse expired and ended sessions", async () => {
    const account = randomUUID();
    const { session, refreshToken } = await createSession("user", account, "Firefox on Linux");
    await query("UPDATE auth_sessions SET expires_at = now() - interval '1 second', max_expires_at = now() WHERE id = $1", [session.id]);
    expect(await refreshSessionToken(refreshToken, "user")).toEqual({ status: "invalid" });
    expect(await isSessionActive(session.id, "user", account)).toBe(false);
  });

  it("note the session as active at most every few minutes", async () => {
    const account = randomUUID();
    const { session } = await createSession("user", account, "Chrome on Windows");
    await query("UPDATE auth_sessions SET last_used_at = now() - interval '1 hour' WHERE id = $1", [session.id]);
    expect(await isSessionActive(session.id, "user", account)).toBe(true);
    const [row] = await query<{ recent: boolean }>("SELECT last_used_at > now() - interval '1 minute' AS recent FROM auth_sessions WHERE id = $1", [
      session.id,
    ]);
    expect(row.recent).toBe(true);
  });

  it("never stay alive past the 30-day limit, however often used", async () => {
    const { session, refreshToken } = await createSession("user", randomUUID(), "Safari on iOS");
    await query("UPDATE auth_sessions SET max_expires_at = now() + interval '1 day', expires_at = now() + interval '1 day' WHERE id = $1", [
      session.id,
    ]);
    const { session: renewed } = await rotated(refreshToken);
    expect(renewed.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(24 * 3600 * 1000 + 5_000);
  });

  it("count only devices still in use when signing out the others", async () => {
    const account = randomUUID();
    const here = await createSession("user", account, "Chrome on Windows");
    await createSession("user", account, "Safari on iOS");
    const stale = await createSession("user", account, "Firefox on Linux");
    await query("UPDATE auth_sessions SET expires_at = now() - interval '1 day' WHERE id = $1", [stale.session.id]);
    expect(await revokeOtherSessions("user", account, here.session.id, "signed_out_elsewhere")).toBe(1);
  });

  it("list and end only the account's own sessions", async () => {
    const [ada, bola] = [randomUUID(), randomUUID()];
    const laptop = await createSession("user", ada, "Chrome on Windows");
    const phone = await createSession("user", ada, "Safari on iOS");
    const tablet = await createSession("user", ada, "Chrome on Android");
    const bolas = await createSession("user", bola, "Edge on Windows");
    await createSession("seller", ada, "Chrome on Windows"); // same id as a seller: a different account

    expect((await listSessions("user", ada)).map((s) => s.device).sort()).toEqual(["Chrome on Android", "Chrome on Windows", "Safari on iOS"]);
    expect(await revokeSession(bolas.session.id, "user", ada, "signed_out_elsewhere")).toBe(false);
    expect(await revokeSession(phone.session.id, "user", ada, "signed_out_elsewhere")).toBe(true);
    expect(await isSessionActive(phone.session.id, "user", ada)).toBe(false);

    expect(await revokeOtherSessions("user", ada, laptop.session.id, "signed_out_elsewhere")).toBe(1);
    expect(await isSessionActive(tablet.session.id, "user", ada)).toBe(false);
    expect((await listSessions("user", ada)).map((s) => s.id)).toEqual([laptop.session.id]);
    expect(await listSessions("seller", ada)).toHaveLength(1);
    expect(await isSessionActive(bolas.session.id, "user", bola)).toBe(true);

    // A password reset ends all of them.
    expect(await revokeOtherSessions("user", ada, null, "password_changed")).toBe(1);
    expect(await listSessions("user", ada)).toEqual([]);
  });

  it("sign out with the cookie only when it is genuine, and clean up old sessions", async () => {
    const { session, refreshToken } = await createSession("admin", randomUUID(), "Chrome on macOS");
    expect(await revokeByRefreshToken(`${session.id}.${"B".repeat(43)}`, "admin")).toBe(false);
    expect(await revokeByRefreshToken(refreshToken, "user")).toBe(false);
    // A token replaced long ago cannot sign out (it is a copy, not the browser's cookie).
    const next = await refreshSessionToken(refreshToken, "admin");
    if (next.status !== "rotated") throw new Error("expected rotation");
    await query(`UPDATE auth_sessions SET retired_hashes = jsonb_set(retired_hashes, '{0,at}', to_jsonb((now() - interval '5 minutes')::text))`);
    expect(await revokeByRefreshToken(refreshToken, "admin")).toBe(false);
    expect(await revokeByRefreshToken(next.refreshToken, "admin")).toBe(true);
    expect(await revokeByRefreshToken(next.refreshToken, "admin")).toBe(false);

    // Ended or expired more than 30 days ago: removed.
    const old = await createSession("admin", randomUUID(), "Chrome on macOS");
    await query("UPDATE auth_sessions SET revoked_at = now() - interval '31 days' WHERE id = $1", [session.id]);
    await query("UPDATE auth_sessions SET expires_at = now() - interval '31 days', max_expires_at = now() - interval '31 days' WHERE id = $1", [
      old.session.id,
    ]);
    await createSession("admin", randomUUID(), "Chrome on macOS");
    expect(await removeOldSessions()).toBe(2);
  });
});
