import { Router } from "express";
import { isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  followShopHandler,
  getShop,
  getShopCategories,
  getShopFollow,
  getShopReviews,
  listShops,
  unfollowShopHandler,
} from "../controllers/shop.controller";

/** Public shop directory for the storefront; following needs a buyer session. */
const router = Router();

router.get("/shops", listShops);
router.get("/shop-categories", getShopCategories);
router.get("/shops/:shopId", getShop);
router.get("/shops/:shopId/reviews", getShopReviews);
router.get("/shops/:shopId/follow", isUserAuthenticated, getShopFollow);
router.put("/shops/:shopId/follow", isUserAuthenticated, followShopHandler);
router.delete("/shops/:shopId/follow", isUserAuthenticated, unfollowShopHandler);

export default router;
