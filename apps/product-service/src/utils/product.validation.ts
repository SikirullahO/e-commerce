import { ValidationError } from "@packages/error-handler";
import type {
  BrowseFilters,
  BrowseSort,
  CreateProductInput,
} from "@packages/db/repositories/products";
import type { CreateDiscountCodeInput } from "@packages/db/repositories/discount-codes";
import { isUuid } from "@packages/utils/ids";
import {
  DEFAULT_CURRENCY,
  isSupportedCurrency,
  toMinorUnits,
} from "@packages/utils/money";
import { sanitizeRichText } from "@packages/utils/sanitize";

export const MAX_PRODUCT_IMAGES = 8;
/** Far above any real stock, and inside the database's integer column. */
export const MAX_PRODUCT_STOCK = 1_000_000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PAGE_SIZE = 50;

const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const toNumber = (value: unknown): number =>
  typeof value === "number" ? value : Number(String(value ?? "").trim());

const asAmountText = (value: unknown): string | number =>
  typeof value === "number" ? value : String(value ?? "");

/** Parses a major-unit amount (e.g. "1500.50") into positive minor units. */
const parseAmount = (value: unknown, currency: string, label: string): number => {
  let minor: number;
  try {
    minor = toMinorUnits(asAmountText(value), currency);
  } catch {
    throw new ValidationError(`${label} must be a valid amount in ${currency}.`);
  }
  if (minor <= 0) {
    throw new ValidationError(`${label} must be greater than 0.`);
  }
  return minor;
};

const parseCurrency = (value: unknown): string => {
  if (value === undefined || value === null || value === "") return DEFAULT_CURRENCY;
  const currency = String(value).trim().toUpperCase();
  if (!isSupportedCurrency(currency)) {
    throw new ValidationError(`Unsupported currency: ${currency}`);
  }
  return currency;
};

export interface ParsedImageUpload {
  base64: string;
  extension: string;
}

/** Accepts a base64 data URL for a supported image type within the size limit. */
export const parseImageDataUrl = (input: unknown): ParsedImageUpload => {
  if (typeof input !== "string") {
    throw new ValidationError("Image data is required.");
  }
  const match = IMAGE_DATA_URL.exec(input);
  if (!match) {
    throw new ValidationError("Only PNG, JPEG, WebP or GIF images are allowed.");
  }
  const base64 = match[2].replace(/\s/g, "");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = (base64.length * 3) / 4 - padding;
  if (bytes > MAX_IMAGE_BYTES) {
    throw new ValidationError("Image must be 5 MB or smaller.");
  }
  const extension = match[1] === "jpeg" ? "jpg" : match[1];
  return { base64, extension };
};

const BROWSE_SORTS: readonly BrowseSort[] = ["latest", "top_sales", "price_asc", "price_desc"];
const MAX_FILTER_VALUES = 20;
const MAX_FILTER_VALUE_LENGTH = 100;

/** A repeated (?color=a&color=b) or comma-separated (?color=a,b) query value. */
const queryList = (value: unknown, label: string): string[] => {
  const raw = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const items = raw
    .flatMap((entry) => (typeof entry === "string" ? entry.split(",") : []))
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (items.length > MAX_FILTER_VALUES || items.some((item) => item.length > MAX_FILTER_VALUE_LENGTH)) {
    throw new ValidationError(`Too many or too long ${label} filters.`);
  }
  return [...new Set(items)];
};

/** A price bound in major units of the default currency, e.g. "1500". */
const queryPrice = (value: unknown, label: string): number | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") throw new ValidationError(`${label} must be a single amount.`);
  try {
    return toMinorUnits(value, DEFAULT_CURRENCY);
  } catch {
    throw new ValidationError(`${label} must be an amount in ${DEFAULT_CURRENCY}.`);
  }
};

/**
 * Storefront browse filters from the query string. Prices are in naira and
 * only match products priced in the default currency.
 */
