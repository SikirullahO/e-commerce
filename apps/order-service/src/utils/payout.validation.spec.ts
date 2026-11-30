import { parsePayoutInput } from "./payout.validation";

const SELLER = "11111111-1111-4111-8111-111111111111";
const ORDER_A = "22222222-2222-4222-8222-222222222222";
const ORDER_B = "33333333-3333-4333-8333-333333333333";

describe("parsePayoutInput", () => {
  it("accepts a seller, their orders, a reference and an optional note", () => {
    expect(
      parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A, ORDER_B, ORDER_A], reference: " TRF-001 ", note: "  " }),
    ).toEqual({ sellerId: SELLER, shopOrderIds: [ORDER_A, ORDER_B], reference: "TRF-001", note: null });
    expect(parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A], reference: "R", note: "Line 1\nLine 2" }).note).toBe(
      "Line 1\nLine 2",
    );
  });

  it("ignores any amount the client sends", () => {
    expect(parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A], reference: "R", amount: 1e9 })).not.toHaveProperty(
      "amount",
    );
  });

  it("refuses missing or malformed fields", () => {
    expect(() => parsePayoutInput({ shopOrderIds: [ORDER_A], reference: "R" })).toThrow("Choose the seller");
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: [], reference: "R" })).toThrow("orders to pay");
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: ["x"], reference: "R" })).toThrow("orders to pay");
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: Array(201).fill(ORDER_A), reference: "R" })).toThrow(
      "orders to pay",
    );
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A], reference: "" })).toThrow("reference");
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A], reference: "x".repeat(101) })).toThrow(
      "reference",
    );
    expect(() => parsePayoutInput({ sellerId: SELLER, shopOrderIds: [ORDER_A], reference: "R", note: "x".repeat(501) })).toThrow(
      "note",
    );
  });
});
