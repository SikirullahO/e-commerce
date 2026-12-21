import { AuthError, ForbiddenError } from "@packages/error-handler";
import type { Request } from "express";
import { requirePermission } from "./authorizeRoles";

const run = (req: Partial<Request>, ...permissions: Parameters<typeof requirePermission>) => {
  const next = jest.fn();
  requirePermission(...permissions)(req as Request, {} as never, next);
  return next.mock.calls[0][0];
};

const admin = (permissions: string[]) =>
  ({ role: "admin", admin: { id: "a", email: "a@example.com", permissions } }) as unknown as Partial<Request>;

describe("requirePermission", () => {
  it("lets an admin through when their role has every listed permission", () => {
    expect(run(admin(["view_orders", "manage_refunds"]), "view_orders", "manage_refunds")).toBeUndefined();
  });

  it("refuses an admin missing any listed permission", () => {
    expect(run(admin(["view_orders"]), "view_orders", "manage_refunds")).toBeInstanceOf(ForbiddenError);
  });

  it("refuses requests without an admin session, whatever they claim", () => {
    expect(run({ role: "user" } as Partial<Request>, "view_orders")).toBeInstanceOf(AuthError);
    // A permission list in the body is ignored: only the loaded admin counts.
    expect(
      run({ body: { permissions: ["view_orders"] } } as Partial<Request>, "view_orders"),
    ).toBeInstanceOf(AuthError);
  });
});
