import { NextFunction, Request, Response } from "express";
import { AuthError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@packages/error-handler";
import {
  addCaseMessage,
  CaseKind,
  CaseViewer,
  countOpenShopCases,
  findCase,
  listBuyerCases,
  listDisputes,
  listOwedOrderRefunds,
  listShopCases,
  OpenCaseResult,
  openDispute,
  OrderCase,
  recordOrderRefund,
  requestCancellation,
  requestReturn,
  resolveDispute,
  respondToCase,
  withdrawCase,
} from "@packages/db/repositories/cases";
import { parsePage, parseReason } from "@packages/utils/admin-input";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits, toMinorUnits } from "@packages/utils/money";
import { orderConfig } from "../config";
import { parseCaseInput, parseSellerAction, parseText } from "../utils/case.validation";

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

const idParam = (req: Request, name: string, what: string) => {
  const value = req.params[name];
  if (!isUuid(value)) throw new NotFoundError(`${what} not found.`);
  return value;
};

const buyerId = (req: Request) => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const sellerShopId = (req: Request) => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Set up your shop first.");
  return req.seller.shop.id;
};

const actorOf = (req: Request) => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

/** Amounts in the currency's major units, as the rest of the API returns them. */
export const toApiCase = (c: OrderCase) => ({
  ...c,
  refundMinor: undefined,
  refundAmount: c.refundMinor === null ? null : fromMinorUnits(c.refundMinor, c.currency),
  items: c.items?.map(({ unitPriceMinor, ...item }) => ({ ...item, unitPrice: fromMinorUnits(unitPriceMinor, c.currency) })) ?? null,
  refund: c.refund
    ? { amount: fromMinorUnits(c.refund.amountMinor, c.currency), refundedAt: c.refund.refundedAt }
    : null,
});

const openOutcome = (result: OpenCaseResult) => {
  switch (result.status) {
    case "not_found":
      throw new NotFoundError("Order not found.");
    case "not_eligible":
      throw new ConflictError(result.why);
    case "case_open":
      throw new ConflictError("There is already an open request or dispute for this order.");
    case "invalid_items":
      throw new ValidationError("Choose items from this order, no more than you can still return.");
    case "opened":
      return { success: true, caseId: result.caseId };
  }
};

// ------------------------------------------------------------------- buyer

/** POST /shop-orders/:shopOrderId/cases { kind, reason, details, items? } */
export const buyerOpenCase = wrap(async (req, res) => {
  const userId = buyerId(req);
  const shopOrderId = idParam(req, "shopOrderId", "Order");
  const kind = req.body?.kind as CaseKind;
  if (!["cancellation", "return", "dispute"].includes(kind)) {
    throw new ValidationError("kind must be one of: cancellation, return, dispute.");
  }
  const input = parseCaseInput(kind, req.body);
  const policy = orderConfig.casePolicy;
  const result =
    kind === "cancellation"
      ? await requestCancellation(userId, shopOrderId, input)
      : kind === "return"
        ? await requestReturn(userId, shopOrderId, input, policy)
        : await openDispute(userId, shopOrderId, input, policy);
  res.status(201).json(openOutcome(result));
});

/** GET /orders/:orderId/cases */
export const buyerOrderCases = wrap(async (req, res) => {
  const cases = await listBuyerCases(buyerId(req), { orderId: idParam(req, "orderId", "Order"), limit: 100, offset: 0 });
  res.status(200).json({ success: true, cases: cases.map(toApiCase), policy: orderConfig.casePolicy });
});

/** POST /cases/:caseId/withdraw */
export const buyerWithdrawCase = wrap(async (req, res) => {
  const result = await withdrawCase(buyerId(req), idParam(req, "caseId", "Request"));
  if (result === "not_found") throw new NotFoundError("Request not found.");
  if (result === "not_allowed") throw new ConflictError("This request is already closed.");
  res.status(200).json({ success: true });
});

// ------------------------------------------------- shared: view and message

const viewerFor = (party: CaseViewer["party"]) => (req: Request): CaseViewer => {
  if (party === "buyer") return { party, userId: buyerId(req) };
  if (party === "seller") return { party, shopId: sellerShopId(req) };
  actorOf(req);
  return { party: "admin" };
};

/** GET …/cases/:caseId and POST …/cases/:caseId/messages for each party. */
export const caseThreadHandlers = (party: CaseViewer["party"]) => {
  const viewer = viewerFor(party);
  return {
    get: wrap(async (req, res) => {
      const found = await findCase(viewer(req), idParam(req, "caseId", "Request"));
      if (!found) throw new NotFoundError("Request not found.");
      res.status(200).json({ success: true, case: toApiCase(found.case), messages: found.messages });
    }),
    message: wrap(async (req, res) => {
      const body = parseText(req.body?.body, "Your message", 1, 2000);
      const result = await addCaseMessage(viewer(req), idParam(req, "caseId", "Request"), body);
      if (result === "not_found") throw new NotFoundError("Request not found.");
      if (result === "not_allowed") throw new ConflictError("This request is closed.");
      res.status(201).json({ success: true });
    }),
  };
};

