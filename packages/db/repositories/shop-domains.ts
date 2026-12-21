import { randomBytes } from "node:crypto";
import { query, queryOne, Queryable, withTransaction } from "../index";
import { openShopSql } from "./visibility";

/**
 * Shops' own domains. The shop always comes from the seller's session; a
 * domain serves a storefront only once its owner proved control of it with
 * a DNS record, and while the shop is open to buyers.
 *
 * Adding a domain is only a claim: several shops may claim the same domain,
 * each with its own token, so nobody can block a domain by claiming it
 * first. The shop whose token appears in DNS gets it, and every other claim
 * on that domain is removed.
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
  lastOkAt: Date | null;
  createdAt: Date;
}

/** Daily checks that may fail in a row before an active domain stops being served. */
export const FAILED_CHECKS_BEFORE_OFF = 3;
/** An unverified claim is removed after this many days. */
export const PENDING_DAYS = 7;
/** A domain whose proof has been missing this many days is removed. */
export const FAILING_DAYS = 30;

const COLUMNS = `id, shop_id AS "shopId", domain, verification_token AS "verificationToken", status,
  verified_at AS "verifiedAt", last_checked_at AS "lastCheckedAt", last_check_error AS "lastCheckError",
  failed_checks AS "failedChecks", last_ok_at AS "lastOkAt", created_at AS "createdAt"`;

export const findShopDomain = (shopId: string, db?: Queryable) =>
  queryOne<ShopDomain>(`SELECT ${COLUMNS} FROM shop_domains WHERE shop_id = $1`, [shopId], db);

export type AddDomainResult = { status: "added"; domain: ShopDomain } | { status: "has_domain" };

/** Adds a domain claim to a shop that has none, with a new verification token. */
export const addShopDomain = (shopId: string, domain: string) =>
  withTransaction(async (client): Promise<AddDomainResult> => {
    // One change to a shop's domain at a time.
    await client.query("SELECT id FROM shops WHERE id = $1 FOR UPDATE", [shopId]);
    if (await findShopDomain(shopId, client)) return { status: "has_domain" };
    const added = await queryOne<ShopDomain>(
      `INSERT INTO shop_domains (shop_id, domain, verification_token) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [shopId, domain, randomBytes(16).toString("hex")],
      client,
    );
    return { status: "added", domain: added! };
  });

/** Removes the shop's domain; it stops serving at once. */
export const removeShopDomain = async (shopId: string, db?: Queryable) =>
  (await query("DELETE FROM shop_domains WHERE shop_id = $1 RETURNING id", [shopId], db)).length === 1;

/**
 * A seller's own "check now", at most once per `intervalSeconds`: marks the
 * domain as being checked and returns it, or null when it was checked too
 * recently (or the shop has no domain). Two clicks at once get one check.
 */
export const claimManualCheck = (shopId: string, intervalSeconds: number, db?: Queryable) =>
  queryOne<ShopDomain>(
    `UPDATE shop_domains SET last_checked_at = now()
     WHERE shop_id = $1 AND (last_checked_at IS NULL OR last_checked_at < now() - make_interval(secs => $2))
     RETURNING ${COLUMNS}`,
    [shopId, intervalSeconds],
    db,
  );

export type CheckOutcome = { ok: true } | { ok: false; error: string };

/**
 * Records a DNS check.
 *  - Passing: the domain becomes active, and any other shop's claim on the
 *    same domain is removed (the proof shows who controls it now).
 *  - Failing, daily check: a pending domain stays pending; an active one is
 *    turned off after FAILED_CHECKS_BEFORE_OFF failures in a row.
 *  - Failing, the seller's own check: only the message is recorded, so a
 *    few clicks during a DNS hiccup never turn a domain off.
 * Returns null when the domain was removed meanwhile.
 */
export const recordDomainCheck = (id: string, outcome: CheckOutcome, source: "daily" | "manual") =>
  withTransaction(async (client) => {
    const daily = source === "daily";
    if (outcome.ok) {
      const row = await queryOne<{ domain: string }>("SELECT domain FROM shop_domains WHERE id = $1", [id], client);
      if (!row) return null;
      // One verification of a domain at a time, so two shops proving it at once cannot both win.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('shop_domain:' || $1))", [row.domain]);
      // Another shop proved it first and removed this claim meanwhile: nothing to record.
      if (!(await queryOne("SELECT id FROM shop_domains WHERE id = $1", [id], client))) return null;
      await client.query("DELETE FROM shop_domains WHERE domain = $1 AND id <> $2", [row.domain, id]);
      return queryOne<ShopDomain>(
        `UPDATE shop_domains
         SET status = 'active', verified_at = COALESCE(verified_at, now()), last_ok_at = now(), last_checked_at = now(),
             last_check_error = NULL, failed_checks = 0, rechecked_at = CASE WHEN $2 THEN now() ELSE rechecked_at END
         WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, daily],
        client,
      );
    }
    const error = outcome.error.slice(0, 300);
    return daily
      ? queryOne<ShopDomain>(
          `UPDATE shop_domains
           SET last_checked_at = now(), rechecked_at = now(), last_check_error = $2, failed_checks = failed_checks + 1,
               status = CASE WHEN status <> 'pending' AND failed_checks + 1 >= $3 THEN 'failing' ELSE status END
           WHERE id = $1 RETURNING ${COLUMNS}`,
          [id, error, FAILED_CHECKS_BEFORE_OFF],
          client,
        )
      : queryOne<ShopDomain>(
          `UPDATE shop_domains SET last_checked_at = now(), last_check_error = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
          [id, error],
          client,
        );
  });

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

/** Whether the product with this slug is one of the shop's (a shop's domain shows only its own). */
export const shopHasProduct = async (shopId: string, slug: string, db?: Queryable) =>
  (await queryOne<{ yes: boolean }>("SELECT true AS yes FROM products WHERE shop_id = $1 AND slug = $2", [shopId, slug], db)) !== null;

/**
 * Verified domains due for their daily check (failing ones too, which may
 * come back). Only the daily check itself postpones the next one.
 */
export const domainsToRecheck = (limit: number, db?: Queryable) =>
  query<ShopDomain>(
    `SELECT ${COLUMNS} FROM shop_domains
     WHERE status IN ('active', 'failing') AND (rechecked_at IS NULL OR rechecked_at < now() - interval '20 hours')
     ORDER BY rechecked_at NULLS FIRST LIMIT $1`,
    [limit],
    db,
  );

/**
 * Removes claims never verified within PENDING_DAYS, and domains whose proof
 * has been missing for FAILING_DAYS, so they free up for their real owner.
 */
export const removeStaleDomains = async (db?: Queryable) =>
  (
    await query(
      `DELETE FROM shop_domains
       WHERE (status = 'pending' AND created_at < now() - make_interval(days => $1))
          OR (status = 'failing' AND COALESCE(last_ok_at, verified_at) < now() - make_interval(days => $2))
       RETURNING id`,
      [PENDING_DAYS, FAILING_DAYS],
      db,
    )
  ).length;
