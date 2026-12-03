import express, { Router } from "express";
import {
  createShop,
  getAdmin,
  loginAdmin,
  logoutAdmin,
  refreshAdminToken,
  getSeller,
  getUser,
  loginSeller,
  loginUser,
  logoutSeller,
  logoutUser,
  refreshSellerToken,
  refreshUserToken,
  registerSeller,
  resetSellerPassword,
  resetUserPassword,
  sellerForgotPassword,
  userForgotPassword,
  userRegistration,
  verifySeller,
  verifySellerForgotPassword,
  verifyUser,
  verifyUserForgotPassword,
} from "../controller/auth.controller";
import {
  addAddress,
  editAddress,
  listAddresses,
  removeAddress,
} from "../controller/address.controller";
import { changeUserPassword } from "../controller/password.controller";
import { notificationHandlers } from "../controller/notification.controller";
import {
  getAdmins,
  getAuditLog,
  getPermissions,
  getRoles,
  postRole,
  putAdminRole,
  putAdminStatus,
  putRole,
  removeRole,
} from "../controller/admin-team.controller";
import { requirePermission } from "@packages/middleware/authorizeRoles";
import {
  getPayoutAccount,
  getPayoutBanks,
  savePayoutAccountDetails,
} from "../controller/payout.controller";
import {
  isAdminAuthenticated,
  isSellerAuthenticated,
  isUserAuthenticated,
} from "@packages/middleware/isAuthenticated";
import {
  getSeller as getSellerForAdmin,
  getSellers,
  postReinstateSeller,
  postRejectSeller,
  postRequestReview,
  postSuspendSeller,
  postVerifySeller,
} from "../controller/admin-sellers.controller";
import { chatHandlers, getChatReport, getChatReports, postResolveChatReport } from "../controller/chat.controller";
import { endOtherSessions, endOwnSession, listOwnSessions } from "../controller/sessions.controller";

const router: Router = express.Router();

// buyer accounts
router.post("/user-registration", userRegistration);
router.post("/verify-user", verifyUser);
router.post("/login-user", loginUser);
router.post("/refresh-token", refreshUserToken);
router.post("/logout-user", logoutUser);
router.get("/logged-in-user", isUserAuthenticated, getUser);
router.post("/change-password-user", isUserAuthenticated, changeUserPassword);
router.post("/forgot-password-user", userForgotPassword);
router.post("/verify-forgot-password-user", verifyUserForgotPassword);
router.post("/reset-password-user", resetUserPassword);
// signed-in devices
router.get("/sessions", isUserAuthenticated, listOwnSessions("user"));
router.post("/sessions/sign-out-others", isUserAuthenticated, endOtherSessions("user"));
router.delete("/sessions/:sessionId", isUserAuthenticated, endOwnSession("user"));

// buyer addresses
router.get("/addresses", isUserAuthenticated, listAddresses);
router.post("/addresses", isUserAuthenticated, addAddress);
router.put("/addresses/:addressId", isUserAuthenticated, editAddress);
router.delete("/addresses/:addressId", isUserAuthenticated, removeAddress);

// seller accounts
router.post("/seller-registration", registerSeller);
router.post("/verify-seller", verifySeller);
router.post("/login-seller", loginSeller);
router.post("/refresh-token-seller", refreshSellerToken);
router.post("/logout-seller", logoutSeller);
router.get("/logged-in-seller", isSellerAuthenticated, getSeller);
router.post("/seller/request-review", isSellerAuthenticated, postRequestReview);
router.post("/forgot-password-seller", sellerForgotPassword);
router.post("/verify-forgot-password-seller", verifySellerForgotPassword);
router.post("/reset-password-seller", resetSellerPassword);
router.get("/seller/sessions", isSellerAuthenticated, listOwnSessions("seller"));
router.post("/seller/sessions/sign-out-others", isSellerAuthenticated, endOtherSessions("seller"));
router.delete("/seller/sessions/:sessionId", isSellerAuthenticated, endOwnSession("seller"));

// platform admins (accounts are created with npm run admin:create)
router.post("/login-admin", loginAdmin);
router.post("/refresh-token-admin", refreshAdminToken);
router.post("/logout-admin", logoutAdmin);
router.get("/logged-in-admin", isAdminAuthenticated, getAdmin);
router.get("/admin/sessions", isAdminAuthenticated, listOwnSessions("admin"));
router.post("/admin/sessions/sign-out-others", isAdminAuthenticated, endOtherSessions("admin"));
router.delete("/admin/sessions/:sessionId", isAdminAuthenticated, endOwnSession("admin"));

