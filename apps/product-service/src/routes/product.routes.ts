import express, { Router } from "express";
import {
  browseProducts,
  createDiscountCodes,
  createProduct,
  deleteDiscountCode,
  deleteProduct,
  deleteProductImage,
  getAllProducts,
  getCategories,
  getDiscountCodes,
  getProductDetails,
  getProductFilters,
  getShopProducts,
  getOwnProduct,
  updateProduct,
  restoreProduct,
  searchProducts,
  uploadProductImage,
} from "../controllers/product.controller";
import { trackUserEvent } from "../controllers/tracking.controller";
import {
  deleteMyHistory,
  getBoughtTogether,
  getForCart,
  getForYou,
  getMyPersonalization,
  getProductInsights,
  getSimilar,
  getTrending,
  putMyPersonalization,
} from "../controllers/recommendation.controller";
import {
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";

const router: Router = express.Router();

router.get("/get-categories", getCategories);
router.post("/create-discount-code", isSellerAuthenticated, createDiscountCodes);
router.get("/get-discount-codes", isSellerAuthenticated, getDiscountCodes);
router.delete("/delete-discount-code/:id", isSellerAuthenticated, deleteDiscountCode);
router.post("/upload-product-image", isSellerAuthenticated, uploadProductImage);
router.delete("/delete-product-image", isSellerAuthenticated, deleteProductImage);
router.post("/create-product", isSellerAuthenticated, createProduct);
router.get("/get-shop-products", isSellerAuthenticated, getShopProducts);
router.get("/seller/products/:productId", isSellerAuthenticated, getOwnProduct);
router.put("/seller/products/:productId", isSellerAuthenticated, updateProduct);
router.delete("/delete-product/:productId", isSellerAuthenticated, deleteProduct);
router.put("/restore-product/:productId", isSellerAuthenticated, restoreProduct);
router.get("/get-all-products", getAllProducts);
router.get("/products", browseProducts);
router.get("/product-filters", getProductFilters);
router.get("/get-product/:slug", getProductDetails);
router.get("/search-products", searchProducts);
router.post("/track-event", isUserAuthenticated, trackUserEvent);

// recommendations: from real browsing and purchase data, each with a reason
router.get("/recommendations/trending", getTrending);
router.get("/recommendations/for-you", isUserAuthenticated, getForYou);
router.get("/recommendations/for-cart", isUserAuthenticated, getForCart);
router.get("/products/:productId/similar", getSimilar);
router.get("/products/:productId/bought-together", getBoughtTogether);
router.get("/personalization", isUserAuthenticated, getMyPersonalization);
router.put("/personalization", isUserAuthenticated, putMyPersonalization);
router.delete("/personalization/history", isUserAuthenticated, deleteMyHistory);
router.get("/seller/product-insights", isSellerAuthenticated, getProductInsights);
export default router;
