"use client";

import React, { FormEvent, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImageOff, Loader2, Search } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, money } from "apps/admin-ui/src/shared/format";

interface ProductRow {
  id: string;
  title: string;
  slug: string;
  imageUrl: string | null;
  category: string;
  subCategory: string;
  currency: string;
  price: number;
  stock: number;
  status: string;
  shopName: string;
  sellerId: string;
  sellerName: string;
  live: boolean;
  removedAt: string | null;
  removalReason: string | null;
  createdAt: string;
}

const TABS = [
  { value: "", label: "All" },
  { value: "live", label: "Live" },
  { value: "hidden", label: "Not visible" },
  { value: "taken_down", label: "Taken down" },
];

const MAX_REASON = 500;
const STOREFRONT = process.env.NEXT_PUBLIC_USER_UI_LINK;

/** Takes one product down with a reason the seller will read, or restores it. */
const Moderate = ({ product, onSettled }: { product: ProductRow; onSettled: () => void }) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const action = useMutation({
    mutationFn: () =>
      product.removedAt
        ? axiosInstance.post(`/product/api/admin/products/${product.id}/restore`)
        : axiosInstance.post(`/product/api/admin/products/${product.id}/take-down`, { reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false);
      setReason("");
    },
    // Reload either way: another admin may have acted first.
    onSettled,
  });

  if (product.removedAt) {
    return (
      <div>
        <button
          type="button"
          disabled={action.isPending}
          onClick={() => {
            if (!action.isPending && window.confirm(`Restore "${product.title}"? Buyers can see it again if it is otherwise live.`)) {
              action.mutate();
            }
          }}
          className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800 disabled:opacity-50"
        >
          {action.isPending ? "Restoring…" : "Restore"}
        </button>
        {action.isError && <p role="alert" className="mt-1 text-xs text-red-400">{errorMessage(action.error, "It could not be restored.")}</p>}
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="rounded-md border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:bg-red-950">
        Take down
      </button>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (action.isPending || reason.trim().length < 5) return;
    action.mutate();
  };
  return (
    <form onSubmit={submit} className="ml-auto w-72 space-y-2 text-left">
      <label htmlFor={`reason-${product.id}`} className="block text-xs text-slate-300">
        Why? The seller will read this.
      </label>
      <textarea
        id={`reason-${product.id}`}
        rows={3}
        maxLength={MAX_REASON}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white outline-none focus:border-sky-500"
      />
      {action.isError && <p role="alert" className="text-xs text-red-400">{errorMessage(action.error, "It could not be taken down.")}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={action.isPending || reason.trim().length < 5}
          className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium hover:bg-red-600 disabled:opacity-50">
          {action.isPending ? "Saving…" : "Take down"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-slate-400 underline">Cancel</button>
      </div>
    </form>
  );
};

/** Every product sellers have listed, with takedown and restore. */
const ProductsPage = () => {
  const { can } = useAdmin();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const products = useQuery({
    queryKey: ["admin-products", filter, search, page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ products: ProductRow[]; hasMore: boolean }>("/product/api/admin/products", {
          params: { page, ...(filter ? { filter } : {}), ...(search ? { q: search } : {}) },
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled: can("moderate_products"),
  });

  if (!can("moderate_products")) return <p className="text-slate-300">Your role does not include product moderation.</p>;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-products"] });
    queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearch(searchDraft.trim());
    setPage(1);
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold">Products</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Taking a product down hides it from buyers at once and tells the seller why. It stays hidden until you
        restore it, whatever the seller does.
      </p>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" aria-label="Product visibility" className="flex flex-wrap gap-1 rounded-lg bg-slate-900 p-1">
          {TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              onClick={() => {
                setFilter(tab.value);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-sm ${
                filter === tab.value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <form onSubmit={submitSearch} role="search" className="flex items-center gap-2">
          <label htmlFor="product-search" className="sr-only">Product title or shop</label>
          <input
            id="product-search"
            maxLength={100}
            placeholder="Product title or shop"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            className="w-64 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
          />
          <button type="submit" className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500">
            <Search size={15} aria-hidden="true" /> Search
          </button>
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSearchDraft("");
                setPage(1);
              }}
              className="text-sm text-slate-400 underline"
            >
              Clear
            </button>
          )}
        </form>
      </div>

      <section aria-label="Products" className="mt-4 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        {products.isError ? (
          <p role="alert" className="p-4 text-red-400">{errorMessage(products.error, "Products could not be loaded.")}</p>
        ) : !products.data ? (
          <div className="p-4"><Loader2 className="animate-spin text-slate-400" aria-label="Loading products" /></div>
        ) : products.data.products.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">No products here.</p>
        ) : (
          <table className={`w-full text-sm ${products.isFetching ? "opacity-60" : ""}`}>
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">Product</th>
                <th scope="col" className="p-4 font-medium">Shop</th>
                <th scope="col" className="p-4 font-medium">Price</th>
                <th scope="col" className="p-4 font-medium">Visibility</th>
                <th scope="col" className="p-4"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {products.data.products.map((product) => (
                <tr key={product.id} className="border-t border-slate-800 align-top">
                  <td className="p-4">
                    <div className="flex gap-3">
                      {product.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={product.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />
                      ) : (
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-slate-800">
                          <ImageOff size={18} className="text-slate-500" aria-hidden="true" />
                        </span>
                      )}
                      <div>
                        {product.live && STOREFRONT ? (
                          <a href={`${STOREFRONT}/product/${product.slug}`} target="_blank" rel="noreferrer"
                            className="text-sky-400 hover:underline">
                            {product.title}
                          </a>
                        ) : (
                          <span>{product.title}</span>
                        )}
                        <span className="block text-xs text-slate-400">
                          {product.category} / {product.subCategory} · added {formatDateTime(product.createdAt)}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="p-4">
                    <span className="block">{product.shopName}</span>
                    <span className="block text-xs text-slate-400">{product.sellerName}</span>
                  </td>
                  <td className="whitespace-nowrap p-4">
                    {money(product.price, product.currency)}
                    <span className="block text-xs text-slate-400">{product.stock} in stock</span>
                  </td>
                  <td className="p-4">
                    {product.removedAt ? (
                      <>
                        <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs text-red-300">Taken down</span>
                        <span className="mt-1 block max-w-xs text-xs text-slate-400">
                          {formatDateTime(product.removedAt)}: {product.removalReason}
                        </span>
                      </>
                    ) : product.live ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">Live</span>
                    ) : (
                      <>
                        <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-xs text-slate-300">Not visible</span>
                        <span className="mt-1 block text-xs text-slate-400">
                          {product.status === "Draft"
                            ? "Draft"
                            : product.status === "Pending"
                              ? "Pending"
                              : "Shop closed, unverified or suspended"}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="p-4 text-right">
                    <Moderate product={product} onSettled={refresh} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {products.data && (page > 1 || products.data.hasMore) && (
        <nav aria-label="Product pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || products.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!products.data.hasMore || products.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </nav>
      )}
    </div>
  );
};

export default ProductsPage;
