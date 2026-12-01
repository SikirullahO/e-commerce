import {
  addToCartIn,
  CartLimitError,
  cartLineQuantity,
  lockCart,
  MAX_LINE_QUANTITY,
  ProductUnavailableError,
} from "@packages/db/repositories/cart";
import { findLiveProductsByIds } from "@packages/db/repositories/products";
import { formatMinorUnits } from "@packages/utils/money";
import { Infer, s } from "../schema";
import { ActionRefusedError, AgentActor, StaleActionError, WriteTool } from "../types";

/**
 * Cart help. The assistant can only propose adding something; the customer
 * confirms it with one click, and it is added only if the product is still
 * on sale and their cart line has not changed since. Placing the order and
 * paying always happen on the checkout page, by the customer.
 */

const MAX_QUANTITY = 10;

const customerOf = (actor: AgentActor) => {
  if (actor.role !== "customer") throw new ActionRefusedError("Only customers have a cart.");
  return actor.userId;
};

const addInput = s.object({
  productId: s.uuid("The product's id from search or details"),
  quantity: s.integer({ min: 1, max: MAX_QUANTITY, description: "How many to add" }),
  color: s.optional(s.string({ min: 1, max: 40, description: "One of the product's colours, if it has any" })),
  size: s.optional(s.string({ min: 1, max: 40, description: "One of the product's sizes, if it has any" })),
});

/** The product's own spelling of a colour or size, or an error listing the choices. */
const pickOption = (chosen: string | undefined, options: string[], what: string) => {
  if (options.length === 0) return null;
  if (!chosen) throw new ActionRefusedError(`Choose a ${what} first: ${options.join(", ")}.`);
  const match = options.find((option) => option.toLowerCase() === chosen.toLowerCase());
  if (!match) throw new ActionRefusedError(`That ${what} is not available. Choices: ${options.join(", ")}.`);
  return match;
};

export const addToCartTool: WriteTool<Infer<typeof addInput>> = {
  name: "add_to_cart",
  description:
    "Propose adding a product to the customer's cart. Nothing is added until the customer confirms. It never places an order: the customer checks out themselves.",
  parameters: addInput,
  roles: ["customer"],
  risk: "write",
  sideEffects: "Adds a product to the customer's cart",

  async prepare(input, { actor }) {
    const userId = customerOf(actor);
    const [product] = await findLiveProductsByIds([input.productId]);
    if (!product) throw new ActionRefusedError("That product is not available.");
    const color = pickOption(input.color, product.colors, "colour");
    const size = pickOption(input.size, product.sizes, "size");
    if (product.stock < input.quantity) {
      throw new ActionRefusedError(product.stock === 0 ? "That product is out of stock." : `Only ${product.stock} left in stock.`);
    }
    const inCart = await cartLineQuantity(userId, product.id, { selectedColor: color, selectedSize: size });
    if (inCart + input.quantity > MAX_LINE_QUANTITY) throw new ActionRefusedError("That is more than one cart line can hold.");
    const title = product.title.length > 80 ? `${product.title.slice(0, 79)}…` : product.title;
    const options = [color, size].filter(Boolean).join(", ");
    const each = `${product.currency === "NGN" ? "₦" : `${product.currency} `}${Number(formatMinorUnits(product.salePriceMinor, product.currency)).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
    return {
      resource: { type: "product", id: product.id },
      summary: `Add ${input.quantity} × "${title}"${options ? ` (${options})` : ""} at ${each} each to your cart.`,
      changes: [{ field: "cart quantity", from: inCart, to: inCart + input.quantity }],
      // The cart line as the customer saw it; the price is shown again at checkout.
      expected: { cartQuantity: inCart, color, size },
      risk: "low",
      amountMinor: product.salePriceMinor * input.quantity,
      checks: ["The product is on sale", "Enough in stock now (reserved only at checkout)", "Colour and size are valid"],
    };
  },

  async execute(input, { actor, expected, db }) {
    const userId = customerOf(actor);
    const color = (expected.color as string | null) ?? null;
    const size = (expected.size as string | null) ?? null;
    await lockCart(db, userId);
    const now = await cartLineQuantity(userId, input.productId, { selectedColor: color, selectedSize: size }, db);
    if (now !== expected.cartQuantity) {
      throw new StaleActionError("Your cart changed since this was suggested. Ask the assistant again.");
    }
    try {
      await addToCartIn(db, userId, input.productId, input.quantity, { selectedColor: color, selectedSize: size });
    } catch (error) {
      if (error instanceof ProductUnavailableError) throw new ActionRefusedError("That product is no longer available.");
      if (error instanceof CartLimitError) throw new ActionRefusedError(error.message);
      throw error;
    }
    return { productId: input.productId, cartQuantity: now + input.quantity };
  },
};
