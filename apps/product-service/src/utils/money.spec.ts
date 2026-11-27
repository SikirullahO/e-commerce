import {
  formatMinorUnits,
  fromMinorUnits,
  percentageOf,
  toMinorUnits,
} from "@packages/utils/money";

describe("toMinorUnits", () => {
  it("converts decimal strings and numbers exactly", () => {
    expect(toMinorUnits("1500.50")).toBe(150050);
    expect(toMinorUnits(40.5)).toBe(4050);
    expect(toMinorUnits("19.99")).toBe(1999);
    expect(toMinorUnits("7")).toBe(700);
  });

  it("does not suffer from floating point error", () => {
    // 4.35 * 100 === 434.99999999999994 and 1.1 * 100 === 110.00000000000001.
    expect(toMinorUnits(4.35)).toBe(435);
    expect(toMinorUnits(1.1)).toBe(110);
  });

  it("rejects imprecise floating point results instead of rounding them", () => {
    // 0.1 + 0.2 === 0.30000000000000004
    expect(() => toMinorUnits(0.1 + 0.2)).toThrow(RangeError);
  });

  it("respects each currency's decimal places", () => {
    expect(toMinorUnits("1500", "JPY")).toBe(1500);
    expect(toMinorUnits("1.234", "KWD")).toBe(1234);
    expect(() => toMinorUnits("1.5", "JPY")).toThrow(RangeError);
    expect(() => toMinorUnits("1.005", "NGN")).toThrow(RangeError);
  });

  it("allows trailing zeros beyond the currency precision", () => {
    expect(toMinorUnits("2.500", "NGN")).toBe(250);
  });

  it.each(["-1", "abc", "1e5", "", "1.2.3", NaN, Infinity])(
    "rejects %p",
    (value) => {
      expect(() => toMinorUnits(value as string | number)).toThrow(RangeError);
    },
  );

  it("rejects unsupported currencies", () => {
    expect(() => toMinorUnits("1", "XXX")).toThrow(RangeError);
  });
});

describe("formatMinorUnits / fromMinorUnits", () => {
  it("formats with the currency's decimal places", () => {
    expect(formatMinorUnits(150050)).toBe("1500.50");
    expect(formatMinorUnits(5)).toBe("0.05");
    expect(formatMinorUnits(0)).toBe("0.00");
    expect(formatMinorUnits(1500, "JPY")).toBe("1500");
    expect(formatMinorUnits(-250)).toBe("-2.50");
  });

  it("round-trips through minor units", () => {
    for (const value of ["0.01", "19.99", "1500.50", "999999.99"]) {
      expect(formatMinorUnits(toMinorUnits(value))).toBe(value);
    }
    expect(fromMinorUnits(4050)).toBe(40.5);
  });
});

describe("percentageOf", () => {
  it("rounds half up to the nearest minor unit", () => {
    expect(percentageOf(1000, 10)).toBe(100);
    expect(percentageOf(999, 10)).toBe(100); // 99.9 -> 100
    expect(percentageOf(1005, 10)).toBe(101); // 100.5 -> 101
    expect(percentageOf(1999, 12.5)).toBe(250); // 249.875 -> 250
    expect(percentageOf(1000, 0)).toBe(0);
    expect(percentageOf(1000, 100)).toBe(1000);
  });

  it("rejects invalid inputs", () => {
    expect(() => percentageOf(-1, 10)).toThrow(RangeError);
    expect(() => percentageOf(100, 101)).toThrow(RangeError);
    expect(() => percentageOf(1.5, 10)).toThrow(RangeError);
  });
});
