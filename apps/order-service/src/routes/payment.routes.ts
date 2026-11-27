import express, { Router } from "express";
import { isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import { payOrder, paystackWebhook, verifyPayment } from "../controllers/payment.controller";

const router: Router = express.Router();

router.post("/orders/:orderId/pay", isUserAuthenticated, payOrder);
router.get("/payments/verify/:reference", isUserAuthenticated, verifyPayment);

/** Mounted before the JSON parser: the signature covers the raw bytes. */
export const webhookRouter: Router = express.Router();
webhookRouter.post(
  "/webhooks/paystack",
  express.raw({ type: "application/json", limit: "1mb" }),
  paystackWebhook,
);

export default router;
