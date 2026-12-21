import { ValidationError } from "@packages/error-handler";
import type { ShopListFilters, ShopSort } from "@packages/db/repositories/shop-directory";
import { parsePagination } from "./product.validation";

const SHOP_SORTS: readonly ShopSort[] = ["newest", "rating", "popular"];
const MAX_CATEGORIES = 20;

/** Storefront shop listing filters from the query string. */
export const parseShopListQuery = (
  query: Record<string, unknown>,
): { filters: ShopListFilters; page: number } => {
  const { page, limit, skip } = parsePagination(query);
  const sort = query.sort === undefined || query.sort === "" ? "popular" : query.sort;
  if (!SHOP_SORTS.includes(sort as ShopSort)) {
    throw new ValidationError(`sort must be one of ${SHOP_SORTS.join(", ")}.`);
  }
  const raw = Array.isArray(query.category) ? query.category : query.category === undefined ? [] : [query.category];
  const categories = [
    ...new Set(
      raw
        .flatMap((entry) => (typeof entry === "string" ? entry.split(",") : []))
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ];
  if (categories.length > MAX_CATEGORIES || categories.some((c) => c.length > 100)) {
    throw new ValidationError("Too many or too long category filters.");
  }
  return { page, filters: { categories, sort: sort as ShopSort, limit, offset: skip } };
};
