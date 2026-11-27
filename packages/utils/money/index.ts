/**
 * Money is stored and calculated as integer minor units (e.g. kobo for NGN)
 * together with an ISO 4217 currency code. Conversions to and from the
 * major-unit amounts shown to people go through decimal strings so they are
 * exact; no floating-point arithmetic is used on amounts.
 */

export const DEFAULT_CURRENCY = "NGN";

/** Number of minor-unit digits per currency. */
const CURRENCY_EXPONENTS: Record<string, number> = {
  NGN: 2,
  USD: 2,
  GBP: 2,
  EUR: 2,
  GHS: 2,
  KES: 2,
  ZAR: 2,
  JPY: 0,
  KWD: 3,
};

export const isSupportedCurrency = (currency: string): boolean =>
  Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENTS, currency);

export const currencyExponent = (currency: string): number => {
  const exponent = CURRENCY_EXPONENTS[currency];
  if (exponent === undefined) {
    throw new RangeError(`Unsupported currency: ${currency}`);
  }
  return exponent;
};

const DECIMAL_AMOUNT = /^(\d+)(?:\.(\d+))?$/;

/**
 * Converts a major-unit amount ("1500.50" or 1500.5) to minor units.
 * Rejects negative values, malformed input and more decimal places than the
 * currency allows, instead of rounding silently.
 */
export const toMinorUnits = (
  amount: string | number,
  currency: string = DEFAULT_CURRENCY,
): number => {
  const exponent = currencyExponent(currency);
  const text = typeof amount === "number" ? numberToPlainString(amount) : amount.trim();
  const match = DECIMAL_AMOUNT.exec(text);
  if (!match) {
    throw new RangeError(`Invalid amount: ${String(amount)}`);
  }

  const [, whole, fraction = ""] = match;
  if (fraction.length > exponent && /[1-9]/.test(fraction.slice(exponent))) {
    throw new RangeError(
      `${currency} amounts allow at most ${exponent} decimal places`,
    );
  }

  const minor = Number(whole + fraction.slice(0, exponent).padEnd(exponent, "0"));
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`Amount is too large: ${String(amount)}`);
  }
  return minor;
};

const numberToPlainString = (value: number): string => {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Invalid amount: ${value}`);
  }
  // toString() gives the shortest exact decimal for typical prices (40.5 ->
  // "40.5"); exponent notation only appears for extreme values, which are
  // rejected by the pattern check.
  return value.toString();
};

/** Converts minor units to a major-unit decimal string ("1500.50"). */
export const formatMinorUnits = (
  minor: number,
  currency: string = DEFAULT_CURRENCY,
): string => {
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`Invalid minor-unit amount: ${minor}`);
  }
  const exponent = currencyExponent(currency);
  const negative = minor < 0;
  const digits = Math.abs(minor).toString().padStart(exponent + 1, "0");
  const whole = exponent === 0 ? digits : digits.slice(0, -exponent);
  const fraction = exponent === 0 ? "" : `.${digits.slice(-exponent)}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
};

/**
 * Converts minor units to a major-unit number for JSON responses and display.
 * Use only at the API boundary; keep calculations in minor units.
 */
export const fromMinorUnits = (
  minor: number,
  currency: string = DEFAULT_CURRENCY,
): number => Number(formatMinorUnits(minor, currency));

/**
 * Applies a percentage (0-100, up to two decimals) to a minor-unit amount,
 * rounding half up to the nearest minor unit.
 */
export const percentageOf = (minor: number, percent: number): number => {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError(`Invalid minor-unit amount: ${minor}`);
  }
  if (!(percent >= 0 && percent <= 100)) {
    throw new RangeError(`Invalid percentage: ${percent}`);
  }
  // Work in basis points (1/100 of a percent) as integers.
  const basisPoints = BigInt(toMinorUnits(percent, "USD"));
  const numerator = BigInt(minor) * basisPoints;
  const rounded = (numerator + 5000n) / 10000n;
  return Number(rounded);
};
