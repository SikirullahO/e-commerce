import express, { Router } from "express";
import { isSellerAuthenticated, isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  buyerOpenCase,
  buyerOrderCases,
  buyerWithdrawCase,
  caseThreadHandlers,
  sellerCaseCount,
  sellerCases,
  sellerRespond,
} from "../controllers/case.controller";

/** Cancellation requests, returns and disputes for buyers and sellers (admin routes are in admin.routes). */
const router: Router = express.Router();

const buyerThread = caseThreadHandlers("buyer");
router.post("/shop-orders/:shopOrderId/cases", isUserAuthenticated, buyerOpenCase);
router.get("/orders/:orderId/cases", isUserAuthenticated, buyerOrderCases);
router.get("/cases/:caseId", isUserAuthenticated, buyerThread.get);
router.post("/cases/:caseId/messages", isUserAuthenticated, buyerThread.message);
router.post("/cases/:caseId/withdraw", isUserAuthenticated, buyerWithdrawCase);

const sellerThread = caseThreadHandlers("seller");
router.get("/seller/cases", isSellerAuthenticated, sellerCases);
router.get("/seller/cases/count", isSellerAuthenticated, sellerCaseCount);
router.get("/seller/cases/:caseId", isSellerAuthenticated, sellerThread.get);
router.post("/seller/cases/:caseId/messages", isSellerAuthenticated, sellerThread.message);
router.post("/seller/cases/:caseId/respond", isSellerAuthenticated, sellerRespond);

export default router;
