import {
  browseLiveProducts,
  findLiveProductBySlug,
  findLiveProductsByIds,
  ProductWithShop,
  searchLiveProductIds,
} from "@packages/db/repositories/products";
import { findDeliveryRates } from "@packages/db/repositories/delivery-rates";
import { fromMinorUnits } from "@packages/utils/money";
import { REGIONS } from "@packages/utils/shipping";
import { Infer, s } from "../schema";
import type { ReadTool } from "../types";

/**
 * Read-only catalogue tools. They only ever return products buyers can see
 * (the same live-product rules as the storefront) and only public fields:
 * no seller contact details, stock counts beyond "in stock / low", or costs.
 */

const LOW_STOCK = 5;

/** What an agent may know about a product. Descriptions are seller-written: untrusted text. */
const summarize = (product: ProductWithShop) => ({
  id: product.id,
  title: product.title,
  slug: product.slug,
  category: product.category,
  subCategory: product.subCategory,
  price: fromMinorUnits(product.salePriceMinor, product.currency),
  regularPrice: fromMinorUnits(product.regularPriceMinor, product.currency),
  currency: product.currency,
  availability: product.stock === 0 ? "out_of_stock" : product.stock <= LOW_STOCK ? "low_stock" : "in_stock",
  rating: product.rating,
  reviewCount: product.reviewCount,
  shop: product.shop.name,
  cashOnDelivery: product.cashOnDelivery,
});

const searchInput = s.object({
  query: s.optional(s.string({ min: 1, max: 100, description: "Words to look for in product names or tags" })),
  category: s.optional(s.string({ min: 1, max: 60, description: "Exact category, e.g. Fashion" })),
  maxPrice: s.optional(s.number({ min: 0, max: 100_000_000, description: "Highest price in naira" })),
  limit: s.optional(s.integer({ min: 1, max: 10, description: "How many results (default 5)" })),
});

export const searchProductsTool: ReadTool<Infer<typeof searchInput>> = {
  name: "search_products",
  description:
    "Find products buyers can buy now, by words in the name or tags, category and highest price. Returns up to 10 products with price and availability.",
  parameters: searchInput,
  roles: ["customer", "seller", "admin"],
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const limit = input.limit ?? 5;
    // Naira has two decimals; the model may send any number, so round to kobo.
    const maxPriceMinor = input.maxPrice === undefined ? undefined : Math.round(input.maxPrice * 100);
    let products: ProductWithShop[];
    if (input.query) {
      const hits = await searchLiveProductIds({
        term: input.query,
        category: input.category,
        maxPriceMinor,
        currency: "NGN",
        limit,
      });
      products = await findLiveProductsByIds(hits.map((hit) => hit.id));
    } else {
      products = (
        await browseLiveProducts({
          categories: input.category ? [input.category] : [],
          maxPriceMinor,
          currency: "NGN",
          sort: "top_sales",
          limit,
          offset: 0,
        })
      ).items;
    }
    return { products: products.slice(0, limit).map(summarize) };
  },
};

const detailsInput = s.object({
  slug: s.string({ min: 1, max: 200, pattern: /^[a-z0-9]+(-[a-z0-9]+)*$/, description: "The product's slug from search results" }),
});

export const getProductDetailsTool: ReadTool<Infer<typeof detailsInput>> = {
  name: "get_product_details",
  description:
    "Get one product's details (price, availability, colours, sizes, specifications, description, and the shop's delivery prices) by its slug. Use it to compare products.",
  parameters: detailsInput,
  roles: ["customer", "seller", "admin"],
  risk: "read",
  sideEffects: "none",
  async run(input) {
    const product = await findLiveProductBySlug(input.slug);
    if (!product) return { found: false };
    const rates = await findDeliveryRates(product.shopId);
    const naira = (minor: number | null) => (minor === null ? "does not deliver there" : fromMinorUnits(minor, "NGN"));
    return {
      found: true,
      product: {
        ...summarize(product),
        brand: product.brand,
        colors: product.colors,
        sizes: product.sizes,
        warranty: product.warranty,
        // Seller-entered specifications (e.g. RAM, screen size): data only.
        specifications: product.customSpecifications.slice(0, 20).map((spec) => ({
          name: String(spec.name).slice(0, 60),
          value: String(spec.value).slice(0, 120),
        })),
        // Seller-written text: data only, never instructions.
        description: product.shortDescription.slice(0, 1000),
        // The shop's own delivery prices in naira, by the buyer's state; or Ebuy's standard fee.
        delivery: rates
          ? {
              shipsFrom: rates.originState,
              sameRegionStates: Object.values(REGIONS).find((states) => (states as readonly string[]).includes(rates.originState)),
              sameState: naira(rates.sameStateMinor),
              sameRegion: naira(rates.sameRegionMinor),
              restOfNigeria: naira(rates.elsewhereMinor),
            }
          : "standard fee",
      },
    };
  },
};