export const parseBrowseQuery = (
  query: Record<string, unknown>,
): { filters: BrowseFilters; page: number } => {
  const { page, limit, skip } = parsePagination(query);
  const sort = query.sort === undefined || query.sort === "" ? "latest" : query.sort;
  if (!BROWSE_SORTS.includes(sort as BrowseSort)) {
    throw new ValidationError(`sort must be one of ${BROWSE_SORTS.join(", ")}.`);
  }
  const minPriceMinor = queryPrice(query.minPrice, "minPrice");
  const maxPriceMinor = queryPrice(query.maxPrice, "maxPrice");
  if (minPriceMinor !== undefined && maxPriceMinor !== undefined && minPriceMinor > maxPriceMinor) {
    throw new ValidationError("minPrice cannot be greater than maxPrice.");
  }
  if (query.shopId !== undefined && !isUuid(query.shopId)) {
    throw new ValidationError("shopId must be a valid id.");
  }
  return {
    page,
    filters: {
      categories: queryList(query.category, "category"),
      colors: queryList(query.color, "color"),
      sizes: queryList(query.size, "size"),
      minPriceMinor,
      maxPriceMinor,
      currency: DEFAULT_CURRENCY,
      shopId: query.shopId as string | undefined,
      offersOnly: query.offers === "true" || query.offers === "1",
      sort: sort as BrowseSort,
      limit,
      offset: skip,
    },
  };
};

export const parsePagination = (query: Record<string, unknown>) => {
  const page = Math.max(parseInt(String(query.page ?? ""), 10) || 1, 1);
  const requested = parseInt(String(query.limit ?? ""), 10) || 20;
  const limit = Math.min(Math.max(requested, 1), MAX_PAGE_SIZE);
  return { page, limit, skip: (page - 1) * limit };
};

export interface ProductImageInput {
  fileId: string;
  file_url: string;
}

export interface ProductSpecification {
  name: string;
  value: string;
}

export interface ProductProperty {
  label: string;
  values: string[];
}

/** A validated product, ready to store for a shop. */
export type ProductInput = Omit<CreateProductInput, "shopId">;

const stringList = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.filter(isNonEmptyString).map((item) => item.trim());
  }
  if (isNonEmptyString(value)) {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
};

const optionalString = (value: unknown) =>
  isNonEmptyString(value) ? value.trim() : undefined;

const parseSpecifications = (value: unknown): ProductSpecification[] =>
  Array.isArray(value)
    ? value
        .filter(
          (spec): spec is { name: unknown; value: unknown } =>
            typeof spec === "object" && spec !== null,
        )
        .filter((spec) => isNonEmptyString(spec.name) && isNonEmptyString(spec.value))
        .map((spec) => ({
          name: String(spec.name).trim(),
          value: String(spec.value).trim(),
        }))
    : [];

const parseProperties = (value: unknown): ProductProperty[] =>
  Array.isArray(value)
    ? value
        .filter(
          (prop): prop is { label: unknown; values: unknown } =>
            typeof prop === "object" && prop !== null,
        )
        .filter((prop) => isNonEmptyString(prop.label))
        .map((prop) => ({
          label: String(prop.label).trim(),
          values: stringList(prop.values),
        }))
        .filter((prop) => prop.values.length > 0)
    : [];

const parseImages = (value: unknown): ProductImageInput[] =>
  Array.isArray(value)
    ? value
        .filter(
          (img): img is { fileId: unknown; file_url: unknown } =>
            typeof img === "object" && img !== null,
        )
        .filter((img) => isNonEmptyString(img.fileId) && isNonEmptyString(img.file_url))
        .map((img) => ({
          fileId: String(img.fileId),
          file_url: String(img.file_url),
        }))
    : [];

