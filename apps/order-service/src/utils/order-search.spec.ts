import { orderNumberSearch } from "./order-search";

describe("orderNumberSearch", () => {
  it("expands a bare number to a full order number", () => {
    expect(orderNumberSearch("8")).toBe("EB-000008");
    expect(orderNumberSearch(" 123 ")).toBe("EB-000123");
  });

  it("keeps numbers longer than six digits whole", () => {
    expect(orderNumberSearch("1234567")).toBe("EB-1234567");
  });

  it("leaves anything else as typed", () => {
    expect(orderNumberSearch("eb-0001")).toBe("eb-0001");
    expect(orderNumberSearch("EB-")).toBe("EB-");
    expect(orderNumberSearch("")).toBe("");
  });
});
