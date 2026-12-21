import { ValidationError } from "@packages/error-handler";
import type { SocialLink, UpdateShopProfileInput } from "@packages/db/repositories/shops";

export const SOCIAL_LINK_TYPES = [
  "facebook",
  "instagram",
  "x",
  "tiktok",
  "youtube",
  "linkedin",
  "whatsapp",
] as const;

const MAX_BIO_WORDS = 100;
const MAX_SOCIAL_LINKS = 8;
const MAX_URL_LENGTH = 300;

const requiredText = (value: unknown, label: string, max: number): string => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new ValidationError(`${label} is required.`);
  if (text.length > max) throw new ValidationError(`${label} must be ${max} characters or fewer.`);
  return text;
};

/** An absolute http(s) address, or a ValidationError naming the field. */
const webAddress = (value: unknown, label: string): string => {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > MAX_URL_LENGTH) {
    throw new ValidationError(`${label} must be ${MAX_URL_LENGTH} characters or fewer.`);
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ValidationError(`${label} must be a full web address starting with https://`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ValidationError(`${label} must be a full web address starting with https://`);
  }
  return url.toString();
};

const parseSocialLinks = (value: unknown): SocialLink[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError("Social links must be a list.");
  if (value.length > MAX_SOCIAL_LINKS) {
    throw new ValidationError(`Add at most ${MAX_SOCIAL_LINKS} social links.`);
  }
  const seen = new Set<string>();
  const links: SocialLink[] = [];
  for (const item of value) {
    const { type, url } = (item ?? {}) as Record<string, unknown>;
    if (typeof type !== "string" || !(SOCIAL_LINK_TYPES as readonly string[]).includes(type)) {
      throw new ValidationError(`Social link type must be one of: ${SOCIAL_LINK_TYPES.join(", ")}.`);
    }
    const address = webAddress(url, `The ${type} link`);
    if (seen.has(address)) continue;
    seen.add(address);
    links.push({ type, url: address });
  }
  return links;
};

/** Validates the seller's Edit Shop Profile form. */
export const parseShopProfileInput = (body: unknown): UpdateShopProfileInput => {
  const input = (body ?? {}) as Record<string, unknown>;
  const bio = requiredText(input.bio, "Bio", 1000);
  if (bio.split(/\s+/).length > MAX_BIO_WORDS) {
    throw new ValidationError(`Bio must be ${MAX_BIO_WORDS} words or fewer.`);
  }
  const website =
    input.website === undefined || input.website === null || String(input.website).trim() === ""
      ? null
      : webAddress(input.website, "Website");

  return {
    name: requiredText(input.name, "Shop name", 80),
    bio,
    address: requiredText(input.address, "Address", 200),
    openingHours: requiredText(input.openingHours, "Opening hours", 100),
    website,
    socialLinks: parseSocialLinks(input.socialLinks),
  };
};

/** "avatar" or "cover", as used in the image upload route. */
export const parseShopImageKind = (value: unknown): "avatar" | "cover" => {
  if (value === "avatar" || value === "cover") return value;
  throw new ValidationError("Image must be the avatar or the cover.");
};
