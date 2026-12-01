import { parseCaseInput, parseSellerAction, parseText } from "./case.validation";

const ITEM = "11111111-1111-4111-8111-111111111111";

describe("parseCaseInput", () => {
  it("accepts a known reason and an explanation", () => {
    expect(parseCaseInput("cancellation", { reason: "changed_mind", details: "  I no longer need it  " })).toEqual({
      reason: "changed_mind",
      details: "I no longer need it",
      items: [],
    });
  });

  it("needs the items for a return", () => {
    expect(
      parseCaseInput("return", { reason: "damaged", details: "Cracked screen", items: [{ orderItemId: ITEM, quantity: 1 }] }).items,
    ).toEqual([{ orderItemId: ITEM, quantity: 1 }]);
    expect(() => parseCaseInput("return", { reason: "damaged", details: "Cracked screen", items: [] })).toThrow("items");
    expect(() =>
      parseCaseInput("return", { reason: "damaged", details: "Cracked screen", items: [{ orderItemId: ITEM, quantity: 0 }] }),
    ).toThrow("how many");
  });

  it("refuses unknown reasons and empty explanations", () => {
    expect(() => parseCaseInput("dispute", { reason: "changed_mind", details: "Hello there" })).toThrow("reason");
    expect(() => parseCaseInput("dispute", { reason: "not_received", details: "hi" })).toThrow("5 to");
  });
});

describe("parseSellerAction", () => {
  it("needs a reason to decline, and optional instructions to approve", () => {
    expect(parseSellerAction({ action: "decline", response: "Already shipped" })).toEqual({
      action: "decline",
      response: "Already shipped",
    });
    expect(() => parseSellerAction({ action: "decline" })).toThrow("reason");
    expect(parseSellerAction({ action: "approve" })).toEqual({ action: "approve", response: null });
    expect(parseSellerAction({ action: "approve", response: "Send to 1 Road" })).toEqual({
      action: "approve",
      response: "Send to 1 Road",
    });
    expect(() => parseSellerAction({ action: "refund" })).toThrow("action");
  });
});

describe("parseText", () => {
  it("refuses control characters", () => {
    expect(() => parseText("bell\u0007 here", "Text", 1, 100)).toThrow();
    expect(parseText("line\nbreak", "Text", 1, 100)).toBe("line\nbreak");
  });
});
