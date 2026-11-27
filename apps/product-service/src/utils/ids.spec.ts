import { isUuid } from "@packages/utils/ids";

describe("isUuid", () => {
  it("accepts PostgreSQL UUIDs in either case", () => {
    expect(isUuid("3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b")).toBe(true);
    expect(isUuid("3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B")).toBe(true);
  });

  it.each([
    "64b7f0c2a1b2c3d4e5f60718", // MongoDB ObjectId
    "3f2b8c1e9a4d4e6f8b7a1c2d3e4f5a6b",
    "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6",
    "not-a-uuid",
    "",
    undefined,
    42,
  ])("rejects %p", (value) => {
    expect(isUuid(value)).toBe(false);
  });
});
