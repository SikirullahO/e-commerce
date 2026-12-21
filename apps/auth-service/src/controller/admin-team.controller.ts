import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  Actor,
  AdminChangeError,
  createAdminRole,
  deleteAdminRole,
  listAdminPermissions,
  listAdminRoles,
  listAdmins,
  listAuditEvents,
  setAdminActive,
  setAdminRole,
  updateAdminRole,
} from "@packages/db/repositories/admins";
import { isUuid } from "@packages/utils/ids";
import { parseRoleInput } from "../utils/admin-team.validation";

const AUDIT_PAGE_SIZE = 50;
/** Far beyond any real history; keeps the database offset in range. */
const MAX_PAGE = 100_000;

/** The acting admin always comes from the session. */
const actorOf = (req: Request): Actor => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

const idParam = (req: Request, what: string) => {
  const { id } = req.params;
  if (!isUuid(id)) throw new NotFoundError(`${what} not found.`);
  return id;
};

/** Turns a refused change into the matching HTTP error. */
const changeError = (error: unknown, what: string) => {
  if (!(error instanceof AdminChangeError)) return error;
  switch (error.code) {
    case "not_found":
      return new NotFoundError(`${what} not found.`);
    case "builtin_role":
      return new ForbiddenError("Built-in roles cannot be changed or deleted.");
    case "role_in_use":
      return new ConflictError("Move the admins with this role to another role first.");
    case "duplicate_name":
      return new ConflictError("A role with this name already exists.");
    case "self_change":
      return new ForbiddenError("You cannot change your own role or access. Ask another admin.");
    case "last_admin_manager":
      return new ConflictError(
        "This would leave no active admin who can manage admins, so it was not saved.",
      );
  }
};

const wrap =
  (what: string, handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(changeError(error, what));
    }
  };

// ----------------------------------------------------------------- roles

export const getPermissions = wrap("Permission", async (_req, res) => {
  res.status(200).json({ success: true, permissions: await listAdminPermissions() });
});

export const getRoles = wrap("Role", async (_req, res) => {
  res.status(200).json({ success: true, roles: await listAdminRoles() });
});

export const postRole = wrap("Role", async (req, res) => {
  const id = await createAdminRole(actorOf(req), parseRoleInput(req.body));
  res.status(201).json({ success: true, id });
});

export const putRole = wrap("Role", async (req, res) => {
  await updateAdminRole(actorOf(req), idParam(req, "Role"), parseRoleInput(req.body));
  res.status(200).json({ success: true });
});

export const removeRole = wrap("Role", async (req, res) => {
  await deleteAdminRole(actorOf(req), idParam(req, "Role"));
  res.status(200).json({ success: true });
});

// ----------------------------------------------------------------- admins

export const getAdmins = wrap("Admin", async (_req, res) => {
  const admins = await listAdmins();
  res.status(200).json({
    success: true,
    admins: admins.map((admin) => ({
      id: admin.id,
      name: admin.name,
      email: admin.email,
      roleId: admin.roleId,
      roleName: admin.roleName,
      isActive: admin.isActive,
      lastLoginAt: admin.lastLoginAt,
      createdAt: admin.createdAt,
    })),
  });
});

export const putAdminRole = wrap("Admin", async (req, res) => {
  const roleId = req.body?.roleId;
  if (!isUuid(roleId)) throw new ValidationError("Choose a role.");
  await setAdminRole(actorOf(req), idParam(req, "Admin"), roleId);
  res.status(200).json({ success: true });
});

export const putAdminStatus = wrap("Admin", async (req, res) => {
  const active = req.body?.active;
  if (typeof active !== "boolean") throw new ValidationError("Say whether the admin should be active.");
  await setAdminActive(actorOf(req), idParam(req, "Admin"), active);
  res.status(200).json({ success: true });
});

// -------------------------------------------------------------- audit log

export const getAuditLog = wrap("Audit event", async (req, res) => {
  const page = Math.min(Math.max(parseInt(String(req.query.page ?? ""), 10) || 1, 1), MAX_PAGE);
  const adminId = typeof req.query.adminId === "string" && isUuid(req.query.adminId) ? req.query.adminId : undefined;
  const action =
    typeof req.query.action === "string" && /^[a-z_.]{1,60}$/.test(req.query.action) ? req.query.action : undefined;
  const events = await listAuditEvents({
    limit: AUDIT_PAGE_SIZE + 1,
    offset: (page - 1) * AUDIT_PAGE_SIZE,
    adminId,
    actionPrefix: action,
  });
  res.status(200).json({
    success: true,
    events: events.slice(0, AUDIT_PAGE_SIZE),
    page,
    hasMore: events.length > AUDIT_PAGE_SIZE,
  });
});
