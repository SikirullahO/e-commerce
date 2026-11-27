import { ValidationError } from "@packages/error-handler";
import { sanitizeRichText } from "./sanitize";

export const MAX_PRODUCT_IMAGES = 8;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PAGE_SIZE = 50;

const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const toNumber = (value: unknown): number =>
  typeof value === "number" ? value : Number(String(value ?? "").trim());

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

export interface ProductInput {
  title: string;
  slug: string;
  short_description: string;
  detailed_description: string;
  warranty?: string;
  tags: string[];
  cashOnDelivery: "yes" | "no";
  brand?: string;
  video_url?: string;
  category: string;
  subCategory: string;
  colors: string[];
  sizes: string[];
  discountCodeIds: string[];
  stock: number;
  sale_price: number;
  regular_price: number;
  custom_specifications: ProductSpecification[];
  custom_properties: ProductProperty[];
  images: ProductImageInput[];
  status: "Active" | "Draft";
}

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
  if (!Number.isInteger(stock) || stock < 0) {
    throw new ValidationError("Stock must be a whole number of 0 or more.");
  }

  const regular_price = toNumber(body.regular_price);
  const sale_price = toNumber(body.sale_price);
  if (!Number.isFinite(regular_price) || regular_price <= 0) {
    throw new ValidationError("Regular price must be greater than 0.");
  }
  if (!Number.isFinite(sale_price) || sale_price <= 0) {
    throw new ValidationError("Sale price must be greater than 0.");
  }
  if (sale_price > regular_price) {
    throw new ValidationError("Sale price cannot be higher than the regular price.");
  }

  const images = parseImages(body.images);
  if (images.length === 0) {
    throw new ValidationError("At least one product image is required.");
  }
  if (images.length > MAX_PRODUCT_IMAGES) {
    throw new ValidationError(`A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
  }

  const cashOnDelivery = body.cash_on_delivery === "no" ? "no" : "yes";
  const status = body.status === "Draft" ? "Draft" : "Active";

  return {
    title: String(body.title).trim(),
    slug,
    short_description: String(body.short_description).trim(),
    detailed_description: sanitizeRichText(optionalString(body.detailed_description) ?? ""),
    warranty: optionalString(body.warranty),
    tags,
    cashOnDelivery,
    brand: optionalString(body.brand),
    video_url: optionalString(body.video_url),
    category: String(body.category).trim(),
    subCategory: String(body.subCategory).trim(),
    colors: stringList(body.colors),
    sizes: stringList(body.sizes),
    discountCodeIds: stringList(body.discountCodes),
    stock,
    sale_price,
    regular_price,
    custom_specifications: parseSpecifications(body.custom_specifications),
    custom_properties: parseProperties(body.customProperties),
    images,
    status,
  };
};

export interface DiscountCodeInput {
  public_name: string;
  discountType: "percentage" | "flat";
  discountValue: number;
  discountCode: string;
}

export const parseDiscountCodeInput = (
  body: Record<string, unknown>,
): DiscountCodeInput => {
  const { public_name, discountType, discountCode } = body;
  if (!isNonEmptyString(public_name) || !isNonEmptyString(discountCode)) {
    throw new ValidationError("Title and discount code are required.");
  }
  if (discountType !== "percentage" && discountType !== "flat") {
    throw new ValidationError("Discount type must be 'percentage' or 'flat'.");
  }
  const discountValue = toNumber(body.discountValue);
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    throw new ValidationError("Discount value must be greater than 0.");
  }
  if (discountType === "percentage" && discountValue > 100) {
    throw new ValidationError("A percentage discount cannot exceed 100%.");
  }
  return {
    public_name: public_name.trim(),
    discountType,
    discountValue,
    discountCode: discountCode.trim().toUpperCase(),
  };
};
