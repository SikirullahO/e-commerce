import express, { Router } from "express";
import { isAdminAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  adminListOrders,
  adminMarkRefunded,
  adminRefundQueue,
  adminStats,
} from "../controllers/admin.controller";

const router: Router = express.Router();

router.use("/admin", isAdminAuthenticated);
router.get("/admin/stats", adminStats);
router.get("/admin/orders", adminListOrders);
router.get("/admin/refunds", adminRefundQueue);
router.post("/admin/refunds/:paymentId", adminMarkRefunded);

export default router;
