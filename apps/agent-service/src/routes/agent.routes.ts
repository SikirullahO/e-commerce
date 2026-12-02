import express, { RequestHandler, Router } from "express";
import {
  isAdminAuthenticated,
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import { getStatus, postSmokeTest } from "../controllers/agent.controller";
import { adminAssistant, customerAssistant, sellerAssistant } from "../controllers/assistant.controller";
import { getMonitoring, getRunTrace, getRuns } from "../controllers/monitoring.controller";
import {
  getAdminWorkflows,
  getSellerReports,
  postAdminWorkflow,
  postSellerReport,
  putSellerReportSettings,
} from "../controllers/workflows.controller";
import {
  approve,
  cancel,
  confirm,
  getForAdmin,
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

// The customer's shopping assistant and the seller's business assistant,
// their conversations and their memory, each with its own session.
const assistants: [string, RequestHandler, typeof customerAssistant][] = [
  ["user", isUserAuthenticated, customerAssistant],
  ["seller", isSellerAuthenticated, sellerAssistant],
];
for (const [role, auth, assistant] of assistants) {
  router.get(`/${role}/assistant`, auth, assistant.getAssistant);
  router.post(`/${role}/assistant/messages`, auth, assistant.postMessage);
  router.delete(`/${role}/assistant/sessions/:id`, auth, assistant.deleteSession);
  router.get(`/${role}/assistant/memory`, auth, assistant.getMemory);
  router.delete(`/${role}/assistant/memory`, auth, assistant.deleteAllMemory);
  router.delete(`/${role}/assistant/memory/:id`, auth, assistant.deleteMemoryNote);
}

// The administrator's operations assistant: no memory routes (it keeps none).
router.get("/admin/assistant", isAdminAuthenticated, adminAssistant.getAssistant);
router.post("/admin/assistant/messages", isAdminAuthenticated, adminAssistant.postMessage);
router.delete("/admin/assistant/sessions/:id", isAdminAuthenticated, adminAssistant.deleteSession);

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
router.get("/admin/approval-requests/:id", isAdminAuthenticated, getForAdmin);
router.post("/admin/approval-requests/:id/approve", isAdminAuthenticated, approve);
router.post("/admin/approval-requests/:id/reject", isAdminAuthenticated, reject);

// Workflows: sellers' reports, admins' briefings and moderation sweeps (their own runs only).
router.get("/seller/ai-reports", isSellerAuthenticated, getSellerReports);
router.post("/seller/ai-reports", isSellerAuthenticated, postSellerReport);
router.put("/seller/ai-reports/settings", isSellerAuthenticated, putSellerReportSettings);
router.get("/admin/ai-workflows", isAdminAuthenticated, getAdminWorkflows);
router.post("/admin/ai-workflows", isAdminAuthenticated, postAdminWorkflow);

// AI monitoring: figures, alerts, runs and traces (opening a trace is audited).
const canAudit = [isAdminAuthenticated, requirePermission("view_audit_log")];
router.get("/admin/ai-monitoring", ...canAudit, getMonitoring);
router.get("/admin/ai-runs", ...canAudit, getRuns);
router.get("/admin/ai-runs/:id", ...canAudit, getRunTrace);

// Who must approve what. Only admins who manage admins may change it; agents never can.
router.get("/admin/approval-policies", isAdminAuthenticated, requirePermission("view_audit_log"), getPolicies);
router.put("/admin/approval-policies/:action", isAdminAuthenticated, requirePermission("manage_admins"), putPolicy);

export default router;
