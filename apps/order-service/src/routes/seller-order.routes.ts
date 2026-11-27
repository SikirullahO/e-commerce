import express, { Router } from "express";
import { isSellerAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  getSellerOrder,
  listSellerOrders,
  updateSellerOrderStatus,
} from "../controllers/seller-order.controller";

const router: Router = express.Router();

router.use("/seller/orders", isSellerAuthenticated);
router.get("/seller/orders", listSellerOrders);
router.get("/seller/orders/:shopOrderId", getSellerOrder);
router.post("/seller/orders/:shopOrderId/status", updateSellerOrderStatus);

export default router;
