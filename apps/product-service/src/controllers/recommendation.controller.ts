import { NextFunction, Request, Response } from "express";
import { AuthError, ForbiddenError, NotFoundError, ValidationError } from "@packages/error-handler";
import { findLiveProductsByIds } from "@packages/db/repositories/products";
import {
  boughtTogether,
  clearActivity,
  getPersonalization,
  productInsights,
  recommendForCart,
  recommendForUser,
  Recommendation,
  setPersonalization,
  similarProducts,
  trendingProducts,
} from "@packages/db/repositories/recommendations";
import { isUuid } from "@packages/utils/ids";
import { toApiProduct } from "../utils/serializers";

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const limitOf = (req: Request) => Math.min(Math.max(parseInt(String(req.query.limit ?? ""), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);

const userIdOf = (req: Request) => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

/** The ranked products as the storefront shows them, each with why it is recommended. */
const respond = async (res: Response, recommendations: Recommendation[]) => {
  const products = await findLiveProductsByIds(recommendations.map((r) => r.productId));
  const why = new Map(recommendations.map((r) => [r.productId, r]));
  res.status(200).json({
    success: true,
    products: products.map((product) => ({
      ...toApiProduct(product),
      recommendation: { reason: why.get(product.id)!.reason, basedOn: why.get(product.id)!.basedOn },
    })),
  });
};

const productParam = (req: Request) => {
  if (!isUuid(req.params.productId)) throw new NotFoundError("Product not found.");
  return req.params.productId;
};

/** GET /recommendations/trending (anyone) */
export const getTrending = wrap(async (req, res) => respond(res, await trendingProducts(limitOf(req))));

/** GET /recommendations/for-you (signed-in buyer) */
export const getForYou = wrap(async (req, res) => respond(res, await recommendForUser(userIdOf(req), limitOf(req))));

/** GET /recommendations/for-cart (signed-in buyer): based on what is in the cart now. */
export const getForCart = wrap(async (req, res) => respond(res, await recommendForCart(userIdOf(req), limitOf(req))));

/** GET /products/:productId/similar (anyone) */
export const getSimilar = wrap(async (req, res) => respond(res, await similarProducts(productParam(req), limitOf(req))));

/** GET /products/:productId/bought-together (anyone) */
export const getBoughtTogether = wrap(async (req, res) => respond(res, await boughtTogether(productParam(req), limitOf(req))));

/** GET /personalization: what is used to personalise for the signed-in buyer. */
export const getMyPersonalization = wrap(async (req, res) => {
  res.status(200).json({ success: true, personalization: await getPersonalization(userIdOf(req)) });
});

/** PUT /personalization { enabled }: turning it off also deletes the activity kept. */
export const putMyPersonalization = wrap(async (req, res) => {
  const userId = userIdOf(req);
  if (typeof req.body?.enabled !== "boolean") throw new ValidationError("enabled must be true or false.");
  await setPersonalization(userId, req.body.enabled);
  res.status(200).json({ success: true, personalization: await getPersonalization(userId) });
});

/** DELETE /personalization/history: forget the buyer's browsing activity. */
export const deleteMyHistory = wrap(async (req, res) => {
  const userId = userIdOf(req);
  await clearActivity(userId);
  res.status(200).json({ success: true, personalization: await getPersonalization(userId) });
});

/** GET /seller/product-insights: suggestions for the signed-in seller's products. */
export const getProductInsights = wrap(async (req, res) => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Set up your shop first.");
  res.status(200).json({ success: true, insights: await productInsights(req.seller.shop.id) });
});
