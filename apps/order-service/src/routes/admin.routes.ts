import express, { Router } from "express";
import { isAdminAuthenticated } from "@packages/middleware/isAuthenticated";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import {
  adminGetOrder,
  adminListOrders,
  adminMarkRefunded,
  adminRefundQueue,
  adminStats,
} from "../controllers/admin.controller";
import {
  adminListPayouts,
  adminOwedPayouts,
  adminOwedShopOrders,
  adminRecordPayout,
} from "../controllers/payout.controller";

const router: Router = express.Router();

router.use("/admin", isAdminAuthenticated);
// Each route also needs the matching permission in the admin's role.
router.get("/admin/stats", requirePermission("view_dashboard"), adminStats);
router.get("/admin/orders", requirePermission("view_orders"), adminListOrders);
router.get("/admin/orders/:orderId", requirePermission("view_orders"), adminGetOrder);
router.get("/admin/refunds", requirePermission("manage_refunds"), adminRefundQueue);
router.post("/admin/refunds/:paymentId", requirePermission("manage_refunds"), adminMarkRefunded);
router.get("/admin/payouts/owed", requirePermission("manage_payouts"), adminOwedPayouts);
router.get("/admin/payouts/owed/:sellerId", requirePermission("manage_payouts"), adminOwedShopOrders);
router.get("/admin/payouts", requirePermission("manage_payouts"), adminListPayouts);
router.post("/admin/payouts", requirePermission("manage_payouts"), adminRecordPayout);

export default router;
