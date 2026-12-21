import express, { Router } from "express";
import { isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  cancelOrder,
  checkout,
  getOrder,
  getOrderCounts,
  listOrders,
  previewCheckout,
} from "../controllers/order.controller";

const router: Router = express.Router();

router.post("/checkout/preview", isUserAuthenticated, previewCheckout);
router.post("/checkout", isUserAuthenticated, checkout);
router.get("/orders", isUserAuthenticated, listOrders);
// Registered before /orders/:orderId so "counts" is not read as an order id.
router.get("/orders/counts", isUserAuthenticated, getOrderCounts);
router.get("/orders/:orderId", isUserAuthenticated, getOrder);
router.post("/orders/:orderId/cancel", isUserAuthenticated, cancelOrder);

export default router;
