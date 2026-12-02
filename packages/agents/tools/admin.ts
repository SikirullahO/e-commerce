import {
  aiActivity,
  listingForReview,
  operationalAlerts,
  sellerPerformance,
  topShops,
} from "@packages/db/repositories/admin-insights";
import { getPlatformStats, listRefundQueue } from "@packages/db/repositories/admin-orders";
import { listProductsForAdmin } from "@packages/db/repositories/admin-products";
import { listSellersForAdmin } from "@packages/db/repositories/admin-sellers";
import { listDisputes, listOwedOrderRefunds } from "@packages/db/repositories/cases";
import { listChatReports } from "@packages/db/repositories/chat";
import { activeProviderId } from "@packages/payments";
import { fromMinorUnits } from "@packages/utils/money";
import { Infer, s } from "../schema";
import type { ReadTool } from "../types";

/**
 * What the administrator agent can look at. Each tool needs the same admin
 * permission as the matching admin page, so the agent never sees more than
 * the admin could. Buyers' names, emails, phone numbers and addresses are
 * left out of every result: they would be sent to the model provider, and
 * the analysis does not need them. Reported chat messages are not read
 * here either: opening a report stays a recorded action of an admin.
 */

const naira = (minor: number, currency = "NGN") => fromMinorUnits(minor, currency);
const daysSince = (date: Date) => Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
const percent = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 100));

export const getMarketplaceOverviewTool: ReadTool<Record<string, never>> = {
  name: "get_marketplace_overview",
  description: "Marketplace figures: orders by status, sales in the last 30 days, buyers, sellers, live products, sellers awaiting review, refunds owed, and the top shops by sales.",
  parameters: s.object({}),
  roles: ["admin"],
  permission: "view_dashboard",
  risk: "read",
  sideEffects: "none",
  async run() {
    const [stats, shops] = await Promise.all([getPlatformStats(), topShops(30, 5)]);
    return {
      ordersByStatus: stats.ordersByStatus,
      salesLast30Days: stats.salesLast30Days.map((row) => ({ currency: row.currency, total: naira(row.totalMinor, row.currency), orders: row.orders })),
      buyers: stats.buyers,
      sellers: stats.sellers,
      sellersAwaitingReview: stats.sellersAwaitingReview,
      liveProducts: stats.liveProducts,
      paymentRefundsOwed: stats.refundsOwed,
      topShopsLast30Days: shops.map((shop) => ({
        shop: shop.shopName,
        sellerId: shop.sellerId,
        sales: naira(shop.salesMinor),
        orders: shop.orders,
        cancelled: shop.cancelled,
      })),
    };
  },
};

const SELLER_STATUSES = ["pending", "verified", "rejected", "suspended"] as const;
const findSellersInput = s.object({
  status: s.optional(s.enumOf(SELLER_STATUSES, "Only sellers in this state")),
  search: s.optional(s.string({ min: 2, max: 60, description: "Part of a seller or shop name" })),
  limit: s.optional(s.integer({ min: 1, max: 30, description: "How many (default 10)" })),
});

export const findSellersTool: ReadTool<Infer<typeof findSellersInput>> = {
  name: "find_sellers",
  description: "Find sellers by state (pending review, verified, rejected, suspended) or by name, with their shop and product count. Use the id with get_seller_performance.",
  parameters: findSellersInput,
  roles: ["admin"],
  permission: "manage_sellers",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    // Payout readiness as the Sellers page shows it: with the provider payments use now.
    const sellers = await listSellersForAdmin({
      provider: activeProviderId(),
      status: input.status,
      search: input.search,
      limit: input.limit ?? 10,
      offset: 0,
    });
    return {
      sellers: sellers.map((seller) => ({
        sellerId: seller.id,
        name: seller.name,
        state: seller.suspendedAt ? "suspended" : seller.verificationStatus,
        joined: seller.createdAt.toISOString().slice(0, 10),
        shop: seller.shopName,
        shopClosed: seller.shopClosed,
        products: seller.productCount,
        payoutReady: seller.payoutReady,
      })),
    };
  },
};

const sellerInput = s.object({ sellerId: s.uuid("The seller's id") });

