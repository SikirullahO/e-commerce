import { NextFunction, Request, Response } from "express";
import { AuthError, ConflictError, NotFoundError, ValidationError } from "@packages/error-handler";
import {
  getSellerEarningsSummary,
  listOwedSellers,
  listOwedShopOrders,
  listPayouts,
  listSellerTransactions,
  PayoutRecord,
  recordSellerPayout,
} from "@packages/db/repositories/payouts";
import { parsePage } from "@packages/utils/admin-input";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits } from "@packages/utils/money";
import { orderConfig } from "../config";
import { parsePayoutInput } from "../utils/payout.validation";

const PAGE_SIZE = 25;

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const actorOf = (req: Request) => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

const sellerIdOf = (req: Request) => {
  if (!req.seller) throw new AuthError();
  return req.seller.id;
};

const toApiPayout = ({ amountMinor, ...payout }: PayoutRecord) => ({
  ...payout,
  amount: fromMinorUnits(amountMinor, payout.currency),
});

// ------------------------------------------------------------------- admin

/** GET /admin/payouts/owed: sellers Ebuy owes, due now or on hold. */
export const adminOwedPayouts = wrap(async (req, res) => {
  actorOf(req);
  const sellers = await listOwedSellers(orderConfig.payoutHoldDays);
  res.status(200).json({
    success: true,
    holdDays: orderConfig.payoutHoldDays,
    sellers: sellers.map(({ dueMinor, onHoldMinor, ...seller }) => ({
      ...seller,
      due: fromMinorUnits(dueMinor, seller.currency),
      onHold: fromMinorUnits(onHoldMinor, seller.currency),
    })),
  });
});

/** GET /admin/payouts/owed/:sellerId: that seller's unpaid delivered orders. */
export const adminOwedShopOrders = wrap(async (req, res) => {
  actorOf(req);
  if (!isUuid(req.params.sellerId)) throw new NotFoundError("Seller not found.");
  const currency = typeof req.query.currency === "string" && req.query.currency ? req.query.currency : undefined;
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new ValidationError("currency must be a three-letter code.");
  const orders = await listOwedShopOrders(req.params.sellerId, { holdDays: orderConfig.payoutHoldDays, currency });
  res.status(200).json({
    success: true,
    orders: orders.map(({ amountMinor, ...order }) => ({ ...order, amount: fromMinorUnits(amountMinor, order.currency) })),
  });
});

/** POST /admin/payouts { sellerId, shopOrderIds, reference, note }: record a bank transfer. */
export const adminRecordPayout = wrap(async (req, res) => {
  const actor = actorOf(req);
  const input = parsePayoutInput(req.body);
  const result = await recordSellerPayout(actor, { ...input, holdDays: orderConfig.payoutHoldDays });
  switch (result.status) {
    case "not_due": {
      const named = [
        ...result.orderNumbers,
        ...(result.unknownCount ? [`${result.unknownCount} unknown ${result.unknownCount === 1 ? "order" : "orders"}`] : []),
      ];
      throw new ConflictError(`These orders are not due for payout or were already paid: ${named.join(", ")}.`);
    }
    case "account_changed":
      throw new ConflictError(
        "The seller's bank account has changed since this page loaded. Reload, check where the money went, and record it again.",
      );
    case "mixed_currency":
      throw new ValidationError("Record one payout per currency.");
    case "no_bank_account":
      throw new ConflictError("This seller has no bank account saved, so there is nowhere to send a payout.");
    case "recorded":
      return res.status(201).json({
        success: true,
        payoutId: result.payoutId,
        amount: fromMinorUnits(result.amountMinor, result.currency),
        currency: result.currency,
      });
  }
});

/** GET /admin/payouts?page=: every recorded payout, newest first. */
export const adminListPayouts = wrap(async (req, res) => {
  actorOf(req);
  const page = parsePage(req.query.page);
  const rows = await listPayouts({ limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
  res.status(200).json({
    success: true,
    payouts: rows.slice(0, PAGE_SIZE).map(toApiPayout),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});

// ------------------------------------------------------------------ seller

/** GET /seller/earnings?page=: totals and how each order is paid to the signed-in seller. */
export const sellerEarnings = wrap(async (req, res) => {
  const sellerId = sellerIdOf(req);
  const page = parsePage(req.query.page);
  const [summary, rows] = await Promise.all([
    getSellerEarningsSummary(sellerId, orderConfig.payoutHoldDays),
    listSellerTransactions(sellerId, {
      holdDays: orderConfig.payoutHoldDays,
      limit: PAGE_SIZE + 1,
      offset: (page - 1) * PAGE_SIZE,
    }),
  ]);
  res.status(200).json({
    success: true,
    holdDays: orderConfig.payoutHoldDays,
    summary: summary.map((row) => ({
      currency: row.currency,
      paidOut: fromMinorUnits(row.paidOutMinor, row.currency),
      paidBySplit: fromMinorUnits(row.paidBySplitMinor, row.currency),
      due: fromMinorUnits(row.dueMinor, row.currency),
      onHold: fromMinorUnits(row.onHoldMinor, row.currency),
      awaitingDelivery: fromMinorUnits(row.awaitingDeliveryMinor, row.currency),
      cashCollected: fromMinorUnits(row.cashCollectedMinor, row.currency),
      cashCommission: fromMinorUnits(row.cashCommissionMinor, row.currency),
    })),
    transactions: rows.slice(0, PAGE_SIZE).map(({ totalMinor, commissionMinor, sellerPayoutMinor, refundedMinor, ...row }) => ({
      ...row,
      total: fromMinorUnits(totalMinor, row.currency),
      commission: fromMinorUnits(commissionMinor, row.currency),
      payout: fromMinorUnits(sellerPayoutMinor, row.currency),
      refunded: fromMinorUnits(refundedMinor, row.currency),
    })),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});

/** GET /seller/payouts: transfers Ebuy has sent the signed-in seller. */
export const sellerPayouts = wrap(async (req, res) => {
  const sellerId = sellerIdOf(req);
  const page = parsePage(req.query.page);
  const rows = await listPayouts({ sellerId, limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
  res.status(200).json({
    success: true,
    // Only what the seller needs: not which admin recorded it.
    payouts: rows.slice(0, PAGE_SIZE).map((payout) => ({
      id: payout.id,
      currency: payout.currency,
      amount: fromMinorUnits(payout.amountMinor, payout.currency),
      reference: payout.reference,
      note: payout.note,
      bankName: payout.bankName,
      accountNumberLast4: payout.accountNumberLast4,
      paidAt: payout.paidAt,
      orderNumbers: payout.orderNumbers,
    })),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});
