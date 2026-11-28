import { Router } from "express";
import {
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";
import {
  followShopHandler,
  getShop,
  getShopCategories,
  getShopFollow,
  getShopReviews,
  listShops,
  unfollowShopHandler,
} from "../controllers/shop.controller";
import {
  closeOwnShop,
  getOwnShop,
  restoreOwnShop,
  updateOwnShop,
  updateOwnShopSettings,
  uploadOwnShopImage,
} from "../controllers/seller-shop.controller";
import { createEvent, endEvent, listEvents } from "../controllers/seller-event.controller";

/**
 * Public shop directory for the storefront (following needs a buyer
 * session), and the seller's own shop profile.
 */
const router = Router();

router.get("/shops", listShops);
router.get("/shop-categories", getShopCategories);
router.get("/shops/:shopId", getShop);
router.get("/shops/:shopId/reviews", getShopReviews);
router.get("/shops/:shopId/follow", isUserAuthenticated, getShopFollow);
router.put("/shops/:shopId/follow", isUserAuthenticated, followShopHandler);
router.delete("/shops/:shopId/follow", isUserAuthenticated, unfollowShopHandler);

// The signed-in seller's own shop.
router.get("/seller/shop", isSellerAuthenticated, getOwnShop);
router.put("/seller/shop", isSellerAuthenticated, updateOwnShop);
router.post("/seller/shop/images/:kind", isSellerAuthenticated, uploadOwnShopImage);
router.put("/seller/shop/settings", isSellerAuthenticated, updateOwnShopSettings);
router.post("/seller/shop/close", isSellerAuthenticated, closeOwnShop);
router.post("/seller/shop/restore", isSellerAuthenticated, restoreOwnShop);

// Events: limited-time offers on the seller's own products.
router.get("/seller/events", isSellerAuthenticated, listEvents);
router.post("/seller/events", isSellerAuthenticated, createEvent);
router.post("/seller/events/:productId/end", isSellerAuthenticated, endEvent);

export default router;