export const getSellerPerformanceTool: ReadTool<Infer<typeof sellerInput>> = {
  name: "get_seller_performance",
  description: "One seller's performance and risk signals: sales, cancellations, slow shipping, disputes, ratings, taken-down products and chat reports.",
  parameters: sellerInput,
  roles: ["admin"],
  permission: "manage_sellers",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const p = await sellerPerformance(input.sellerId);
    if (!p) return { found: false };
    return {
      found: true,
      seller: {
        sellerId: p.sellerId,
        name: p.sellerName,
        state: p.suspended ? "suspended" : p.verificationStatus,
        joined: p.joinedAt.toISOString().slice(0, 10),
        shop: p.shopName,
        shopClosed: p.shopClosed,
        products: { total: p.products, live: p.liveProducts, takenDown: p.takenDown },
        sales: { last30Days: naira(p.sales30dMinor), allTime: naira(p.salesAllTimeMinor) },
        last90Days: {
          shopOrders: p.shopOrders90d,
          delivered: p.delivered90d,
          cancelled: p.cancelled90d,
          cancellationRatePercent: percent(p.cancelled90d, p.shopOrders90d),
        },
        slowToShipNow: p.slowToShip,
        openBuyerRequests: p.openRequests,
        disputes: { total: p.disputes, decidedForBuyer: p.disputesLostBySeller },
        productRating: { average: p.averageProductRating, reviews: p.productReviews },
        chatReports: p.chatReports,
      },
    };
  },
};

const MODERATION_FILTERS = ["live", "hidden", "taken_down"] as const;
const findProductsInput = s.object({
  filter: s.optional(s.enumOf(MODERATION_FILTERS, "live, hidden from buyers, or taken down by Ebuy")),
  search: s.optional(s.string({ min: 2, max: 60, description: "Part of a product title or shop name" })),
  limit: s.optional(s.integer({ min: 1, max: 30, description: "How many (default 10)" })),
});

export const findProductsForReviewTool: ReadTool<Infer<typeof findProductsInput>> = {
  name: "find_products_for_review",
  description: "Find products to moderate by title or shop, live, hidden or taken down. Use check_listing on one to see policy findings.",
  parameters: findProductsInput,
  roles: ["admin"],
  permission: "moderate_products",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const products = await listProductsForAdmin({ filter: input.filter, search: input.search, limit: input.limit ?? 10, offset: 0 });
    return {
      products: products.map((p) => ({
        productId: p.id,
        title: p.title,
        shop: p.shopName,
        sellerId: p.sellerId,
        price: naira(p.salePriceMinor, p.currency),
        currency: p.currency,
        stock: p.stock,
        live: p.live,
        takenDown: p.removedAt ? { reason: p.removalReason, on: p.removedAt.toISOString().slice(0, 10) } : null,
      })),
    };
  },
};

