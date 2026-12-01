import express, { RequestHandler, Router } from "express";
import {
  isAdminAuthenticated,
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import { getStatus, postSmokeTest } from "../controllers/agent.controller";
import {
  deleteAllMemory,
  deleteMemoryNote,
  deleteSession,
  getAssistant,
  getMemory,
  postMessage,
} from "../controllers/assistant.controller";
import {
  approve,
  cancel,
  confirm,
  getOne,
  getPolicies,
  listForReview,
  listMine,
  putPolicy,
  reject,
} from "../controllers/approvals.controller";

const router: Router = express.Router();

router.get("/status", getStatus);
router.post("/admin/smoke-test", isAdminAuthenticated, requirePermission("manage_admins"), postSmokeTest);

// The customer's shopping assistant, its conversations and its memory.
router.get("/user/assistant", isUserAuthenticated, getAssistant);
router.post("/user/assistant/messages", isUserAuthenticated, postMessage);
router.delete("/user/assistant/sessions/:id", isUserAuthenticated, deleteSession);
router.get("/user/assistant/memory", isUserAuthenticated, getMemory);
router.delete("/user/assistant/memory", isUserAuthenticated, deleteAllMemory);
router.delete("/user/assistant/memory/:id", isUserAuthenticated, deleteMemoryNote);

// Requests an agent made for the signed-in person: each role with its own session.
const roles: [string, RequestHandler][] = [
  ["user", isUserAuthenticated],
  ["seller", isSellerAuthenticated],
  ["admin", isAdminAuthenticated],
];
for (const [role, auth] of roles) {
  router.get(`/${role}/approvals`, auth, listMine);
  router.get(`/${role}/approvals/:id`, auth, getOne);
  router.post(`/${role}/approvals/:id/confirm`, auth, confirm);
  router.post(`/${role}/approvals/:id/cancel`, auth, cancel);
}

// Admin review: each request also needs the permission its policy names (checked per request).
router.get("/admin/approval-requests", isAdminAuthenticated, listForReview);
router.get("/admin/approval-requests/:id", isAdminAuthenticated, getOne);
router.post("/admin/approval-requests/:id/approve", isAdminAuthenticated, approve);
router.post("/admin/approval-requests/:id/reject", isAdminAuthenticated, reject);

// Who must approve what. Only admins who manage admins may change it; agents never can.
router.get("/admin/approval-policies", isAdminAuthenticated, requirePermission("view_audit_log"), getPolicies);
router.put("/admin/approval-policies/:action", isAdminAuthenticated, requirePermission("manage_admins"), putPolicy);

export default router;