// ------------------------------------------------------------------ seller

/** GET /seller/cases?status=open|closed&page= */
export const sellerCases = wrap(async (req, res) => {
  const shopId = sellerShopId(req);
  const page = parsePage(req.query.page);
  const rows = await listShopCases(shopId, {
    open: req.query.status !== "closed",
    limit: PAGE_SIZE + 1,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.status(200).json({ success: true, cases: rows.slice(0, PAGE_SIZE).map(toApiCase), page, hasMore: rows.length > PAGE_SIZE });
});

/** GET /seller/cases/count: requests waiting for the seller. */
export const sellerCaseCount = wrap(async (req, res) => {
  res.status(200).json({ success: true, count: await countOpenShopCases(sellerShopId(req)) });
});

/** POST /seller/cases/:caseId/respond { action, response? } */
export const sellerRespond = wrap(async (req, res) => {
  const answer = parseSellerAction(req.body);
  const result = await respondToCase(sellerShopId(req), idParam(req, "caseId", "Request"), answer);
  if (result === "not_found") throw new NotFoundError("Request not found.");
  if (result === "already_sent") throw new ConflictError("This order has already been sent, so it cannot be cancelled.");
  if (result === "not_allowed") throw new ConflictError("That answer does not fit this request now. Reload to see its current state.");
  res.status(200).json({ success: true });
});

// ------------------------------------------------------------------- admin

/** GET /admin/disputes?status=open|resolved&page= */
export const adminDisputes = wrap(async (req, res) => {
  actorOf(req);
  const page = parsePage(req.query.page);
  const rows = await listDisputes({ open: req.query.status !== "resolved", limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
  res.status(200).json({
    success: true,
    disputes: rows.slice(0, PAGE_SIZE).map(({ shopOrderTotalMinor, alreadyRefundedMinor, ...c }) => ({
      ...toApiCase(c),
      shopOrderTotal: fromMinorUnits(shopOrderTotalMinor, c.currency),
      alreadyRefunded: fromMinorUnits(alreadyRefundedMinor, c.currency),
    })),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});

/** POST /admin/disputes/:caseId/resolve { outcome, refund?, note } */
export const adminResolveDispute = wrap(async (req, res) => {
  const actor = actorOf(req);
  const caseId = idParam(req, "caseId", "Dispute");
  const note = parseReason(req.body?.note);
  if (!note) throw new ValidationError("Explain the decision to both sides (5 to 500 characters).");
  const outcome = req.body?.outcome;
  if (outcome !== "refund_buyer" && outcome !== "release_to_seller") {
    throw new ValidationError("outcome must be refund_buyer or release_to_seller.");
  }

  let result;
  if (outcome === "refund_buyer") {
    const found = await findCase({ party: "admin" }, caseId);
    if (!found) throw new NotFoundError("Dispute not found.");
    let refundMinor: number;
    try {
      refundMinor = toMinorUnits(String(req.body?.refund ?? ""), found.case.currency);
    } catch {
      throw new ValidationError("Enter the refund amount.");
    }
    result = await resolveDispute(actor, caseId, { outcome, refundMinor, note });
  } else {
    result = await resolveDispute(actor, caseId, { outcome, note });
  }
  if (result === "not_found") throw new NotFoundError("Dispute not found.");
  if (result === "already_resolved") throw new ConflictError("This dispute was already decided.");
  if (result === "too_much") throw new ValidationError("The refund must be more than zero and no more than what is left of the order.");
  res.status(200).json({ success: true });
});

/** GET /admin/order-refunds: refunds owed from cancellations, returns and disputes. */
export const adminOwedOrderRefunds = wrap(async (req, res) => {
  actorOf(req);
  const refunds = await listOwedOrderRefunds();
  res.status(200).json({
    success: true,
    refunds: refunds.map(({ amountMinor, ...refund }) => ({ ...refund, amount: fromMinorUnits(amountMinor, refund.currency) })),
  });
});

/** POST /admin/order-refunds/:id { note } */
export const adminRecordOrderRefund = wrap(async (req, res) => {
  const actor = actorOf(req);
  const note = parseReason(req.body?.note);
  if (!note) throw new ValidationError("Add the refund reference (5 to 500 characters).");
  const result = await recordOrderRefund(actor, idParam(req, "id", "Refund"), note);
  if (result === "not_found") throw new NotFoundError("Refund not found.");
  if (result === "already_refunded") throw new ConflictError("This refund was already recorded.");
  res.status(200).json({ success: true });
});
