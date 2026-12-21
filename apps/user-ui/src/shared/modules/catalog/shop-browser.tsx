"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchShopCategories, fetchShopPage } from "apps/user-ui/src/api/shops";
import ShopCard from "apps/user-ui/src/shared/components/cards/shop-card";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";

const PAGE_SIZE = 12;

const SORT_OPTIONS = [
  { value: "popular", label: "Most followed" },
  { value: "rating", label: "Top rated" },
  { value: "newest", label: "Newest" },
] as const;

/** Shop listing with category filter, sorting and paging kept in the URL. */
const ShopBrowser = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hydrated = useHydrated();

  const selectedCategories = searchParams.getAll("category");
  const page = Math.max(Number(searchParams.get("page")) || 1, 1);
  const sort = searchParams.get("sort") ?? "popular";

  const apiQuery = new URLSearchParams(searchParams.toString());
  apiQuery.set("limit", String(PAGE_SIZE));
  const apiQueryString = apiQuery.toString();

  const shops = useQuery({
    queryKey: ["shops", apiQueryString],
    queryFn: () => fetchShopPage(apiQueryString),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({
    queryKey: ["shop-categories"],
    queryFn: fetchShopCategories,
    staleTime: 10 * 60 * 1000,
  });

  const updateUrl = (change: (params: URLSearchParams) => void, resetPage = true) => {
    const params = new URLSearchParams(searchParams.toString());
    change(params);
    if (resetPage) params.delete("page");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const toggleCategory = (category: string) =>
    updateUrl((params) => {
      const next = selectedCategories.includes(category)
        ? selectedCategories.filter((item) => item !== category)
        : [...selectedCategories, category];
      params.delete("category");
      next.forEach((item) => params.append("category", item));
    });

  const goToPage = (target: number) => {
    updateUrl((params) => params.set("page", String(target)), false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const data = hydrated ? shops.data : undefined;
  const categoryList = hydrated ? categories.data : undefined;

  return (
    <div className="md:w-[80%] w-[95%] mx-auto py-10">
      <h1 className="font-Poppins text-3xl md:text-4xl font-semibold">All Shops</h1>
      <nav aria-label="Breadcrumb" className="mt-2 text-sm text-gray-600">
        <Link href="/" className="hover:underline">
          Home
        </Link>
        <span aria-hidden="true"> . </span>
        <span aria-current="page">All Shops</span>
      </nav>

      <div className="mt-8 flex flex-col md:flex-row gap-8">
        <aside aria-label="Filters" className="md:w-[240px] shrink-0 bg-white rounded-xl border border-gray-100 p-4 h-max">
          <fieldset>
            <legend className="font-semibold text-lg border-b pb-2 mb-3 w-full">Categories</legend>
            {hydrated && categories.isError && (
              <p className="text-sm text-red-600">Categories could not be loaded.</p>
            )}
            <ul className="space-y-2">
              {categoryList?.map((category) => (
                <li key={category}>
                  <label className="flex items-center gap-2 cursor-pointer text-sm capitalize">
                    <input
                      type="checkbox"
                      checked={selectedCategories.includes(category)}
                      onChange={() => toggleCategory(category)}
                    />
                    {category}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </aside>

        <section aria-labelledby="shops-count" className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 id="shops-count" className="text-sm text-gray-600" aria-live="polite">
              {data ? `${data.total.toLocaleString("en-NG")} shops` : "Loading shops"}
            </h2>
            <label className="text-sm flex items-center gap-2">
              Sort by
              <select
                value={sort}
                onChange={(event) =>
                  updateUrl((params) => {
                    if (event.target.value === "popular") params.delete("sort");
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

          {hydrated && shops.isError ? (
            <p role="alert" className="bg-white rounded-xl p-6 text-red-600">
              Shops could not be loaded. Please try again.
            </p>
          ) : !data ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5">
              {Array.from({ length: 8 }).map((_, index) => (
                <div key={index} className="h-[300px] bg-gray-200 animate-pulse rounded-xl" />
              ))}
            </div>
          ) : data.shops.length === 0 ? (
            <p className="bg-white rounded-xl p-10 text-center text-gray-600">
              No shops match these filters.
            </p>
          ) : (
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5 ${
                shops.isFetching ? "opacity-60" : ""
              }`}
              aria-busy={shops.isFetching}
            >
              {data.shops.map((shop) => (
                <ShopCard key={shop.id} shop={shop} />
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
  );
};

export default ShopBrowser;
