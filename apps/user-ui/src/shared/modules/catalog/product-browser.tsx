"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React, { FormEvent, useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  fetchCategories,
  fetchProductFilters,
  fetchProductPage,
} from "apps/user-ui/src/api/catalog";
import ProductCard from "apps/user-ui/src/shared/components/cards/product-card";
import { colorName, swatchColor } from "apps/user-ui/src/utils/colors";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";

const PAGE_SIZE = 12;

const SORT_OPTIONS = [
  { value: "latest", label: "Newest" },
  { value: "top_sales", label: "Best selling" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
] as const;

/** Keys the browser owns in the URL; anything else is passed through untouched. */
type ListKey = "category" | "color" | "size";

interface ProductBrowserProps {
  title: string;
  /** Show only products whose limited-time offer is running. */
  offersOnly?: boolean;
}

/**
 * Product listing with filters kept in the URL, so a filtered view can be
 * shared, bookmarked and navigated with the back button.
 */
const ProductBrowser = ({ title, offersOnly = false }: ProductBrowserProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const selected = (key: ListKey) => searchParams.getAll(key);
  const page = Math.max(Number(searchParams.get("page")) || 1, 1);
  const sort = searchParams.get("sort") ?? "latest";
  const minPrice = searchParams.get("minPrice") ?? "";
  const maxPrice = searchParams.get("maxPrice") ?? "";

  // Typed price bounds are applied with the button, not on every keystroke.
  const [priceDraft, setPriceDraft] = useState({ min: minPrice, max: maxPrice });
  useEffect(() => {
    setPriceDraft({ min: minPrice, max: maxPrice });
  }, [minPrice, maxPrice]);

  const apiQuery = new URLSearchParams(searchParams.toString());
  apiQuery.set("limit", String(PAGE_SIZE));
  if (offersOnly) apiQuery.set("offers", "true");
  const apiQueryString = apiQuery.toString();

  // Queries may already be cached by other components (the header loads the
  // categories), so only use their data once hydration has finished.
  const hydrated = useHydrated();

  const products = useQuery({
    queryKey: ["browse-products", apiQueryString],
    queryFn: () => fetchProductPage(apiQueryString),
    placeholderData: keepPreviousData,
  });
  const filters = useQuery({
    queryKey: ["product-filters"],
    queryFn: fetchProductFilters,
    staleTime: 5 * 60 * 1000,
  });
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: fetchCategories,
    staleTime: 30 * 60 * 1000,
  });

  /** Applies a change to the URL; any filter change returns to page 1. */
  const updateUrl = (change: (params: URLSearchParams) => void, resetPage = true) => {
    const params = new URLSearchParams(searchParams.toString());
    change(params);
    if (resetPage) params.delete("page");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const toggle = (key: ListKey, value: string) =>
    updateUrl((params) => {
      const values = params.getAll(key);
      params.delete(key);
      const next = values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value];
      next.forEach((item) => params.append(key, item));
    });

  const applyPrice = (event: FormEvent) => {
    event.preventDefault();
    updateUrl((params) => {
      const bounds = { minPrice: priceDraft.min.trim(), maxPrice: priceDraft.max.trim() };
      for (const [key, value] of Object.entries(bounds)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
    });
  };

  const goToPage = (target: number) => {
    updateUrl((params) => params.set("page", String(target)), false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const hasFilters = ["category", "color", "size", "minPrice", "maxPrice"].some((key) =>
    searchParams.has(key),
  );
  const clearFilters = () =>
    updateUrl((params) => {
      ["category", "color", "size", "minPrice", "maxPrice"].forEach((key) => params.delete(key));
    });

  const data = hydrated ? products.data : undefined;
  const filterOptions = hydrated ? filters.data : undefined;
  const categoryList = hydrated ? categories.data?.categories : undefined;
  const errorMessage =
    (products.error as { response?: { data?: { message?: string } } } | null)?.response?.data
      ?.message ?? "Products could not be loaded. Please try again.";

  return (
    <div className="w-full bg-[#f5f5f5]">
      <div className="md:w-[80%] w-[95%] mx-auto py-10">
        <h1 className="text-3xl md:text-4xl font-semibold">{title}</h1>
        <nav aria-label="Breadcrumb" className="mt-2 text-sm text-gray-600">
          <Link href="/" className="hover:underline">
            Home
          </Link>
          <span aria-hidden="true"> . </span>
          <span aria-current="page">{title}</span>
        </nav>

        <div className="mt-8 flex flex-col md:flex-row gap-8">
          <aside aria-label="Filters" className="md:w-[260px] shrink-0 bg-white rounded-md p-4 h-max space-y-6">
            <form onSubmit={applyPrice}>
              <h2 className="font-semibold text-lg border-b pb-2 mb-3">Price (₦)</h2>
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor="min-price">
                  Minimum price in naira
                </label>
                <input
                  id="min-price"
                  inputMode="decimal"
                  placeholder="Min"
                  value={priceDraft.min}
                  onChange={(event) => setPriceDraft((draft) => ({ ...draft, min: event.target.value }))}
                  className="w-full border rounded px-2 py-1"
                />
                <span aria-hidden="true">–</span>
                <label className="sr-only" htmlFor="max-price">
                  Maximum price in naira
                </label>
                <input
                  id="max-price"
                  inputMode="decimal"
                  placeholder={filterOptions?.maxPrice ? String(Math.ceil(filterOptions.maxPrice)) : "Max"}
                  value={priceDraft.max}
                  onChange={(event) => setPriceDraft((draft) => ({ ...draft, max: event.target.value }))}
                  className="w-full border rounded px-2 py-1"
                />
              </div>
              <button
                type="submit"
                className="mt-3 w-full bg-gray-100 hover:bg-gray-200 rounded px-3 py-1.5 text-sm font-medium"
              >
                Apply
              </button>
            </form>

            <fieldset>
              <legend className="font-semibold text-lg border-b pb-2 mb-3 w-full">Categories</legend>
              {hydrated && categories.isError && (
                <p className="text-sm text-red-600">Categories could not be loaded.</p>
              )}
              <ul className="space-y-2">
                {categoryList?.map((category) => (
                  <li key={category}>
                    <label className="flex items-center gap-2 cursor-pointer text-sm">
                      <input
                        type="checkbox"
                        checked={selected("category").includes(category)}
                        onChange={() => toggle("category", category)}
                      />
                      {category}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>

            {filterOptions && filterOptions.colors.length > 0 && (
              <fieldset>
                <legend className="font-semibold text-lg border-b pb-2 mb-3 w-full">Colour</legend>
                <ul className="space-y-2">
                  {filterOptions.colors.map((color) => (
                    <li key={color}>
                      <label className="flex items-center gap-2 cursor-pointer text-sm">
                        <input
                          type="checkbox"
                          checked={selected("color").includes(color)}
                          onChange={() => toggle("color", color)}
                        />
                        <span
                          aria-hidden="true"
                          className="w-4 h-4 rounded-full border border-gray-300"
                          style={{ backgroundColor: swatchColor(color) }}
                        />
                        {colorName(color)}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}

            {filterOptions && filterOptions.sizes.length > 0 && (
              <fieldset>
                <legend className="font-semibold text-lg border-b pb-2 mb-3 w-full">Size</legend>
                <div className="flex flex-wrap gap-2">
                  {filterOptions.sizes.map((size) => {
                    const active = selected("size").includes(size);
                    return (
                      <button
                        key={size}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggle("size", size)}
                        className={`px-3 py-1 rounded border text-sm ${
                          active ? "bg-blue-600 text-white border-blue-600" : "bg-white"
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {hasFilters && (
              <button type="button" onClick={clearFilters} className="text-sm text-blue-600 hover:underline">
                Clear all filters
              </button>
            )}
          </aside>

          <section aria-labelledby="results-heading" className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 id="results-heading" className="text-sm text-gray-600" aria-live="polite">
                {data ? `${data.total.toLocaleString("en-NG")} products` : "Loading products"}
              </h2>
              <label className="text-sm flex items-center gap-2">
                Sort by
                <select
                  value={sort}
                  onChange={(event) =>
                    updateUrl((params) => {
                      if (event.target.value === "latest") params.delete("sort");
                      else params.set("sort", event.target.value);
                    })
                  }
                  className="border rounded px-2 py-1 bg-white"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {hydrated && products.isError ? (
              <p role="alert" className="bg-white rounded p-6 text-red-600">
                {errorMessage}
              </p>
            ) : !data ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5">
                {Array.from({ length: 8 }).map((_, index) => (
                  <div key={index} className="h-[350px] bg-gray-300 animate-pulse rounded-lg" />
                ))}
              </div>
            ) : data.products.length === 0 ? (
              <div className="bg-white rounded p-10 text-center text-gray-600">
                <p>No products match these filters.</p>
                {hasFilters && (
                  <button type="button" onClick={clearFilters} className="mt-3 text-blue-600 hover:underline">
                    Clear all filters
                  </button>
                )}
              </div>
            ) : (
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5 transition-opacity ${
                  products.isFetching ? "opacity-60" : ""
                }`}
                aria-busy={products.isFetching}
              >
                {data.products.map((product) => (
                  <ProductCard key={product.id} product={product} isEvent={offersOnly} />
                ))}
              </div>
            )}

            {data && data.totalPages > 1 && (
              <nav aria-label="Pagination" className="mt-8 flex items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                  className="px-3 py-1.5 rounded border bg-white disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-sm px-2">
                  Page {page} of {data.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= data.totalPages}
                  onClick={() => goToPage(page + 1)}
                  className="px-3 py-1.5 rounded border bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </nav>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default ProductBrowser;
