import { NextFunction, Request, Response } from "express";
import { AuthError, ForbiddenError, NotFoundError } from "@packages/error-handler";
import {
  getProductReviewState,
  getShopReviewState,
  isProductVisible,
  listProductReviews,
  listSellerReviews,
  PublicReview,
  saveProductReview,
  saveShopReview,
  SaveReviewResult,
  SellerReview,
} from "@packages/db/repositories/reviews";
import { isUuid } from "@packages/utils/ids";
import { parsePagination } from "../utils/product.validation";
import { parseReviewInput } from "../utils/review.validation";

const toApiReview = (review: PublicReview) => ({
  id: review.id,
  rating: review.rating,
  review: review.review,
  reviewerName: review.reviewerName,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});

const idParam = (req: Request, name: "productId" | "shopId") => {
  const id = req.params[name];
  if (!isUuid(id)) throw new NotFoundError(name === "productId" ? "Product not found." : "Shop not found.");
  return id;
};

/** The reviewer is always the signed-in buyer, never an id from the request. */
const requireUserId = (req: Request) => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const sendSaveResult = (res: Response, result: SaveReviewResult, what: "product" | "shop") => {
  if (result.status !== "saved") {
    if (result.status === "not_found") {
      throw new NotFoundError(what === "product" ? "Product not found." : "Shop not found.");
    }
    throw new ForbiddenError(
      `You can review this ${what} once an order containing it has been delivered to you.`,
    );
  }
  return res.status(200).json({
    success: true,
    rating: result.rating,
    reviewCount: result.reviewCount,
  });
};

// public: a product's reviews, newest first
export const getProductReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const productId = idParam(req, "productId");
    const { limit, skip, page } = parsePagination(req.query);
    // Like the shop list: no reviews for products buyers cannot see.
    if (!(await isProductVisible(productId))) throw new NotFoundError("Product not found.");
    const reviews = await listProductReviews(productId, { limit, offset: skip });
    return res.status(200).json({ reviews: reviews.map(toApiReview), currentPage: page });
  } catch (error) {
    return next(error);
  }
};

// buyer: may I review this product, and my review if any
export const getMyProductReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const state = await getProductReviewState(requireUserId(req), idParam(req, "productId"));
    return res.status(200).json({ success: true, ...state });
  } catch (error) {
    return next(error);
  }
};

// buyer: create or edit my product review
export const putProductReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const productId = idParam(req, "productId");
    const input = parseReviewInput(req.body);
    return sendSaveResult(res, await saveProductReview(userId, productId, input), "product");
  } catch (error) {
    return next(error);
  }
};

// buyer: may I review this shop, and my review if any
export const getMyShopReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const state = await getShopReviewState(requireUserId(req), idParam(req, "shopId"));
    return res.status(200).json({ success: true, ...state });
  } catch (error) {
    return next(error);
  }
};

// buyer: create or edit my shop review
export const putShopReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const shopId = idParam(req, "shopId");
    const input = parseReviewInput(req.body);
    return sendSaveResult(res, await saveShopReview(userId, shopId, input), "shop");
  } catch (error) {
    return next(error);
  }
};

const toApiSellerReview = (review: SellerReview) => ({
  ...toApiReview(review),
  product: review.product,
});

// seller: reviews of my shop and my products
export const getSellerReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.seller) throw new AuthError();
    if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
    const { limit, skip, page } = parsePagination(req.query);
    const reviews = await listSellerReviews(req.seller.shop.id, { limit, offset: skip });
    return res.status(200).json({ reviews: reviews.map(toApiSellerReview), currentPage: page });
  } catch (error) {
    return next(error);
  }
};
