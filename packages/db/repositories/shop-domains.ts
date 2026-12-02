import { randomBytes } from "node:crypto";
import { query, queryOne, Queryable, withTransaction } from "../index";
import { openShopSql } from "./visibility";

/**
 * Shops' own domains. The shop always comes from the seller's session; a
 * domain serves a storefront only once its owner proved control of it with
 * a DNS record, and while the shop is open to buyers.
 */

export type DomainStatus = "pending" | "active" | "failing";

export interface ShopDomain {
  id: string;
  shopId: string;
  domain: string;
  verificationToken: string;
  status: DomainStatus;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  lastCheckError: string | null;
  failedChecks: number;
  createdAt: Date;
}

/** Daily checks that may fail in a row before an active domain stops being served. */
export const FAILED_CHECKS_BEFORE_OFF = 3;

const COLUMNS = `id, shop_id AS "shopId", domain, verification_token AS "verificationToken", status,
  verified_at AS "verifiedAt", last_checked_at AS "lastCheckedAt", last_check_error AS "lastCheckError",
  failed_checks AS "failedChecks", created_at AS "createdAt"`;

export const findShopDomain = (shopId: string, db?: Queryable) =>
  queryOne<ShopDomain>(`SELECT ${COLUMNS} FROM shop_domains WHERE shop_id = $1`, [shopId], db);

export type AddDomainResult = { status: "added"; domain: ShopDomain } | { status: "taken" } | { status: "has_domain" };

/** Adds a domain to a shop that has none, with a new verification token. */
export const addShopDomain = (shopId: string, domain: string) =>
  withTransaction(async (client): Promise<AddDomainResult> => {
    // One change to a shop's domain at a time.
    await client.query("SELECT id FROM shops WHERE id = $1 FOR UPDATE", [shopId]);
    if (await findShopDomain(shopId, client)) return { status: "has_domain" };
    const added = await queryOne<ShopDomain>(
      `INSERT INTO shop_domains (shop_id, domain, verification_token) VALUES ($1, $2, $3)
       ON CONFLICT (domain) DO NOTHING RETURNING ${COLUMNS}`,
      [shopId, domain, randomBytes(16).toString("hex")],
      client,
    );
    return added ? { status: "added", domain: added } : { status: "taken" };
  });

/** Removes the shop's domain; it stops serving at once. */
export const removeShopDomain = async (shopId: string, db?: Queryable) =>
  (await query("DELETE FROM shop_domains WHERE shop_id = $1 RETURNING id", [shopId], db)).length === 1;

/**
 * Records a DNS check. A passing check makes the domain active; a failing
 * one leaves a pending domain pending, and turns an active domain off after
 * FAILED_CHECKS_BEFORE_OFF failures in a row.
 */
export const recordDomainCheck = (id: string, outcome: { ok: true } | { ok: false; error: string }, db?: Queryable) =>
  queryOne<ShopDomain>(
    outcome.ok
      ? `UPDATE shop_domains
         SET status = 'active', verified_at = COALESCE(verified_at, now()), last_checked_at = now(),
             last_check_error = NULL, failed_checks = 0
         WHERE id = $1 RETURNING ${COLUMNS}`
      : `UPDATE shop_domains
         SET last_checked_at = now(), last_check_error = $2, failed_checks = failed_checks + 1,
             status = CASE WHEN status <> 'pending' AND failed_checks + 1 >= $3 THEN 'failing' ELSE status END
         WHERE id = $1 RETURNING ${COLUMNS}`,
    outcome.ok ? [id] : [id, outcome.error.slice(0, 300), FAILED_CHECKS_BEFORE_OFF],
    db,
  );

/** The open shop a host name shows, if its domain is verified and active. */
export const resolveShopDomain = async (host: string, db?: Queryable) =>
  (
    await queryOne<{ shopId: string }>(
      `SELECT d.shop_id AS "shopId" FROM shop_domains d JOIN shops s ON s.id = d.shop_id
       WHERE d.domain = $1 AND d.status = 'active' AND ${openShopSql("s")}`,
      [host],
      db,
    )
  )?.shopId ?? null;

/** Verified domains due for their daily check (and failing ones, which may come back). */
export const domainsToRecheck = (limit: number, db?: Queryable) =>
  query<ShopDomain>(
    `SELECT ${COLUMNS} FROM shop_domains
     WHERE status IN ('active', 'failing') AND (last_checked_at IS NULL OR last_checked_at < now() - interval '20 hours')
     ORDER BY last_checked_at NULLS FIRST LIMIT $1`,
    [limit],
    db,
  );
