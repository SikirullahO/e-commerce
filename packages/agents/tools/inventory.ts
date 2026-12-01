import { findShopProduct, setShopProductStock } from "@packages/db/repositories/products";
import { Infer, s } from "../schema";
import { ActionRefusedError, StaleActionError, WriteTool } from "../types";

/**
 * Inventory changes a seller's agent may propose. Each one only creates an
 * approval request; the seller confirms it before anything changes.
 */

const MAX_STOCK = 1_000_000;

const stockInput = s.object({
  productId: s.uuid("The product's id"),
  stock: s.integer({ min: 0, max: MAX_STOCK, description: "The new number of items in stock" }),
  reason: s.optional(s.string({ min: 1, max: 300, description: "Why, in a few words" })),
});

const shopOf = (actor: { role: string; shopId?: string | null }) => {
  if (actor.role !== "seller" || !actor.shopId) throw new ActionRefusedError("Only sellers with a shop can change stock.");
  return actor.shopId;
};

export const updateProductStockTool: WriteTool<Infer<typeof stockInput>> = {
  name: "update_product_stock",
  description:
    "Propose setting the stock count of one of the seller's own products. Nothing changes until the seller confirms the request.",
  parameters: stockInput,
  roles: ["seller"],
  risk: "write",
  sideEffects: "Sets the product's stock count",

  async prepare(input, { actor }) {
    const shopId = shopOf(actor);
    // The shop is part of the lookup: another shop's product is simply not found.
    const product = await findShopProduct(shopId, input.productId);
    if (!product) throw new ActionRefusedError("That product is not in your shop.");
    if (product.stock === input.stock) throw new ActionRefusedError(`The stock is already ${input.stock}.`);
    const title = product.title.length > 80 ? `${product.title.slice(0, 79)}…` : product.title;
    return {
      resource: { type: "product", id: product.id },
      summary: `Set the stock of "${title}" from ${product.stock} to ${input.stock}.`,
      changes: [{ field: "stock", from: product.stock, to: input.stock }],
      expected: { stock: product.stock },
      risk: "low",
      reason: input.reason ?? null,
      checks: ["The product belongs to your shop", "The product is not deleted"],
    };
  },

  async execute(input, { actor, expected, db }) {
    const shopId = shopOf(actor);
    const expectedStock = expected.stock;
    if (typeof expectedStock !== "number") throw new ActionRefusedError("This request is no longer valid.");
    // Only if the stock is still what the seller saw (a sale in between would make it stale).
    const changed = await setShopProductStock({ shopId, productId: input.productId, expectedStock, stock: input.stock }, db);
    if (!changed) {
      throw new StaleActionError("The stock changed since you reviewed this (or the product was removed). Ask again for a new request.");
    }
    return { productId: input.productId, stock: input.stock };
  },
};
