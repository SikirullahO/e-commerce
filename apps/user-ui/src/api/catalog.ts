import axiosInstance from "../utils/axiosInstance";

/** Storefront catalogue reads from the product service (amounts in major units). */

export interface ProductPage {
  // Product shape is shared with the existing product cards.
  products: CatalogProduct[];
  total: number;
  currentPage: number;
  totalPages: number;
}

export interface CatalogProduct {
  id: string;
  title: string;
  slug: string;
  currency: string;
  sale_price: number;
  regular_price: number;
  stock: number;
  ratings: number;
  totalSales: number;
  starting_date: string | null;
  ending_date: string | null;
  images: { id: string; url: string }[];
  Shop?: { id: string; name: string };
}

export interface ProductFilters {
  colors: string[];
  sizes: string[];
  currency: string;
  maxPrice: number;
}

export interface Categories {
  categories: string[];
  subCategories: Record<string, string[]>;
}

/** `query` is the storefront's own URL query string, passed through as filters. */
export const fetchProductPage = async (query: string): Promise<ProductPage> =>
  (await axiosInstance.get(`/product/api/products${query ? `?${query}` : ""}`)).data;

export const fetchProductFilters = async (): Promise<ProductFilters> =>
  (await axiosInstance.get("/product/api/product-filters")).data;

export const fetchCategories = async (): Promise<Categories> =>
  (await axiosInstance.get("/product/api/get-categories")).data;
