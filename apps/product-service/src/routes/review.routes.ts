import { Router } from "express";
import {
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";
import {
  getMyProductReview,
  getMyShopReview,
  getProductReviews,
  getSellerReviews,
  putProductReview,
  putShopReview,
} from "../controllers/review.controller";

/** Product and shop reviews: public lists, buyers' own reviews, sellers' view. */
const router = Router();

router.get("/products/:productId/reviews", getProductReviews);
router.get("/products/:productId/my-review", isUserAuthenticated, getMyProductReview);
router.put("/products/:productId/my-review", isUserAuthenticated, putProductReview);
router.get("/shops/:shopId/my-review", isUserAuthenticated, getMyShopReview);
router.put("/shops/:shopId/my-review", isUserAuthenticated, putShopReview);
router.get("/seller/reviews", isSellerAuthenticated, getSellerReviews);

export default router;