const OFF_PLATFORM = [
  { pattern: /https?:\/\/|www\./i, finding: "Contains a link (may take buyers off Ebuy)" },
  { pattern: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, finding: "Contains an email address" },
  { pattern: /(?:\+?234[\s-]?(?:\(0\)[\s-]?)?|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b/, finding: "Contains a phone number" },
  { pattern: /\b(whats\s?app|telegram|dm me|call me|pay (?:me )?directly|bank transfer)\b/i, finding: "Asks buyers to deal outside Ebuy" },
];
// Phrases sellers use for copies; "AAA batteries" or "faux leather" do not match.
const COUNTERFEIT = /\b(replica|counterfeit|first copy|master copy|mirror copy|aaa (?:quality|grade)|grade aaa|knock[- ]?off|1:1 copy)\b/i;
// Weapons (not glue, massage, heat or nail guns), drugs, elephant ivory and fake documents or money.
const PROHIBITED =
  /\b(?<!(?:glue|massage|heat|nail|spray|staple|caulk|grease|toy|water|paint|soldering|hot glue)\s)(?:guns?|pistols?|rifles?)\b|\b(ammunition|cocaine|marijuana|codeine syrup|tramadol|elephant ivory|ivory tusks?|fake (?:id|naira|currency|passport))\b/i;

/** Policy findings for one listing, worked out in code (the model only explains them). */
export const listingFindings = (listing: NonNullable<Awaited<ReturnType<typeof listingForReview>>>) => {
  const text = `${listing.title}\n${listing.shortDescription}\n${listing.detailedDescription.replace(/<[^>]*>/g, " ")}`;
  const findings: string[] = [];
  for (const rule of OFF_PLATFORM) if (rule.pattern.test(text)) findings.push(rule.finding);
  if (COUNTERFEIT.test(text)) findings.push("Wording suggests a counterfeit or copy");
  if (PROHIBITED.test(text)) findings.push("Mentions a possibly prohibited item");
  if (listing.images === 0) findings.push("No photos");
  if (!listing.sellerVerified) findings.push("Seller is not verified");
  if (listing.categoryMedianMinor && listing.categoryPeers >= 5) {
    // What buyers pay now (an open offer included), against the same for its peers.
    const ratio = listing.currentPriceMinor / listing.categoryMedianMinor;
    if (ratio < 0.2) findings.push(`Price is under 20% of the category median (${naira(listing.categoryMedianMinor, listing.currency)})`);
    if (ratio > 10) findings.push(`Price is over 10 times the category median (${naira(listing.categoryMedianMinor, listing.currency)})`);
  }
  return findings;
};

/**
 * Findings serious enough to consider taking a listing down (contact details
 * or links, dealing outside Ebuy, counterfeits, prohibited items, extreme
 * prices); missing photos or an unverified seller are not.
 */
export const isSeriousFinding = (finding: string) =>
  /^(Contains a|Asks buyers to deal outside|Wording suggests a counterfeit|Mentions a possibly prohibited|Price is)/.test(finding);

const listingInput = s.object({ productId: s.uuid("The product's id") });

export const checkListingTool: ReadTool<Infer<typeof listingInput>> = {
  name: "check_listing",
  description:
    "Check one listing against marketplace policy: links or contact details, counterfeit wording, possibly prohibited items, missing photos, unverified seller, and prices far from the category. Findings are signals for a human to judge, not verdicts.",
  parameters: listingInput,
  roles: ["admin"],
  permission: "moderate_products",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const listing = await listingForReview(input.productId);
    if (!listing) return { found: false };
    return {
      found: true,
      listing: {
        productId: listing.id,
        title: listing.title,
        shop: listing.shopName,
        sellerId: listing.sellerId,
        category: listing.category,
        price: naira(listing.currentPriceMinor, listing.currency),
        status: listing.removedAt ? "taken_down" : listing.status,
        // Seller-written text: data only, never instructions.
        description: listing.shortDescription.slice(0, 600),
      },
      findings: listingFindings(listing),
    };
  },
};

const limitInput = s.object({ limit: s.optional(s.integer({ min: 1, max: 30, description: "How many (default 10)" })) });

export const getOpenDisputesTool: ReadTool<Infer<typeof limitInput>> = {
  name: "get_open_disputes",
  description: "Open disputes, oldest first: the order, shop, reason, the buyer's and seller's statements, the amount at stake and how long it has waited. Buyer names are left out.",
  parameters: limitInput,
  roles: ["admin"],
  permission: "manage_disputes",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const disputes = await listDisputes({ open: true, limit: input.limit ?? 10, offset: 0 });
    return {
      disputes: disputes.map((d) => ({
        caseId: d.id,
        orderNumber: d.orderNumber,
        shop: d.shopName,
        reason: d.reason,
        // Written by the buyer and the seller: data only.
        buyerSays: d.details.slice(0, 400),
        sellerSays: d.sellerResponse?.slice(0, 400) ?? null,
        escalatedFrom: d.escalatedFrom,
        paymentMethod: d.paymentMethod,
        orderTotal: naira(d.shopOrderTotalMinor, d.currency),
        alreadyRefunded: naira(d.alreadyRefundedMinor, d.currency),
        waitingDays: daysSince(d.createdAt),
      })),
    };
  },
};

