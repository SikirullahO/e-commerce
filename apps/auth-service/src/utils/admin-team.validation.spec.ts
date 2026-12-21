import { ValidationError } from "@packages/error-handler";
import { parseRoleInput } from "./admin-team.validation";

describe("parseRoleInput", () => {
  it("trims, drops repeated permissions and allows an empty description", () => {
    expect(
      parseRoleInput({ name: "  Support ", description: " ", permissions: ["view_orders", "view_orders"] }),
    ).toEqual({ name: "Support", description: null, permissions: ["view_orders"] });
  });

  it.each([
    [{ permissions: [] }, "Give the role a name of up to 60 characters."],
    [{ name: "x".repeat(61), permissions: [] }, "Give the role a name of up to 60 characters."],
    [{ name: "A", description: "x".repeat(301), permissions: [] }, "The description can be at most 300 characters."],
    [{ name: "A" }, "Choose the role's permissions."],
    [{ name: "A", permissions: ["drop_tables"] }, "One or more permissions are not recognised."],
  ])("rejects case %#", (body, message) => {
    expect(() => parseRoleInput(body)).toThrow(new ValidationError(message));
  });
});