// admin team, roles and audit log; every route checks the admin's permissions
const canManageAdmins = [isAdminAuthenticated, requirePermission("manage_admins")];
router.get("/admin/permissions", ...canManageAdmins, getPermissions);
router.get("/admin/roles", ...canManageAdmins, getRoles);
router.post("/admin/roles", ...canManageAdmins, postRole);
router.put("/admin/roles/:id", ...canManageAdmins, putRole);
router.delete("/admin/roles/:id", ...canManageAdmins, removeRole);
router.get("/admin/admins", ...canManageAdmins, getAdmins);
router.put("/admin/admins/:id/role", ...canManageAdmins, putAdminRole);
router.put("/admin/admins/:id/status", ...canManageAdmins, putAdminStatus);
router.get("/admin/audit-log", isAdminAuthenticated, requirePermission("view_audit_log"), getAuditLog);

// seller verification and suspension
const canManageSellers = [isAdminAuthenticated, requirePermission("manage_sellers")];
router.get("/admin/sellers", ...canManageSellers, getSellers);
router.get("/admin/sellers/:id", ...canManageSellers, getSellerForAdmin);
router.post("/admin/sellers/:id/verify", ...canManageSellers, postVerifySeller);
router.post("/admin/sellers/:id/reject", ...canManageSellers, postRejectSeller);
router.post("/admin/sellers/:id/suspend", ...canManageSellers, postSuspendSeller);
router.post("/admin/sellers/:id/reinstate", ...canManageSellers, postReinstateSeller);

// seller onboarding
router.post("/create-shop", isSellerAuthenticated, createShop);

// seller payouts through Paystack
router.get("/payout-banks", isSellerAuthenticated, getPayoutBanks);
router.get("/payout-account", isSellerAuthenticated, getPayoutAccount);
router.put("/payout-account", isSellerAuthenticated, savePayoutAccountDetails);

// notifications, for the signed-in buyer or seller only
const buyerNotifications = notificationHandlers("user");
router.get("/notifications", isUserAuthenticated, buyerNotifications.list);
router.get("/notifications/unread-count", isUserAuthenticated, buyerNotifications.unreadCount);
router.post("/notifications/read-all", isUserAuthenticated, buyerNotifications.markAllRead);
router.post("/notifications/:id/read", isUserAuthenticated, buyerNotifications.markRead);

const sellerNotifications = notificationHandlers("seller");
router.get("/seller/notifications", isSellerAuthenticated, sellerNotifications.list);
router.get("/seller/notifications/unread-count", isSellerAuthenticated, sellerNotifications.unreadCount);
router.post("/seller/notifications/read-all", isSellerAuthenticated, sellerNotifications.markAllRead);
router.post("/seller/notifications/:id/read", isSellerAuthenticated, sellerNotifications.markRead);

// buyer-seller chat, for the signed-in buyer or seller's own shop only
const buyerChat = chatHandlers("buyer");
router.get("/chat/conversations", isUserAuthenticated, buyerChat.list);
router.get("/chat/unread-count", isUserAuthenticated, buyerChat.unreadCount);
router.get("/chat/conversations/:id", isUserAuthenticated, buyerChat.get);
router.get("/chat/conversations/:id/messages", isUserAuthenticated, buyerChat.messages);
router.post("/chat/conversations/:id/messages", isUserAuthenticated, buyerChat.send);
router.post("/chat/conversations/:id/read", isUserAuthenticated, buyerChat.read);
router.post("/chat/conversations/:id/report", isUserAuthenticated, buyerChat.report);
router.get("/chat/shops/:shopId", isUserAuthenticated, buyerChat.findWith);
router.post("/chat/shops/:shopId/messages", isUserAuthenticated, buyerChat.start);

const sellerChat = chatHandlers("seller");
router.get("/seller/chat/conversations", isSellerAuthenticated, sellerChat.list);
router.get("/seller/chat/unread-count", isSellerAuthenticated, sellerChat.unreadCount);
router.get("/seller/chat/conversations/:id", isSellerAuthenticated, sellerChat.get);
router.get("/seller/chat/conversations/:id/messages", isSellerAuthenticated, sellerChat.messages);
router.post("/seller/chat/conversations/:id/messages", isSellerAuthenticated, sellerChat.send);
router.post("/seller/chat/conversations/:id/read", isSellerAuthenticated, sellerChat.read);
router.post("/seller/chat/conversations/:id/report", isSellerAuthenticated, sellerChat.report);
router.get("/seller/chat/orders/:orderId", isSellerAuthenticated, sellerChat.findWith);
router.post("/seller/chat/orders/:orderId/messages", isSellerAuthenticated, sellerChat.start);

// reported chats: admins read only conversations reported to them
const canModerateChats = [isAdminAuthenticated, requirePermission("moderate_chats")];
router.get("/admin/chat-reports", ...canModerateChats, getChatReports);
router.get("/admin/chat-reports/:id", ...canModerateChats, getChatReport);
router.post("/admin/chat-reports/:id/resolve", ...canModerateChats, postResolveChatReport);

export default router;