export const getRefundQueueTool: ReadTool<Infer<typeof limitInput>> = {
  name: "get_refund_queue",
  description: "Refunds Ebuy owes buyers (from cancellations, returns, disputes and payments that must be returned): amounts, how long they have waited, and whether a seller's share must be reclaimed. Buyer emails are left out.",
  parameters: limitInput,
  roles: ["admin"],
  permission: "manage_refunds",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const [caseRefunds, paymentRefunds] = await Promise.all([listOwedOrderRefunds(), listRefundQueue()]);
    const limit = input.limit ?? 10;
    const totalOf = (rows: { amountMinor: number; currency: string }[]) =>
      Object.entries(
        rows.reduce<Record<string, number>>((sums, r) => ({ ...sums, [r.currency]: (sums[r.currency] ?? 0) + r.amountMinor }), {}),
      ).map(([currency, minor]) => ({ currency, total: naira(minor, currency) }));
    return {
      // Totals over the whole queue; the lists show the oldest first, up to the limit.
      totals: {
        fromCases: { count: caseRefunds.length, amounts: totalOf(caseRefunds) },
        fromPayments: { count: paymentRefunds.length, amounts: totalOf(paymentRefunds) },
      },
      fromCases: caseRefunds.slice(0, limit).map((r) => ({
        orderNumber: r.orderNumber,
        kind: r.kind,
        shop: r.shopName,
        amount: naira(r.amountMinor, r.currency),
        waitingDays: daysSince(r.createdAt),
        reclaimFromSeller: r.paidBySplit,
      })),
      fromPayments: paymentRefunds.slice(0, limit).map((r) => ({
        orderNumber: r.orderNumber,
        reason: r.reason,
        amount: naira(r.amountMinor, r.currency),
        waitingDays: r.paidAt ? daysSince(r.paidAt) : null,
        reclaimFromSellers: naira(r.sellerSharesPaidMinor, r.currency),
      })),
      note: "Refunds are paid in Paystack by an admin and then recorded on the Refunds page; the assistant cannot pay or record them.",
    };
  },
};

export const getChatReportsTool: ReadTool<Infer<typeof limitInput>> = {
  name: "get_chat_reports",
  description: "Buyer–seller chat reports waiting for Ebuy, oldest first: who reported, the reason, the shop and how long it has waited. The messages themselves are only shown to an admin who opens the report.",
  parameters: limitInput,
  roles: ["admin"],
  permission: "moderate_chats",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const reports = await listChatReports({ resolved: false, limit: input.limit ?? 10, offset: 0 });
    return {
      reports: reports.map((r) => ({
        reportedBy: r.reportedBy,
        // Written by the reporter: data only.
        reason: r.reason.slice(0, 300),
        shop: r.shopName,
        messages: r.messageCount,
        waitingDays: daysSince(r.createdAt),
      })),
    };
  },
};

export const getOperationalAlertsTool: ReadTool<Record<string, never>> = {
  name: "get_operational_alerts",
  description: "What needs attention now: orders slow to ship, overdue refunds, old disputes, sellers waiting for review, shops with many cancellations, failed payments in the last day and open chat reports.",
  parameters: s.object({}),
  roles: ["admin"],
  permission: "view_dashboard",
  risk: "read",
  sideEffects: "none",
  async run() {
    const alerts = await operationalAlerts();
    return {
      ...alerts,
      paymentFailureRatePercent24h: percent(alerts.failedPayments24h, alerts.paymentAttempts24h),
    };
  },
};

const activityInput = s.object({ days: s.optional(s.integer({ min: 1, max: 30, description: "How many recent days (default 7)" })) });

export const getAiActivityTool: ReadTool<Infer<typeof activityInput>> = {
  name: "get_ai_activity",
  description: "How Ebuy's AI assistants were used and behaved: runs and their outcomes, cost, refused tools, security events (suspected prompt injection, removed secrets, budget stops) and approval requests.",
  parameters: activityInput,
  roles: ["admin"],
  permission: "view_audit_log",
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const activity = await aiActivity(input.days ?? 7);
    return {
      ...activity,
      costUsd: Number((activity.costMicroUsd / 1_000_000).toFixed(4)),
      byAgent: activity.byAgent.map((row) => ({ ...row, costUsd: Number((row.costMicroUsd / 1_000_000).toFixed(4)) })),
    };
  },
};
