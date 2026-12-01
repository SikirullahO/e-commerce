import express, { Router } from "express";
import { isAdminAuthenticated } from "@packages/middleware/isAuthenticated";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import { getStatus, postSmokeTest } from "../controllers/agent.controller";

const router: Router = express.Router();

router.get("/status", getStatus);
router.post("/admin/smoke-test", isAdminAuthenticated, requirePermission("manage_admins"), postSmokeTest);

export default router;
