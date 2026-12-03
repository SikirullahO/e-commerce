import { PoolClient } from "pg";
import { query, queryOne, Queryable, withTransaction } from "../index";
import { revokeOtherSessions } from "./auth-sessions";

/**
 * Platform administrators, their roles and permissions, and the audit log of
 * what they do. Permission checks happen in the services; this module only
 * stores and reads them. Every change to admins or roles is made in a
 * transaction that also writes its audit event and re-checks that at least
 * one active admin can still manage admins.
 */

export type AdminPermission =
  | "view_dashboard"
  | "view_orders"
  | "manage_refunds"
  | "manage_sellers"
  | "moderate_products"
  | "manage_categories"
  | "manage_payouts"
  | "moderate_chats"
  | "manage_disputes"
  | "view_audit_log"
  | "manage_admins";

export interface Admin {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  permissions: AdminPermission[];
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AdminListItem extends Admin {
  isActive: boolean;
}

export interface AdminRole {
  id: string;
  name: string;
  description: string | null;
  isBuiltin: boolean;
  permissions: AdminPermission[];
  adminCount: number;
}

export interface AuditEvent {
  /** A bigint in the database; read as a number by the shared type parser. */
  id: number;
  adminId: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
}

/** The admin taking an action, as recorded in the audit log. */
export type Actor = Pick<Admin, "id" | "email">;

const ADMIN_COLUMNS = `
  a.id, a.name, a.email, a.role_id AS "roleId", r.name AS "roleName",
  ARRAY(SELECT rp.permission_code FROM admin_role_permissions rp
        WHERE rp.role_id = a.role_id ORDER BY rp.permission_code) AS permissions,
  a.last_login_at AS "lastLoginAt", a.created_at AS "createdAt"`;

const ADMIN_FROM = `FROM admins a JOIN admin_roles r ON r.id = a.role_id`;

// ------------------------------------------------------------ sessions

/** Only active admins can sign in or use a session. */
export const findActiveAdminById = (id: string, db?: Queryable) =>
  queryOne<Admin>(`SELECT ${ADMIN_COLUMNS} ${ADMIN_FROM} WHERE a.id = $1 AND a.is_active`, [id], db);

export const findActiveAdminCredentialsByEmail = (email: string, db?: Queryable) =>
  queryOne<{ id: string; name: string; email: string; passwordHash: string }>(
    `SELECT id, name, email, password_hash AS "passwordHash"
     FROM admins WHERE email = $1 AND is_active`,
    [email],
    db,
  );

export const recordAdminLogin = async (id: string, db?: Queryable) => {
  await queryOne("UPDATE admins SET last_login_at = now() WHERE id = $1 RETURNING id", [id], db);
};

// --------------------------------------------------------------- reading

export const listAdminPermissions = (db?: Queryable) =>
  query<{ code: AdminPermission; description: string }>(
    "SELECT code, description FROM admin_permissions ORDER BY code",
    [],
    db,
  );

export const listAdmins = (db?: Queryable) =>
  query<AdminListItem>(
    `SELECT ${ADMIN_COLUMNS}, a.is_active AS "isActive" ${ADMIN_FROM}
     ORDER BY a.is_active DESC, a.name, a.id`,
    [],
    db,
  );

export const listAdminRoles = (db?: Queryable) =>
  query<AdminRole>(
    `SELECT r.id, r.name, r.description, r.is_builtin AS "isBuiltin",
            ARRAY(SELECT rp.permission_code FROM admin_role_permissions rp
                  WHERE rp.role_id = r.id ORDER BY rp.permission_code) AS permissions,
            (SELECT count(*)::int FROM admins a WHERE a.role_id = r.id) AS "adminCount"
     FROM admin_roles r
     ORDER BY r.is_builtin DESC, r.name`,
    [],
    db,
  );

export const listAuditEvents = (
  options: { limit: number; offset: number; adminId?: string; actionPrefix?: string },
  db?: Queryable,
) =>
  query<AuditEvent>(
    `SELECT id, admin_id AS "adminId", admin_email AS "adminEmail", action,
            target_type AS "targetType", target_id AS "targetId", details,
            created_at AS "createdAt"
     FROM admin_audit_events
     WHERE ($3::uuid IS NULL OR admin_id = $3) AND ($4::text IS NULL OR starts_with(action, $4))
     ORDER BY created_at DESC, id DESC
     LIMIT $1 OFFSET $2`,
    [options.limit, options.offset, options.adminId ?? null, options.actionPrefix ?? null],
    db,
  );

// ------------------------------------------------------------- audit log

/** Records an admin action; call it inside the transaction making the change. */
export const recordAuditEvent = async (
  db: Queryable,
  actor: Actor,
  event: { action: string; targetType: string; targetId?: string | null; details?: Record<string, unknown> },
) => {
  await query(
    `INSERT INTO admin_audit_events (admin_id, admin_email, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [actor.id, actor.email, event.action, event.targetType, event.targetId ?? null,
      JSON.stringify(event.details ?? {})],
    db,
  );
};

// --------------------------------------------------------------- changes

export class AdminChangeError extends Error {
  constructor(
    public readonly code:
      | "not_found"
      | "builtin_role"
      | "role_in_use"
      | "duplicate_name"
      | "last_admin_manager"
      | "self_change",
  ) {
    super(code);
  }
}

// One admin-management change at a time, so the lock-out check below cannot race.
const ADMIN_CHANGES_LOCK = 4_022_031;

/**
 * Runs an admin or role change: serialised with other such changes, and
 * rolled back if no active admin would be left able to manage admins.
 */
const adminChange = <T>(work: (client: PoolClient) => Promise<T>) =>
  withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [ADMIN_CHANGES_LOCK]);
    const result = await work(client);
    const managers = await queryOne<{ count: number }>(
      `SELECT count(*)::int AS count FROM admins a
       JOIN admin_role_permissions rp ON rp.role_id = a.role_id AND rp.permission_code = 'manage_admins'
       WHERE a.is_active`,
      [],
      client,
    );
    if ((managers?.count ?? 0) === 0) throw new AdminChangeError("last_admin_manager");
    return result;
  });

const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";

export interface RoleInput {
  name: string;
  description: string | null;
  permissions: AdminPermission[];
}

const setRolePermissions = async (client: PoolClient, roleId: string, permissions: AdminPermission[]) => {
  await client.query("DELETE FROM admin_role_permissions WHERE role_id = $1", [roleId]);
  await client.query(
    `INSERT INTO admin_role_permissions (role_id, permission_code)
     SELECT $1, unnest($2::text[])`,
    [roleId, permissions],
  );
};

export const createAdminRole = (actor: Actor, input: RoleInput) =>
  adminChange(async (client) => {
    let role: { id: string } | null;
    try {
      role = await queryOne<{ id: string }>(
        "INSERT INTO admin_roles (name, description) VALUES ($1, $2) RETURNING id",
        [input.name, input.description],
        client,
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new AdminChangeError("duplicate_name");
      throw error;
    }
    await setRolePermissions(client, role!.id, input.permissions);
    await recordAuditEvent(client, actor, {
      action: "admin.role_created",
      targetType: "admin_role",
      targetId: role!.id,
      details: { name: input.name, permissions: input.permissions },
    });
    return role!.id;
  });

export const updateAdminRole = (actor: Actor, roleId: string, input: RoleInput) =>
  adminChange(async (client) => {
    const current = await queryOne<{ name: string; isBuiltin: boolean; permissions: string[] }>(
      `SELECT name, is_builtin AS "isBuiltin",
              ARRAY(SELECT permission_code FROM admin_role_permissions WHERE role_id = $1
                    ORDER BY permission_code) AS permissions
       FROM admin_roles WHERE id = $1 FOR UPDATE`,
      [roleId],
      client,
    );
    if (!current) throw new AdminChangeError("not_found");
    if (current.isBuiltin) throw new AdminChangeError("builtin_role");
    // Editing the role you hold would change your own access.
    const own = await queryOne<{ roleId: string }>(
      `SELECT role_id AS "roleId" FROM admins WHERE id = $1`,
      [actor.id],
      client,
    );
    if (own?.roleId === roleId) throw new AdminChangeError("self_change");
    try {
      await client.query("UPDATE admin_roles SET name = $2, description = $3 WHERE id = $1", [
        roleId,
        input.name,
        input.description,
      ]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AdminChangeError("duplicate_name");
      throw error;
    }
    await setRolePermissions(client, roleId, input.permissions);
    await recordAuditEvent(client, actor, {
      action: "admin.role_updated",
      targetType: "admin_role",
      targetId: roleId,
      details: {
        before: { name: current.name, permissions: current.permissions },
        after: { name: input.name, permissions: [...input.permissions].sort() },
      },
    });
  });

export const deleteAdminRole = (actor: Actor, roleId: string) =>
  adminChange(async (client) => {
    const role = await queryOne<{ name: string; isBuiltin: boolean; inUse: boolean }>(
      `SELECT name, is_builtin AS "isBuiltin",
              EXISTS (SELECT 1 FROM admins WHERE role_id = $1) AS "inUse"
       FROM admin_roles WHERE id = $1 FOR UPDATE`,
      [roleId],
      client,
    );
    if (!role) throw new AdminChangeError("not_found");
    if (role.isBuiltin) throw new AdminChangeError("builtin_role");
    if (role.inUse) throw new AdminChangeError("role_in_use");
    await client.query("DELETE FROM admin_roles WHERE id = $1", [roleId]);
    await recordAuditEvent(client, actor, {
      action: "admin.role_deleted",
      targetType: "admin_role",
      targetId: roleId,
      details: { name: role.name },
    });
  });

/** Gives another admin a different role. Admins cannot change their own role. */
export const setAdminRole = (actor: Actor, adminId: string, roleId: string) =>
  adminChange(async (client) => {
    if (adminId === actor.id) throw new AdminChangeError("self_change");
    const before = await queryOne<{ email: string; roleName: string }>(
      `SELECT a.email, r.name AS "roleName" ${ADMIN_FROM} WHERE a.id = $1 FOR UPDATE OF a`,
      [adminId],
      client,
    );
    if (!before) throw new AdminChangeError("not_found");
    const role = await queryOne<{ name: string }>("SELECT name FROM admin_roles WHERE id = $1", [roleId], client);
    if (!role) throw new AdminChangeError("not_found");
    // Nothing changes, so nothing is recorded.
    if (before.roleName === role.name) return;
    await client.query("UPDATE admins SET role_id = $2 WHERE id = $1", [adminId, roleId]);
    await recordAuditEvent(client, actor, {
      action: "admin.role_assigned",
      targetType: "admin",
      targetId: adminId,
      details: { email: before.email, from: before.roleName, to: role.name },
    });
  });

/** Turns another admin's access off or back on. Admins cannot deactivate themselves. */
export const setAdminActive = (actor: Actor, adminId: string, active: boolean) =>
  adminChange(async (client) => {
    if (adminId === actor.id) throw new AdminChangeError("self_change");
    const target = await queryOne<{ email: string }>(
      "UPDATE admins SET is_active = $2 WHERE id = $1 AND is_active IS DISTINCT FROM $2 RETURNING email",
      [adminId, active],
      client,
    );
    if (!target) {
      // Either no such admin, or already in that state (nothing to record).
      const exists = await queryOne("SELECT 1 FROM admins WHERE id = $1", [adminId], client);
      if (!exists) throw new AdminChangeError("not_found");
      return;
    }
    // A deactivated admin is signed out everywhere, so reactivating the
    // account later does not bring back sessions (perhaps stolen ones).
    if (!active) await revokeOtherSessions("admin", adminId, null, "account_disabled", client);
    await recordAuditEvent(client, actor, {
      action: active ? "admin.reactivated" : "admin.deactivated",
      targetType: "admin",
      targetId: adminId,
      details: { email: target.email },
    });
  });

export const findAdminRoleByName = (name: string, db?: Queryable) =>
  queryOne<{ id: string; name: string }>("SELECT id, name FROM admin_roles WHERE name = $1", [name], db);

/** Creates an admin with a role (used by `npm run admin:create` and tests). */
export const createAdmin = async (
  input: { name: string; email: string; passwordHash: string; roleId: string },
  db?: Queryable,
) =>
  (await queryOne<{ id: string }>(
    `INSERT INTO admins (name, email, password_hash, role_id) VALUES ($1, lower($2), $3, $4)
     RETURNING id`,
    [input.name, input.email, input.passwordHash, input.roleId],
    db,
  ))!.id;
