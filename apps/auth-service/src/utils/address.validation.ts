import { ValidationError } from "@packages/error-handler";
import type { AddressInput } from "@packages/db/repositories/addresses";
import { toNigerianState } from "@packages/utils/shipping";

const MAX_FIELD_LENGTH = 200;
// Digits with optional leading +, spaces, hyphens or parentheses; 7-15 digits.
const PHONE_PATTERN = /^\+?[\d\s()-]{7,20}$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;

const requiredText = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} is required.`);
  }
  const text = value.trim();
  if (text.length > MAX_FIELD_LENGTH) {
    throw new ValidationError(`${label} is too long.`);
  }
  return text;
};

const optionalText = (value: unknown, label: string): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  return requiredText(value, label);
};

/** Validates an address submitted by a buyer. */
export const parseAddressInput = (body: Record<string, unknown>): AddressInput => {
  const phoneNumber = requiredText(body.phoneNumber, "Phone number");
  const digits = phoneNumber.replace(/\D/g, "");
  if (!PHONE_PATTERN.test(phoneNumber) || digits.length < 7 || digits.length > 15) {
    throw new ValidationError("Phone number is not valid.");
  }

  const country = (optionalText(body.country, "Country") ?? "NG").toUpperCase();
  if (!COUNTRY_PATTERN.test(country)) {
    throw new ValidationError("Country must be a two-letter code such as NG.");
  }

  // Delivery prices depend on the state, so a Nigerian address must name a
  // real one; it is stored by its standard name ("lagos state" -> "Lagos").
  let state = requiredText(body.state, "State");
  if (country === "NG") {
    const known = toNigerianState(state);
    if (!known) throw new ValidationError("Choose a Nigerian state, such as Lagos or FCT.");
    state = known;
  }

  return {
    label: optionalText(body.label, "Label") ?? "Home",
    fullName: requiredText(body.fullName, "Full name"),
    phoneNumber,
    line1: requiredText(body.line1, "Address"),
    line2: optionalText(body.line2, "Address line 2"),
    city: requiredText(body.city, "City"),
    state,
    country,
    postalCode: optionalText(body.postalCode, "Postal code"),
    isDefault: body.isDefault === true,
  };
};
