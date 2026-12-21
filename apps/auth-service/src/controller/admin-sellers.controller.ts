import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  findSellerForAdmin,
  listSellersForAdmin,
  requestSellerReview,
  reviewSeller,
  SellerListFilter,
  setSellerSuspension,
} from "@packages/db/repositories/admin-sellers";
import { Actor } from "@packages/db/repositories/admins";
import { parsePage, parseReason } from "@packages/utils/admin-input";
import { isUuid } from "@packages/utils/ids";
import { activeProviderId } from "@packages/payments";

const PAGE_SIZE = 25;
const FILTERS: SellerListFilter[] = ["pending", "verified", "rejected", "suspended"];
const REASON_HINT = "Give a reason the seller will read (5 to 500 characters).";

/** The acting admin always comes from the session. */
const actorOf = (req: Request): Actor => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

const sellerId = (req: Request) => {
  if (!isUuid(req.params.id)) throw new NotFoundError("Seller not found.");
  return req.params.id;
};

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** GET /admin/sellers?status=&q=&page= */
export const getSellers = wrap(async (req, res) => {
  actorOf(req);
  const status = typeof req.query.status === "string" && req.query.status ? req.query.status : undefined;
  if (status && !FILTERS.includes(status as SellerListFilter)) {
    throw new ValidationError(`status must be one of: ${FILTERS.join(", ")}`);
  }
  const search = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (search.length > 100) throw new ValidationError("Search with up to 100 characters.");
  const page = parsePage(req.query.page);

  const rows = await listSellersForAdmin({
    provider: activeProviderId(),
    status: status as SellerListFilter | undefined,
    search: search || undefined,
    limit: PAGE_SIZE + 1,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.status(200).json({
    success: true,
    sellers: rows.slice(0, PAGE_SIZE),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});

/** GET /admin/sellers/:id */
export const getSeller = wrap(async (req, res) => {
  actorOf(req);
  const detail = await findSellerForAdmin(sellerId(req), activeProviderId());
  if (!detail) throw new NotFoundError("Seller not found.");
  res.status(200).json({ success: true, ...detail });
});

/** POST /admin/sellers/:id/verify */
export const postVerifySeller = wrap(async (req, res) => {
  const result = await reviewSeller(sellerId(req), actorOf(req), { verify: true });
  if (result === "not_found") throw new NotFoundError("Seller not found.");
  if (result === "no_shop") throw new ConflictError("This seller has not set up a shop yet.");
  if (result === "already_verified") throw new ConflictError("This seller is already verified.");
  res.status(200).json({ success: true });
});

/** POST /admin/sellers/:id/reject { reason } */
export const postRejectSeller = wrap(async (req, res) => {
  const reason = parseReason(req.body?.reason);
  if (!reason) throw new ValidationError(REASON_HINT);
  const result = await reviewSeller(sellerId(req), actorOf(req), { reject: reason });
  if (result === "not_found") throw new NotFoundError("Seller not found.");
  if (result === "not_pending") {
    throw new ConflictError("Only a seller waiting for review can be rejected. Suspend a verified seller instead.");
  }
  res.status(200).json({ success: true });
});

/** POST /admin/sellers/:id/suspend { reason } */
export const postSuspendSeller = wrap(async (req, res) => {
  const reason = parseReason(req.body?.reason);
  if (!reason) throw new ValidationError(REASON_HINT);
  const result = await setSellerSuspension(sellerId(req), actorOf(req), { suspend: reason });
  if (result === "not_found") throw new NotFoundError("Seller not found.");
  if (result === "unchanged") throw new ConflictError("This seller is already suspended.");
  res.status(200).json({ success: true });
});

/** POST /admin/sellers/:id/reinstate */
export const postReinstateSeller = wrap(async (req, res) => {
  const result = await setSellerSuspension(sellerId(req), actorOf(req), { reinstate: true });
  if (result === "not_found") throw new NotFoundError("Seller not found.");
  if (result === "unchanged") throw new ConflictError("This seller is not suspended.");
  res.status(200).json({ success: true });
});

/** POST /seller/request-review: a rejected seller asks to be reviewed again. */
export const postRequestReview = wrap(async (req, res) => {
  if (!req.seller) throw new AuthError();
  if (!(await requestSellerReview(req.seller.id))) {
    throw new ConflictError("Your shop is not waiting for changes.");
  }
  res.status(200).json({ success: true });
});