/** Validates and normalizes a product payload from the seller dashboard. */
export const parseProductInput = (body: Record<string, unknown>): ProductInput => {
  const required = {
    title: body.title,
    slug: body.slug,
    short_description: body.short_description,
    category: body.category,
    subCategory: body.subCategory,
  };
  for (const [field, value] of Object.entries(required)) {
    if (!isNonEmptyString(value)) {
      throw new ValidationError(`Missing required field: ${field}`);
    }
  }

  const slug = String(body.slug).trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) {
    throw new ValidationError(
      "Slug may only contain lowercase letters, numbers and single hyphens.",
    );
  }

  const tags = stringList(body.tags);
  if (tags.length === 0) {
    throw new ValidationError("At least one tag is required.");
  }

  const stock = toNumber(body.stock);
  if (!Number.isInteger(stock) || stock < 0 || stock > MAX_PRODUCT_STOCK) {
    throw new ValidationError(`Stock must be a whole number from 0 to ${MAX_PRODUCT_STOCK.toLocaleString("en-NG")}.`);
  }

  const currency = parseCurrency(body.currency);
  const regularPriceMinor = parseAmount(body.regular_price, currency, "Regular price");
  // No sale price: the product sells at its regular price.
  const noSalePrice = body.sale_price === undefined || body.sale_price === null || body.sale_price === "";
  const salePriceMinor = noSalePrice ? regularPriceMinor : parseAmount(body.sale_price, currency, "Sale price");
  if (salePriceMinor > regularPriceMinor) {
    throw new ValidationError("Sale price cannot be higher than the regular price.");
  }

  const discountCodeIds = stringList(body.discountCodes);
  if (!discountCodeIds.every(isUuid)) {
    throw new ValidationError("One or more discount codes are invalid.");
  }

  const images = parseImages(body.images);
  if (images.length === 0) {
    throw new ValidationError("At least one product image is required.");
  }
  if (images.length > MAX_PRODUCT_IMAGES) {
    throw new ValidationError(`A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
  }
  if (new Set(images.map((image) => image.fileId)).size !== images.length) {
    throw new ValidationError("Each image can only be added once.");
  }

  return {
    title: String(body.title).trim(),
    slug,
    shortDescription: String(body.short_description).trim(),
    detailedDescription: sanitizeRichText(optionalString(body.detailed_description) ?? ""),
    warranty: optionalString(body.warranty),
    tags,
    cashOnDelivery: body.cash_on_delivery !== "no",
    brand: optionalString(body.brand),
    videoUrl: optionalString(body.video_url),
    category: String(body.category).trim(),
    subCategory: String(body.subCategory).trim(),
    colors: stringList(body.colors),
    sizes: stringList(body.sizes),
    discountCodeIds: [...new Set(discountCodeIds)],
    stock,
    currency,
    regularPriceMinor,
    salePriceMinor,
    customSpecifications: parseSpecifications(body.custom_specifications),
    customProperties: parseProperties(body.customProperties),
    images: images.map((image) => ({ fileId: image.fileId, url: image.file_url })),
    status: body.status === "Draft" ? "Draft" : "Active",
  };
};

/** A validated discount code, ready to store for a seller. */
export type DiscountCodeInput =
  | Omit<Extract<CreateDiscountCodeInput, { discountType: "percentage" }>, "sellerId">
  | Omit<Extract<CreateDiscountCodeInput, { discountType: "flat" }>, "sellerId">;

export const parseDiscountCodeInput = (
  body: Record<string, unknown>,
): DiscountCodeInput => {
  const { public_name, discountType, discountCode } = body;
  if (!isNonEmptyString(public_name) || !isNonEmptyString(discountCode)) {
    throw new ValidationError("Title and discount code are required.");
  }
  const common = {
    publicName: public_name.trim(),
    code: discountCode.trim().toUpperCase(),
  };

  if (discountType === "percentage") {
    // Percentages keep up to two decimal places (e.g. 12.5%), parsed exactly
    // as hundredths of a percent.
    let hundredths: number;
    try {
      hundredths = toMinorUnits(asAmountText(body.discountValue), "USD");
    } catch {
      throw new ValidationError("Percentage must be a number with at most two decimals.");
    }
    if (hundredths <= 0 || hundredths > 10_000) {
      throw new ValidationError("A percentage discount must be above 0 and at most 100%.");
    }
    return { ...common, discountType, percentOff: hundredths / 100 };
  }

  if (discountType === "flat") {
    const currency = parseCurrency(body.currency);
    return {
      ...common,
      discountType,
      currency,
      amountOffMinor: parseAmount(body.discountValue, currency, "Discount amount"),
    };
  }

  throw new ValidationError("Discount type must be percentage or flat.");
};
