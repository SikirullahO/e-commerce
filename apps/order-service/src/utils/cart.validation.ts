import { ValidationError } from "@packages/error-handler";
import {
  GuestCartLine,
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
} from "@packages/db/repositories/cart";
import { isUuid } from "@packages/utils/ids";

const MAX_OPTION_LENGTH = 50;

export const parseQuantity = (value: unknown): number => {
  const quantity = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) {
    throw new ValidationError(`Quantity must be a whole number from 1 to ${MAX_LINE_QUANTITY}.`);
  }
  return quantity;
};

const parseOption = (value: unknown, label: string): string | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > MAX_OPTION_LENGTH) {
    throw new ValidationError(`Invalid ${label}.`);
  }
  return value.trim();
};

/** Validates one cart line (used for adds and guest cart merges). */
export const parseCartLine = (body: Record<string, unknown>): GuestCartLine => {
  if (!isUuid(body.productId)) {
    throw new ValidationError("A valid productId is required.");
  }
  const options =
    typeof body.selectedOptions === "object" && body.selectedOptions !== null
      ? (body.selectedOptions as Record<string, unknown>)
      : {};
  return {
    productId: body.productId,
    quantity: parseQuantity(body.quantity ?? 1),
    selectedColor: parseOption(options.color, "color"),
    selectedSize: parseOption(options.size, "size"),
  };
};

/** Validates a guest cart sent from the browser after sign-in. */
export const parseGuestCart = (body: Record<string, unknown>): GuestCartLine[] => {
  if (!Array.isArray(body.items)) {
    throw new ValidationError("items must be an array.");
  }
  if (body.items.length > MAX_CART_LINES) {
    throw new ValidationError(`A cart can hold at most ${MAX_CART_LINES} items.`);
  }
  return body.items.map((item) => {
    if (typeof item !== "object" || item === null) {
      throw new ValidationError("Invalid cart item.");
    }
    return parseCartLine(item as Record<string, unknown>);
  });
};
