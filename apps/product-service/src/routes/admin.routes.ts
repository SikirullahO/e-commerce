import express, { Router } from "express";
import { isAdminAuthenticated } from "@packages/middleware/isAuthenticated";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import {
  getCategoriesForAdmin,
  getProductsForAdmin,
  postCategory,
  postMoveCategoryProducts,
  putCategory,
  removeCategory,
  postRestoreProduct,
  postTakeDownProduct,
} from "../controllers/admin.controller";

/** Admin product moderation and categories; every route checks the admin's permission. */
const router: Router = express.Router();

const canModerate = [isAdminAuthenticated, requirePermission("moderate_products")];
router.get("/admin/products", ...canModerate, getProductsForAdmin);
router.post("/admin/products/:id/take-down", ...canModerate, postTakeDownProduct);
router.post("/admin/products/:id/restore", ...canModerate, postRestoreProduct);

const canManageCategories = [isAdminAuthenticated, requirePermission("manage_categories")];
router.get("/admin/categories", ...canManageCategories, getCategoriesForAdmin);
router.post("/admin/categories", ...canManageCategories, postCategory);
// Before "/:id" routes, so "move" is not read as an id.
router.post("/admin/categories/move", ...canManageCategories, postMoveCategoryProducts);
router.put("/admin/categories/:id", ...canManageCategories, putCategory);
router.delete("/admin/categories/:id", ...canManageCategories, removeCategory);

export default router;
