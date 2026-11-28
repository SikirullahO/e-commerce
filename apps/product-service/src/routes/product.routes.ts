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
  getStripeAccount,
  restoreProduct,
  searchProducts,
  uploadProductImage,
} from "../controllers/product.controller";
import { trackUserEvent } from "../controllers/tracking.controller";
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
router.delete("/delete-product/:productId", isSellerAuthenticated, deleteProduct);
router.put("/restore-product/:productId", isSellerAuthenticated, restoreProduct);
router.get("/get-stripe-account", isSellerAuthenticated, getStripeAccount);
router.get("/get-all-products", getAllProducts);
router.get("/products", browseProducts);
router.get("/product-filters", getProductFilters);
router.get("/get-product/:slug", getProductDetails);
router.get("/search-products", searchProducts);
router.post("/track-event", isUserAuthenticated, trackUserEvent);
export default router;
