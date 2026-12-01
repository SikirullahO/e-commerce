import { ValidationError } from "@packages/error-handler";
import type { AdminPermission, RoleInput } from "@packages/db/repositories/admins";

/** Every permission the services check (the database holds the same list). */
export const ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  "view_dashboard",
  "view_orders",
  "manage_refunds",
  "manage_sellers",
  "moderate_products",
  "manage_categories",
  "manage_payouts",
  "moderate_chats",
  "manage_disputes",
  "view_audit_log",
  "manage_admins",
];

/** Validates a role: a name, an optional description and known permissions. */
export const parseRoleInput = (body: unknown): RoleInput => {
  const input = (body ?? {}) as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 60) throw new ValidationError("Give the role a name of up to 60 characters.");

  const description =
    typeof input.description === "string" && input.description.trim() ? input.description.trim() : null;
  if (description && description.length > 300) {
    throw new ValidationError("The description can be at most 300 characters.");
  }

  if (!Array.isArray(input.permissions)) throw new ValidationError("Choose the role's permissions.");
  const permissions = [...new Set(input.permissions)];
  const unknown = permissions.filter((p) => !(ADMIN_PERMISSIONS as readonly unknown[]).includes(p));
  if (unknown.length > 0) throw new ValidationError("One or more permissions are not recognised.");
  return { name, description, permissions: permissions as AdminPermission[] };
};
