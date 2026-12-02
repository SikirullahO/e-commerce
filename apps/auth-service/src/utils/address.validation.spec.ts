import { ValidationError } from "@packages/error-handler";
import { parseAddressInput } from "./address.validation";

const body = (overrides: Record<string, unknown> = {}) => ({
  fullName: " Bola Ade ",
  phoneNumber: "+234 801 234 5678",
  line1: "12 Allen Avenue",
  city: "Ikeja",
  state: "Lagos",
  ...overrides,
});

describe("parseAddressInput", () => {
  it("trims fields and applies defaults", () => {
    expect(parseAddressInput(body())).toEqual({
      label: "Home",
      fullName: "Bola Ade",
      phoneNumber: "+234 801 234 5678",
      line1: "12 Allen Avenue",
      line2: undefined,
      city: "Ikeja",
      state: "Lagos",
      country: "NG",
      postalCode: undefined,
      isDefault: false,
    });
  });

  it("only treats a literal true as making the address default", () => {
    expect(parseAddressInput(body({ isDefault: true })).isDefault).toBe(true);
    expect(parseAddressInput(body({ isDefault: "true" })).isDefault).toBe(false);
  });

  it("upper-cases the country code", () => {
    expect(parseAddressInput(body({ country: "gh" })).country).toBe("GH");
  });

  it("stores a Nigerian state by its standard name, and leaves other countries' as typed", () => {
    expect(parseAddressInput(body({ state: "lagos state" })).state).toBe("Lagos");
    expect(parseAddressInput(body({ state: "Abuja" })).state).toBe("FCT");
    expect(parseAddressInput(body({ country: "GH", state: "Greater Accra" })).state).toBe("Greater Accra");
  });

  it.each([
    ["a state that is not Nigerian", { state: "Ikeja" }],
    ["missing name", { fullName: "" }],
    ["missing city", { city: undefined }],
    ["letters in phone", { phoneNumber: "call me" }],
    ["too few digits", { phoneNumber: "12345" }],
    ["bad country", { country: "Nigeria" }],
    ["overlong field", { line1: "x".repeat(201) }],
    ["non-string field", { state: 42 }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => parseAddressInput(body(overrides))).toThrow(ValidationError);
  });
});
