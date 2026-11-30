import express, { Router } from "express";
import { isSellerAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  getSellerDashboardStats,
  getSellerOrder,
  listSellerOrders,
  updateSellerOrderStatus,
} from "../controllers/seller-order.controller";
import { sellerEarnings, sellerPayouts } from "../controllers/payout.controller";

const router: Router = express.Router();

router.use("/seller/orders", isSellerAuthenticated);
router.get("/seller/orders", listSellerOrders);
router.get("/seller/stats", isSellerAuthenticated, getSellerDashboardStats);
router.get("/seller/earnings", isSellerAuthenticated, sellerEarnings);
router.get("/seller/payouts", isSellerAuthenticated, sellerPayouts);
router.get("/seller/orders/:shopOrderId", getSellerOrder);
router.post("/seller/orders/:shopOrderId/status", updateSellerOrderStatus);

export default router;
