import { ValidationError } from "@packages/error-handler";
import { parseCartLine, parseGuestCart, parseQuantity } from "./cart.validation";

const PRODUCT_ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

describe("parseQuantity", () => {
  it.each([1, "3", 99])("accepts %p", (value) => {
    expect(parseQuantity(value)).toBe(Number(value));
  });

  it.each([0, -1, 1.5, 100, "abc", null])("rejects %p", (value) => {
    expect(() => parseQuantity(value)).toThrow(ValidationError);
  });
});

describe("parseCartLine", () => {
  it("defaults the quantity to one and normalises options", () => {
    expect(
      parseCartLine({ productId: PRODUCT_ID, selectedOptions: { size: " M ", color: "" } }),
    ).toEqual({ productId: PRODUCT_ID, quantity: 1, selectedSize: "M", selectedColor: null });
  });

  it("rejects a malformed product id or option", () => {
    expect(() => parseCartLine({ productId: "nope" })).toThrow(ValidationError);
    expect(() =>
      parseCartLine({ productId: PRODUCT_ID, selectedOptions: { size: "x".repeat(51) } }),
    ).toThrow(ValidationError);
  });
});

describe("parseGuestCart", () => {
  it("validates every line", () => {
    expect(parseGuestCart({ items: [{ productId: PRODUCT_ID, quantity: 2 }] })).toHaveLength(1);
    expect(() => parseGuestCart({ items: [{ productId: PRODUCT_ID, quantity: 0 }] })).toThrow(
      ValidationError,
    );
    expect(() => parseGuestCart({ items: "nope" })).toThrow(ValidationError);
  });
});
