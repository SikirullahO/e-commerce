import { ValidationError } from "@packages/error-handler";
import { parseShopListQuery } from "./shop.validation";

describe("parseShopListQuery", () => {
  it("defaults to the most popular shops", () => {
    expect(parseShopListQuery({})).toEqual({
      page: 1,
      filters: { categories: [], sort: "popular", limit: 20, offset: 0 },
    });
  });

  it("accepts categories, sort and paging", () => {
    expect(
      parseShopListQuery({ category: ["Fashion", "Electronics,Fashion"], sort: "rating", page: "2", limit: "8" }),
    ).toEqual({
      page: 2,
      filters: { categories: ["Fashion", "Electronics"], sort: "rating", limit: 8, offset: 8 },
    });
  });

  it.each([[{ sort: "cheapest" }], [{ category: "x".repeat(101) }]])("rejects %j", (query) => {
    expect(() => parseShopListQuery(query)).toThrow(ValidationError);
  });
});
