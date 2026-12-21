import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError, ValidationError } from "@packages/error-handler";
import {
  findPublicShop,
  followShop,
  getFollowState,
  listPublicShops,
  listShopCategories,
  listShopReviews,
  PublicShop,
  PublicShopReview,
  unfollowShop,
} from "@packages/db/repositories/shop-directory";
import { isUuid } from "@packages/utils/ids";
import { parsePagination } from "../utils/product.validation";
import { parseShopListQuery } from "../utils/shop.validation";

export const toApiShop = (shop: PublicShop) => ({
  id: shop.id,
  name: shop.name,
  bio: shop.bio,
  category: shop.category,
  address: shop.address,
  openingHours: shop.openingHours,
  website: shop.website,
  avatarUrl: shop.avatarUrl,
  coverBannerUrl: shop.coverBannerUrl,
  socialLinks: shop.socialLinks,
  rating: shop.rating,
  reviewCount: shop.reviewCount,
  followerCount: shop.followerCount,
  productCount: shop.productCount,
  createdAt: shop.createdAt,
});

const toApiReview = (review: PublicShopReview) => ({
  id: review.id,
  rating: review.rating,
  review: review.review,
  reviewerName: review.reviewerName,
  createdAt: review.createdAt,
});

const shopIdParam = (req: Request) => {
  const { shopId } = req.params;
  if (!isUuid(shopId)) throw new ValidationError("A valid shop id is required.");
  return shopId;
};

export const listShops = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { filters, page } = parseShopListQuery(req.query);
    const { items, total } = await listPublicShops(filters);
    return res.status(200).json({
      shops: items.map(toApiShop),
      total,
      currentPage: page,
      totalPages: Math.ceil(total / filters.limit),
    });
  } catch (error) {
    return next(error);
  }
};

export const getShopCategories = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    return res.status(200).json({ categories: await listShopCategories() });
  } catch (error) {
    return next(error);
  }
};

export const getShop = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shop = await findPublicShop(shopIdParam(req));
    if (!shop) throw new NotFoundError("Shop not found.");
    return res.status(200).json({ shop: toApiShop(shop) });
  } catch (error) {
    return next(error);
  }
};

export const getShopReviews = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = shopIdParam(req);
    const { limit, skip, page } = parsePagination(req.query);
    if (!(await findPublicShop(shopId))) throw new NotFoundError("Shop not found.");
    const reviews = await listShopReviews(shopId, { limit, offset: skip });
    return res.status(200).json({ reviews: reviews.map(toApiReview), currentPage: page });
  } catch (error) {
    return next(error);
  }
};

/** Follow state for the signed-in buyer; the user always comes from the session. */
const followAction =
  (action: typeof followShop | typeof getFollowState) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AuthError();
      const state = await action(shopIdParam(req), req.user.id);
      if (!state) throw new NotFoundError("Shop not found.");
      return res.status(200).json(state);
    } catch (error) {
      return next(error);
    }
  };

export const getShopFollow = followAction(getFollowState);
export const followShopHandler = followAction(followShop);
export const unfollowShopHandler = followAction(unfollowShop);
