import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import {
  AdminChangeError,
  createAdmin,
  createAdminRole,
  deleteAdminRole,
  findActiveAdminById,
  findAdminRoleByName,
  listAdminRoles,
  listAuditEvents,
  setAdminActive,
  setAdminRole,
  updateAdminRole,
} from "./admins";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const superRoleId = async () => (await findAdminRoleByName("Super admin"))!.id;

const admin = async (roleId?: string) => {
  n += 1;
  const id = await createAdmin({
    name: `Admin ${n}`,
    email: `Admin${n}@Example.com`,
    passwordHash: "h",
    roleId: roleId ?? (await superRoleId()),
  });
  return (await findActiveAdminById(id))!;
};

const errorCode = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "no error";
  } catch (error) {
    return error instanceof AdminChangeError ? error.code : String(error);
  }
};

describe("admin roles and permissions", () => {
  it("gives the built-in super admin every permission", async () => {
    const boss = await admin();
    expect(boss.email).toBe(`admin${n}@example.com`);
    expect(boss.roleName).toBe("Super admin");
    expect(boss.permissions).toEqual([
      "manage_admins",
      "manage_categories",
      "manage_payouts",
      "manage_refunds",
      "manage_sellers",
      "moderate_products",
      "view_audit_log",
      "view_dashboard",
      "view_orders",
    ]);
  });

  it("creates a role, assigns it, and records both in the audit log", async () => {
    const boss = await admin();
    const support = await admin();
    const roleId = await createAdminRole(boss, {
      name: "Support",
      description: "Orders and refunds",
      permissions: ["view_orders", "manage_refunds"],
    });
    await setAdminRole(boss, support.id, roleId);

    const reloaded = await findActiveAdminById(support.id);
    expect(reloaded).toMatchObject({ roleName: "Support", permissions: ["manage_refunds", "view_orders"] });

    const events = await listAuditEvents({ limit: 10, offset: 0 });
    expect(events.map((e) => e.action)).toEqual(["admin.role_assigned", "admin.role_created"]);
    expect(events[0]).toMatchObject({
      adminId: boss.id,
      adminEmail: boss.email,
      targetType: "admin",
      targetId: support.id,
      details: { from: "Super admin", to: "Support" },
    });
  });

  it("refuses unknown permissions and duplicate role names", async () => {
    const boss = await admin();
    await createAdminRole(boss, { name: "Support", description: null, permissions: ["view_orders"] });
    expect(
      await errorCode(createAdminRole(boss, { name: "Support", description: null, permissions: [] })),
    ).toBe("duplicate_name");
    await expect(
      createAdminRole(boss, { name: "Odd", description: null, permissions: ["do_anything" as never] }),
    ).rejects.toThrow();
    // Nothing from the failed attempts was kept.
    expect((await listAdminRoles()).map((r) => r.name)).toEqual(["Super admin", "Support"]);
  });

  it("protects built-in roles, roles in use, and the admin's own account", async () => {
    const boss = await admin();
    const other = await admin();
    const superId = await superRoleId();
    expect(await errorCode(updateAdminRole(boss, superId, { name: "X", description: null, permissions: [] }))).toBe(
      "builtin_role",
    );
    expect(await errorCode(deleteAdminRole(boss, superId))).toBe("builtin_role");

    const roleId = await createAdminRole(boss, { name: "Viewer", description: null, permissions: ["view_dashboard"] });
    await setAdminRole(boss, other.id, roleId);
    expect(await errorCode(deleteAdminRole(boss, roleId))).toBe("role_in_use");

    expect(await errorCode(setAdminRole(boss, boss.id, roleId))).toBe("self_change");
    expect(await errorCode(setAdminActive(boss, boss.id, false))).toBe("self_change");
  });

  it("never leaves the platform without an admin who can manage admins", async () => {
    const boss = await admin();
    const managersRole = await createAdminRole(boss, {
      name: "Managers",
      description: null,
      permissions: ["manage_admins", "view_dashboard"],
    });
    const manager = await admin(managersRole);

    // The manager deactivates the only super admin: allowed, they can still manage.
    await setAdminActive(manager, boss.id, false);
    expect(await findActiveAdminById(boss.id)).toBeNull();

    // Removing manage_admins from their own role would leave nobody: refused and rolled back.
    expect(
      await errorCode(
        updateAdminRole(manager, managersRole, { name: "Managers", description: null, permissions: ["view_dashboard"] }),
      ),
    ).toBe("last_admin_manager");
    expect((await findActiveAdminById(manager.id))?.permissions).toContain("manage_admins");
    // The refused change left no audit entry (newest first).
    expect((await listAuditEvents({ limit: 10, offset: 0 })).map((e) => e.action)).toEqual([
      "admin.deactivated",
      "admin.role_created",
    ]);
  });

  it("keeps the audit log append-only", async () => {
    const boss = await admin();
    const other = await admin();
    await setAdminActive(boss, other.id, false);
    await expect(query("UPDATE admin_audit_events SET action = 'admin.changed'")).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(query("DELETE FROM admin_audit_events")).rejects.toThrow(/cannot be changed/);
    expect(await listAuditEvents({ limit: 10, offset: 0, adminId: boss.id, actionPrefix: "admin." })).toHaveLength(1);
  });
});
