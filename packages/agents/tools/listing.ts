import {
  findShopProductDetails,
  publishShopDraft,
  setShopProductPrices,
  setShopProductShortDescription,
} from "@packages/db/repositories/products";
import { DEFAULT_CURRENCY, formatMinorUnits, toMinorUnits } from "@packages/utils/money";
import { redactSensitive } from "../redact";
import { Infer, s } from "../schema";
import { ActionRefusedError, AgentActor, StaleActionError, WriteTool } from "../types";

/**
 * Listing changes a seller's assistant may propose. Each one only creates a
 * request with the exact before and after; the seller confirms it, and it
 * is applied only if the product is still as they saw it. The shop always
 * comes from the session, and every lookup and change is filtered by it.
 */

const shopOf = (actor: AgentActor) => {
  if (actor.role !== "seller" || !actor.shopId) throw new ActionRefusedError("Only sellers with a shop can change listings.");
  return actor.shopId;
};

const shortTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 59)}…` : title);
const naira = (minor: number, currency: string) =>
  `${currency === "NGN" ? "₦" : `${currency} `}${Number(formatMinorUnits(minor, currency)).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

const loadProduct = async (actor: AgentActor, productId: string) => {
  const product = await findShopProductDetails(shopOf(actor), productId);
  if (!product) throw new ActionRefusedError("That product is not in your shop.");
  return product;
};

// ------------------------------------------------------------------ price

const priceInput = s.object({
  productId: s.uuid("The product's id"),
  salePrice: s.number({ min: 1, max: 100_000_000, description: "The new selling price in naira" }),
  regularPrice: s.optional(s.number({ min: 1, max: 100_000_000, description: "A new regular (crossed-out) price in naira, if it should change too" })),
  reason: s.optional(s.string({ min: 1, max: 300, description: "Why, in a few words" })),
});

const toMinor = (amount: number, currency: string) => {
  try {
    return toMinorUnits(String(Math.round(amount * 100) / 100), currency);
  } catch {
    throw new ActionRefusedError("That is not a valid price.");
  }
};

export const changeProductPriceTool: WriteTool<Infer<typeof priceInput>> = {
  name: "change_product_price",
  description:
    "Propose a new selling price (and optionally regular price) for one of the seller's products. Nothing changes until the seller confirms.",
  parameters: priceInput,
  roles: ["seller"],
  risk: "write",
  sideEffects: "Changes the product's prices",

  async prepare(input, { actor }) {
    const product = await loadProduct(actor, input.productId);
    // The amounts are naira; other currencies are priced in the dashboard.
    if (product.currency !== DEFAULT_CURRENCY) {
      throw new ActionRefusedError(`This product is priced in ${product.currency}; change its price in the dashboard.`);
    }
    const saleMinor = toMinor(input.salePrice, product.currency);
    const regularMinor = input.regularPrice === undefined ? product.regularPriceMinor : toMinor(input.regularPrice, product.currency);
    if (saleMinor > regularMinor) {
      throw new ActionRefusedError(`The selling price cannot be above the regular price (${naira(regularMinor, product.currency)}).`);
    }
    if (saleMinor === product.normalPriceMinor && regularMinor === product.regularPriceMinor) {
      throw new ActionRefusedError("Those are already the prices.");
    }
    if (product.offerPriceMinor !== null && product.endingDate && product.endingDate > new Date() && product.offerPriceMinor >= saleMinor) {
      throw new ActionRefusedError(
        `This product has an offer at ${naira(product.offerPriceMinor, product.currency)}; the selling price must stay above it. End the offer first.`,
      );
    }
    const changePercent = Math.abs(saleMinor - product.normalPriceMinor) / product.normalPriceMinor;
    const changes = [{ field: "selling price", from: naira(product.normalPriceMinor, product.currency), to: naira(saleMinor, product.currency) }];
    if (regularMinor !== product.regularPriceMinor) {
      changes.push({ field: "regular price", from: naira(product.regularPriceMinor, product.currency), to: naira(regularMinor, product.currency) });
    }
    return {
      resource: { type: "product", id: product.id },
      summary: `Change the price of "${shortTitle(product.title)}" from ${naira(product.normalPriceMinor, product.currency)} to ${naira(saleMinor, product.currency)}${
        regularMinor !== product.regularPriceMinor ? ` (regular price ${naira(regularMinor, product.currency)})` : ""
      }.`,
      changes,
      expected: { saleMinor: product.normalPriceMinor, regularMinor: product.regularPriceMinor, saleNew: saleMinor, regularNew: regularMinor },
      // Big moves are flagged for a second look.
      risk: changePercent > 0.3 ? "medium" : "low",
      amountMinor: saleMinor,
      reason: input.reason ?? null,
      checks: [
        "The product belongs to your shop",
        "Selling price not above the regular price",
        ...(changePercent > 0.3 ? [`Large change: ${Math.round(changePercent * 100)}%`] : []),
      ],
    };
  },

  async execute(input, { actor, expected, db }) {
    const shopId = shopOf(actor);
    const { saleMinor, regularMinor, saleNew, regularNew } = expected as Record<string, number>;
    if (![saleMinor, regularMinor, saleNew, regularNew].every(Number.isSafeInteger)) throw new ActionRefusedError("This request is no longer valid.");
    const changed = await setShopProductPrices(
      { shopId, productId: input.productId, expected: { saleMinor, regularMinor }, saleMinor: saleNew, regularMinor: regularNew },
      db,
    );
    if (!changed) {
      throw new StaleActionError("The price, or an offer on this product, changed since you reviewed this. Ask again for a new request.");
    }
    return { productId: input.productId, salePriceMinor: saleNew, regularPriceMinor: regularNew };
  },
};

// ------------------------------------------------------------ description

const MAX_SHORT_DESCRIPTION = 500;

const descriptionInput = s.object({
  productId: s.uuid("The product's id"),
  shortDescription: s.string({
    min: 20,
    max: MAX_SHORT_DESCRIPTION,
    description: "The new short description: plain text, accurate to the product's details, no contact details or links",
  }),
});

/** What a listing must never carry: contact details and links pull buyers off Ebuy. */
const OFF_PLATFORM = [
  /https?:\/\/|www\./i,
  /[\w.+-]+@[\w-]+\.[a-z]{2,}/i,
  // Nigerian phone numbers: 0803…, +234 803…, 234-803-…, +234 (0)803…
  /(?:\+?234[\s-]?(?:\(0\)[\s-]?)?|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b/,
  /<[^>]+>/,
];

export const updateProductDescriptionTool: WriteTool<Infer<typeof descriptionInput>> = {
  name: "update_product_description",
  description:
    "Propose a better short description for one of the seller's products (write it from the product's real details; never invent features). Nothing changes until the seller confirms.",
  parameters: descriptionInput,
  roles: ["seller"],
  risk: "write",
  sideEffects: "Replaces the product's short description",

  async prepare(input, { actor }) {
    const product = await loadProduct(actor, input.productId);
    const text = input.shortDescription.replace(/\s+/g, " ").trim();
    if (OFF_PLATFORM.some((pattern) => pattern.test(text)) || redactSensitive(text).removed.length > 0) {
      throw new ActionRefusedError("A description cannot contain links, contact details, HTML or secrets.");
    }
    if (text === product.shortDescription.trim()) throw new ActionRefusedError("That is already the description.");
    return {
      resource: { type: "product", id: product.id },
      summary: `Replace the short description of "${shortTitle(product.title)}".`,
      changes: [{ field: "short description", from: product.shortDescription, to: text }],
      expected: { current: product.shortDescription, next: text },
      risk: "low",
      checks: ["The product belongs to your shop", "No links, contact details or HTML"],
    };
  },

  async execute(input, { actor, expected, db }) {
    const shopId = shopOf(actor);
    const { current, next } = expected as { current?: unknown; next?: unknown };
    if (typeof current !== "string" || typeof next !== "string") throw new ActionRefusedError("This request is no longer valid.");
    const changed = await setShopProductShortDescription({ shopId, productId: input.productId, expected: current, text: next }, db);
    if (!changed) throw new StaleActionError("The description changed since you reviewed this. Ask again for a new request.");
    return { productId: input.productId };
  },
};

// ----------------------------------------------------------------- publish

const publishInput = s.object({ productId: s.uuid("The draft product's id") });

export const publishProductTool: WriteTool<Infer<typeof publishInput>> = {
  name: "publish_product",
  description: "Propose publishing one of the seller's draft products so buyers can see it. Nothing changes until the seller confirms.",
  parameters: publishInput,
  roles: ["seller"],
  risk: "write",
  sideEffects: "Makes a draft product visible to buyers",

  async prepare(input, { actor }) {
    const product = await loadProduct(actor, input.productId);
    if (product.status !== "Draft") throw new ActionRefusedError("That product is not a draft.");
    if (product.removedAt) throw new ActionRefusedError("Ebuy took this product down; it cannot be published until Ebuy restores it.");
    if (product.images.length === 0) throw new ActionRefusedError("Add at least one photo before publishing.");
    return {
      resource: { type: "product", id: product.id },
      summary: `Publish "${shortTitle(product.title)}" at ${naira(product.salePriceMinor, product.currency)} with ${product.stock} in stock.`,
      changes: [{ field: "status", from: "Draft", to: "Active" }],
      expected: { status: "Draft" },
      risk: "low",
      checks: ["The product belongs to your shop", "It has at least one photo"],
    };
  },

  async execute(input, { actor, db }) {
    const published = await publishShopDraft({ shopId: shopOf(actor), productId: input.productId }, db);
    if (!published) {
      throw new StaleActionError("The product is no longer a draft with photos, or Ebuy took it down. Check it in your dashboard.");
    }
    return { productId: input.productId, status: "Active" };
  },
};
