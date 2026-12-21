import { ValidationError } from "@packages/error-handler";
import { parsePayoutAccountInput, platformPercentage } from "./payout.validation";

describe("parsePayoutAccountInput", () => {
  it("accepts a bank code and a ten-digit account number", () => {
    expect(parsePayoutAccountInput({ bankCode: " 057 ", accountNumber: "012 345 6789" })).toEqual({
      bankCode: "057",
      accountNumber: "0123456789",
    });
  });

  it.each([
    [{}, "Choose your bank."],
    [{ bankCode: "05 7", accountNumber: "0123456789" }, "Choose your bank."],
    [{ bankCode: "057", accountNumber: "12345" }, "Enter your 10-digit account number."],
    [{ bankCode: "057", accountNumber: "01234567890" }, "Enter your 10-digit account number."],
    [{ bankCode: "057", accountNumber: 123456789 }, "Enter your 10-digit account number."],
  ])("rejects %j", (body, message) => {
    expect(() => parsePayoutAccountInput(body)).toThrow(new ValidationError(message));
  });

  it("rejects a missing body", () => {
    expect(() => parsePayoutAccountInput(undefined)).toThrow(ValidationError);
  });
});

describe("platformPercentage", () => {
  it("converts basis points to a percentage", () => {
    expect(platformPercentage("500")).toBe(5);
    expect(platformPercentage("250")).toBe(2.5);
    expect(platformPercentage("")).toBe(0);
    expect(platformPercentage(undefined)).toBe(0);
  });

  it("rejects values that are not whole basis points in range", () => {
    expect(() => platformPercentage("5.5")).toThrow();
    expect(() => platformPercentage("-1")).toThrow();
    expect(() => platformPercentage("10001")).toThrow();
  });
});
