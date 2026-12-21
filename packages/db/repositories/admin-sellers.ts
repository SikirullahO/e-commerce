import { query, queryOne, Queryable, withTransaction } from "../index";
import type { SellerVerificationStatus } from "./accounts";
import { Actor, recordAuditEvent } from "./admins";
import { revokeOtherSessions } from "./auth-sessions";
import type { PaymentProviderId } from "@packages/payments/provider";

/**
 * Seller verification and suspension for platform administrators. Every
 * function here must only be reachable through admin-authenticated routes,
 * except requestSellerReview, which the seller calls for themself.
 */

/** "suspended" lists suspended sellers whatever their verification. */
export type SellerListFilter = SellerVerificationStatus | "suspended";

export interface AdminSellerSummary {
  id: string;
  name: string;
  email: string;
  verificationStatus: SellerVerificationStatus;
  verificationNote: string | null;
  verifiedAt: Date | null;
  suspendedAt: Date | null;
  createdAt: Date;
  shopId: string | null;
  shopName: string | null;
  shopCategory: string | null;
  shopClosed: boolean;
  /** Products not deleted by the seller. */
  productCount: number;
  /** The seller's bank account is connected to the active payment provider for payouts. */
  payoutReady: boolean;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

/**
 * Sellers by status, with an optional name, email or shop-name search.
 * Sellers waiting for review are listed oldest first (a queue); the other
 * lists newest first.
 */
export const listSellersForAdmin = (
  options: {
    status?: SellerListFilter;
    search?: string;
    limit: number;
    offset: number;
    /** The provider payments currently go through; "connected" means connected there. */
    provider?: PaymentProviderId;
  },
  db?: Queryable,
) =>
  query<AdminSellerSummary>(
    `SELECT se.id, se.name, se.email,
            se.verification_status AS "verificationStatus", se.verification_note AS "verificationNote",
            se.verified_at AS "verifiedAt", se.suspended_at AS "suspendedAt", se.created_at AS "createdAt",
            sh.id AS "shopId", sh.name AS "shopName", sh.category AS "shopCategory",
            (sh.closed_at IS NOT NULL) AS "shopClosed",
            (SELECT count(*)::int FROM products p WHERE p.shop_id = sh.id AND p.deleted_at IS NULL)
              AS "productCount",
            EXISTS (SELECT 1 FROM seller_payout_accounts pa
                    WHERE pa.seller_id = se.id AND pa.provider_account_code IS NOT NULL AND pa.provider = $5)
              AS "payoutReady"
     FROM sellers se LEFT JOIN shops sh ON sh.seller_id = se.id
     WHERE ($1::text IS NULL
            OR ($1 = 'suspended' AND se.suspended_at IS NOT NULL)
            OR ($1 <> 'suspended' AND se.verification_status = $1 AND se.suspended_at IS NULL
                -- The review queue holds sellers with a shop to review.
                AND ($1 <> 'pending' OR sh.id IS NOT NULL)))
       AND ($2::text IS NULL OR se.name ILIKE $2 OR se.email ILIKE $2 OR sh.name ILIKE $2)
     ORDER BY CASE WHEN $1 = 'pending' THEN se.created_at END ASC,
              se.created_at DESC, se.id
     LIMIT $3 OFFSET $4`,
    [
      options.status ?? null,
      options.search ? `%${escapeLike(options.search)}%` : null,
      options.limit,
      options.offset,
      options.provider ?? "paystack",
    ],
    db,
  );

export interface AdminSellerDetail {
  seller: {
    id: string;
    name: string;
    email: string;
    phoneNumber: string;
    country: string;
    verificationStatus: SellerVerificationStatus;
    verificationNote: string | null;
    verifiedAt: Date | null;
    suspendedAt: Date | null;
    suspensionReason: string | null;
    createdAt: Date;
  };
  shop: {
    id: string;
    name: string;
    bio: string | null;
    category: string;
    address: string;
    openingHours: string | null;
    website: string | null;
    avatarUrl: string | null;
    closedAt: Date | null;
    createdAt: Date;
  } | null;
  /** Only what is stored: bank, account name and last four digits. */
  payoutAccount: {
    bankName: string;
    accountName: string;
    accountNumberLast4: string;
    connected: boolean;
  } | null;
  counts: { products: number; liveProducts: number; orders: number; deliveredOrders: number };
}

/** Everything an admin needs to verify or suspend one seller. */
export const findSellerForAdmin = async (
  sellerId: string,
  /** The provider payments currently go through; "connected" means connected there. */
  provider: PaymentProviderId = "paystack",
  db?: Queryable,
): Promise<AdminSellerDetail | null> => {
  const seller = await queryOne<AdminSellerDetail["seller"]>(
    `SELECT id, name, email, phone_number AS "phoneNumber", country,
            verification_status AS "verificationStatus", verification_note AS "verificationNote",
            verified_at AS "verifiedAt", suspended_at AS "suspendedAt",
            suspension_reason AS "suspensionReason", created_at AS "createdAt"
     FROM sellers WHERE id = $1`,
    [sellerId],
    db,
  );
  if (!seller) return null;

  const [shop, payoutAccount, counts] = await Promise.all([
    queryOne<NonNullable<AdminSellerDetail["shop"]>>(
      `SELECT id, name, bio, category, address, opening_hours AS "openingHours", website,
              avatar_url AS "avatarUrl", closed_at AS "closedAt", created_at AS "createdAt"
       FROM shops WHERE seller_id = $1`,
      [sellerId],
      db,
    ),
    queryOne<NonNullable<AdminSellerDetail["payoutAccount"]>>(
      `SELECT bank_name AS "bankName", account_name AS "accountName",
              account_number_last4 AS "accountNumberLast4",
              (provider_account_code IS NOT NULL AND provider = $2) AS connected
       FROM seller_payout_accounts WHERE seller_id = $1`,
      [sellerId, provider],
      db,
    ),
    queryOne<AdminSellerDetail["counts"]>(
      `SELECT
         (SELECT count(*)::int FROM products p JOIN shops sh ON sh.id = p.shop_id
          WHERE sh.seller_id = $1 AND p.deleted_at IS NULL) AS products,
         (SELECT count(*)::int FROM products p JOIN shops sh ON sh.id = p.shop_id
          WHERE sh.seller_id = $1 AND p.deleted_at IS NULL AND p.status = 'Active'
            AND p.removed_at IS NULL) AS "liveProducts",
         (SELECT count(*)::int FROM shop_orders so JOIN shops sh ON sh.id = so.shop_id
          WHERE sh.seller_id = $1) AS orders,
         (SELECT count(*)::int FROM shop_orders so JOIN shops sh ON sh.id = so.shop_id
          WHERE sh.seller_id = $1 AND so.status = 'delivered') AS "deliveredOrders"`,
      [sellerId],
      db,
    ),
  ]);

  return {
    seller,
    shop,
    payoutAccount,
    counts: counts ?? { products: 0, liveProducts: 0, orders: 0, deliveredOrders: 0 },
  };
};

export type ReviewSellerResult =
  | "verified"
  | "rejected"
  | "not_found"
  /** A seller without a shop has nothing to verify yet. */
  | "no_shop"
  | "already_verified"
  /** Only a seller waiting for review can be rejected; suspend a verified one. */
  | "not_pending";

/**
 * Verifies a seller (making their shop visible to buyers, unless suspended)
 * or rejects them with a reason they will see. Recorded in the audit log.
 */
export const reviewSeller = (
  sellerId: string,
  actor: Actor,
  decision: { verify: true } | { reject: string },
) =>
  withTransaction(async (client): Promise<ReviewSellerResult> => {
    const current = await queryOne<{ status: SellerVerificationStatus; hasShop: boolean; name: string; email: string }>(
      `SELECT verification_status AS status, name, email,
              EXISTS (SELECT 1 FROM shops WHERE seller_id = sellers.id) AS "hasShop"
       FROM sellers WHERE id = $1 FOR UPDATE`,
      [sellerId],
      client,
    );
    if (!current) return "not_found";

    if ("verify" in decision) {
      if (current.status === "verified") return "already_verified";
      if (!current.hasShop) return "no_shop";
      await client.query(
        `UPDATE sellers SET verification_status = 'verified', verified_at = now(),
           verification_note = NULL
         WHERE id = $1`,
        [sellerId],
      );
      await recordAuditEvent(client, actor, {
        action: "seller.verified",
        targetType: "seller",
        targetId: sellerId,
        details: { seller: current.name, email: current.email, previousStatus: current.status },
      });
      return "verified";
    }

    if (current.status !== "pending") return "not_pending";
    await client.query(
      `UPDATE sellers SET verification_status = 'rejected', verification_note = $2 WHERE id = $1`,
      [sellerId, decision.reject],
    );
    await recordAuditEvent(client, actor, {
      action: "seller.rejected",
      targetType: "seller",
      targetId: sellerId,
      details: { seller: current.name, email: current.email, reason: decision.reject },
    });
    return "rejected";
  });

export type SuspensionResult = "done" | "not_found" | "unchanged";

/**
 * Suspends a seller (hiding their shop and products from buyers at once) or
 * lifts the suspension. The shop row is locked first, as closing a shop
 * does, so a checkout in progress either finishes before the suspension or
 * sees it.
 */
export const setSellerSuspension = (
  sellerId: string,
  actor: Actor,
  change: { suspend: string } | { reinstate: true },
  details: Record<string, unknown> = {},
) => withTransaction((client) => setSellerSuspensionIn(client, sellerId, actor, change, details));

/** setSellerSuspension inside the caller's transaction; `details` are added to the audit entry. */
export const setSellerSuspensionIn = async (
  client: Queryable,
  sellerId: string,
  actor: Actor,
  change: { suspend: string } | { reinstate: true },
  details: Record<string, unknown> = {},
): Promise<SuspensionResult> => {
  await client.query("SELECT id FROM shops WHERE seller_id = $1 FOR UPDATE", [sellerId]);
  const suspend = "suspend" in change;
  const updated = await queryOne<{ name: string; email: string }>(
    suspend
      ? `UPDATE sellers SET suspended_at = now(), suspension_reason = $2
         WHERE id = $1 AND suspended_at IS NULL RETURNING name, email`
      : `UPDATE sellers SET suspended_at = NULL, suspension_reason = NULL
         WHERE id = $1 AND suspended_at IS NOT NULL RETURNING name, email`,
    suspend ? [sellerId, change.suspend] : [sellerId],
    client,
  );
  if (!updated) {
    const exists = await queryOne("SELECT 1 FROM sellers WHERE id = $1", [sellerId], client);
    return exists ? "unchanged" : "not_found";
  }
  // A suspended seller is signed out everywhere; they can sign in again to
  // read why, but sessions from before (perhaps stolen ones) are gone.
  if (suspend) await revokeOtherSessions("seller", sellerId, null, "account_disabled", client);
  await recordAuditEvent(client, actor, {
    action: suspend ? "seller.suspended" : "seller.reinstated",
    targetType: "seller",
    targetId: sellerId,
    details: {
      seller: updated.name,
      email: updated.email,
      ...(suspend ? { reason: change.suspend } : {}),
      ...details,
    },
  });
  return "done";
};

/**
 * A rejected seller asks to be reviewed again after fixing their details.
 * The rejection reason is kept so the reviewing admin sees it.
 */
export const requestSellerReview = async (sellerId: string, db?: Queryable) => {
  const row = await queryOne<{ id: string }>(
    `UPDATE sellers SET verification_status = 'pending'
     WHERE id = $1 AND verification_status = 'rejected' RETURNING id`,
    [sellerId],
    db,
  );
  return row !== null;
};
