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

// platform admins (accounts are created with npm run admin:create)
router.post("/login-admin", loginAdmin);
router.post("/refresh-token-admin", refreshAdminToken);
router.post("/logout-admin", logoutAdmin);
router.get("/logged-in-admin", isAdminAuthenticated, getAdmin);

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

export default router;
