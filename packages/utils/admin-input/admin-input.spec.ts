import { parsePage, parseReason } from "./index";

describe("parseReason", () => {
  it("accepts a trimmed reason of 5 to 500 characters", () => {
    expect(parseReason("  Counterfeit goods reported.  ")).toBe("Counterfeit goods reported.");
    expect(parseReason("Line one\r\nline two")).toBe("Line one\nline two");
    expect(parseReason("x".repeat(500))).toHaveLength(500);
  });

  it("refuses missing, too short, too long or control-character reasons", () => {
    expect(parseReason(undefined)).toBeNull();
    expect(parseReason(42)).toBeNull();
    expect(parseReason("   bad ")).toBeNull();
    expect(parseReason("x".repeat(501))).toBeNull();
    expect(parseReason("Tab\tinside the reason")).toBeNull();
  });
});

describe("parsePage", () => {
  it("defaults to 1 and stays within range", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("-3")).toBe(1);
    expect(parsePage("7")).toBe(7);
    expect(parsePage("999999999")).toBe(100_000);
  });
});
