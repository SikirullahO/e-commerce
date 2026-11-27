import express, { Router } from "express";
import {
  createDiscountCodes,
  createProduct,
  deleteDiscountCode,
  deleteProduct,
  getAllProducts,
  getCategories,
  getDiscountCodes,
  getProductDetails,
  getShopProducts,
  getStripeAccount,
  restoreProduct,
  uploadProductImage,
} from "../controllers/product.controller";
import isAuthenticated from "@packages/middleware/isAuthenticated";

const router: Router = express.Router();

router.get("/get-categories", getCategories);
router.post("/create-discount-code", isAuthenticated, createDiscountCodes);
router.get("/get-discount-codes", isAuthenticated, getDiscountCodes);
router.delete("/delete-discount-code/:id", isAuthenticated, deleteDiscountCode);
router.post("/upload-product-image", isAuthenticated, uploadProductImage);
router.delete("/delete-product-image", isAuthenticated, deleteDiscountCode);
router.post("/create-product", isAuthenticated, createProduct);
router.get("/get-shop-products", isAuthenticated, getShopProducts);
router.delete("/delete-product/:productId", isAuthenticated, deleteProduct);
router.put("/update-product/:productId", isAuthenticated, restoreProduct);
router.get("/get-stripe-account", isAuthenticated, getStripeAccount);
router.get("/get-all-products", getAllProducts);
router.get("/get-product/:slug", getProductDetails);
export default router;
