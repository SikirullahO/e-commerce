import express, { Router } from "express";
import { isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import { cancelOrder, checkout, getOrder, listOrders } from "../controllers/order.controller";

const router: Router = express.Router();

router.post("/checkout", isUserAuthenticated, checkout);
router.get("/orders", isUserAuthenticated, listOrders);
router.get("/orders/:orderId", isUserAuthenticated, getOrder);
router.post("/orders/:orderId/cancel", isUserAuthenticated, cancelOrder);

export default router;
