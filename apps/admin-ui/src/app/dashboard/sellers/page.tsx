"use client";

import Link from "next/link";
import React, { FormEvent, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2, Search } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, sellerStatus } from "apps/admin-ui/src/shared/format";

interface SellerRow {
  id: string;
  name: string;
  email: string;
  verificationStatus: "pending" | "verified" | "rejected";
  verificationNote: string | null;
  suspendedAt: string | null;
  createdAt: string;
  shopName: string | null;
  shopCategory: string | null;
  shopClosed: boolean;
  productCount: number;
  payoutReady: boolean;
}

const TABS = [
  { value: "pending", label: "Awaiting review" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Needs changes" },
  { value: "suspended", label: "Suspended" },
  { value: "", label: "All" },
];

/** Sellers by standing, starting with the review queue (oldest first). */
const SellersPage = () => {
  const { can } = useAdmin();
  const [status, setStatus] = useState("pending");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const sellers = useQuery({
    queryKey: ["admin-sellers", status, search, page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ sellers: SellerRow[]; hasMore: boolean }>("/api/admin/sellers", {
          params: { page, ...(status ? { status } : {}), ...(search ? { q: search } : {}) },
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled: can("manage_sellers"),
  });

  if (!can("manage_sellers")) return <p className="text-slate-300">Your role does not include sellers.</p>;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearch(searchDraft.trim());
    setPage(1);
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold">Sellers</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        A new seller&apos;s shop stays hidden from buyers until you verify it. Suspending a seller hides their shop
        and products at once; they can still deliver the orders they already have.
      </p>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" aria-label="Seller status" className="flex flex-wrap gap-1 rounded-lg bg-slate-900 p-1">
          {TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={status === tab.value}
              onClick={() => {
                setStatus(tab.value);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-sm ${
                status === tab.value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <form onSubmit={submitSearch} role="search" className="flex items-center gap-2">
          <label htmlFor="seller-search" className="sr-only">Seller name, email or shop</label>
          <input
            id="seller-search"
            maxLength={100}
            placeholder="Name, email or shop"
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

      <section aria-label="Sellers" className="mt-4 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        {sellers.isError ? (
          <p role="alert" className="p-4 text-red-400">{errorMessage(sellers.error, "Sellers could not be loaded.")}</p>
        ) : !sellers.data ? (
          <div className="p-4"><Loader2 className="animate-spin text-slate-400" aria-label="Loading sellers" /></div>
        ) : sellers.data.sellers.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">No sellers here.</p>
        ) : (
          <table className={`w-full text-sm ${sellers.isFetching ? "opacity-60" : ""}`}>
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">Seller</th>
                <th scope="col" className="p-4 font-medium">Shop</th>
                <th scope="col" className="p-4 font-medium">Joined</th>
                <th scope="col" className="p-4 font-medium">Status</th>
                <th scope="col" className="p-4"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {sellers.data.sellers.map((seller) => {
                const standing = sellerStatus(seller);
                return (
                  <tr key={seller.id} className="border-t border-slate-800 hover:bg-slate-800/50">
                    <td className="p-4">
                      <Link href={`/dashboard/sellers/${seller.id}`} className="text-sky-400 hover:underline">
                        {seller.name}
                      </Link>
                      <span className="block text-xs text-slate-400">{seller.email}</span>
                    </td>
                    <td className="p-4">
                      {seller.shopName ? (
                        <>
                          <span className="block">{seller.shopName}{seller.shopClosed ? " (closed)" : ""}</span>
                          <span className="block text-xs text-slate-400">
                            {seller.shopCategory} · {seller.productCount} {seller.productCount === 1 ? "product" : "products"} ·{" "}
                            {seller.payoutReady ? "payouts connected" : "no payout account"}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">Shop not set up yet</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap p-4"><time dateTime={seller.createdAt}>{formatDateTime(seller.createdAt)}</time></td>
                    <td className="p-4">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${standing.style}`}>{standing.text}</span>
                      {seller.verificationStatus === "pending" && seller.verificationNote && (
                        <span className="mt-1 block text-xs text-slate-400">Asked again after changes</span>
                      )}
                    </td>
                    <td className="p-4 text-right">
                      <Link href={`/dashboard/sellers/${seller.id}`} aria-label={`Open ${seller.name}`} className="text-slate-400 hover:text-white">
                        <ChevronRight size={18} aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {sellers.data && (page > 1 || sellers.data.hasMore) && (
        <nav aria-label="Seller pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || sellers.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!sellers.data.hasMore || sellers.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </nav>
      )}
    </div>
  );
};

export default SellersPage;
