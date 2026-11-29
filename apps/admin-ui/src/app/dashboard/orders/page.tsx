"use client";

import Link from "next/link";
import React, { FormEvent, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2, Search } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, money, ORDER_STATUS } from "apps/admin-ui/src/shared/format";

interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  paymentMethod: "online" | "cash_on_delivery";
  currency: string;
  total: number;
  buyerName: string;
  buyerEmail: string;
  shopCount: number;
  createdAt: string;
}

const STATUS_FILTERS = [
  { value: "", label: "All orders" },
  { value: "pending_payment", label: "Awaiting payment" },
  { value: "paid", label: "Paid" },
  { value: "confirmed", label: "Pay on delivery" },
  { value: "cancelled", label: "Cancelled" },
  { value: "expired", label: "Expired" },
];

/** Every order on the platform, newest first, with status filter and order-number search. */
const OrdersPage = () => {
  const { can } = useAdmin();
  const [status, setStatus] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const orders = useQuery({
    queryKey: ["admin-orders", status, search, page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ orders: OrderRow[]; hasMore: boolean }>("/order/api/admin/orders", {
          params: { page, ...(status ? { status } : {}), ...(search ? { q: search } : {}) },
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled: can("view_orders"),
  });

  if (!can("view_orders")) return <p className="text-slate-300">Your role does not include orders.</p>;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearch(searchDraft.trim());
    setPage(1);
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold">Orders</h1>
      <p className="mt-1 text-sm text-slate-400">Every order on the platform, newest first.</p>

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <form onSubmit={submitSearch} role="search" className="flex items-center gap-2">
          <label htmlFor="order-search" className="sr-only">Order number</label>
          <input
            id="order-search"
            placeholder="Order number, e.g. EB-000123"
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
        <label className="ml-auto text-sm">
          <span className="mr-2 text-slate-400">Show</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-white"
          >
            {STATUS_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>{filter.label}</option>
            ))}
          </select>
        </label>
      </div>

      <section aria-label="Orders" className="mt-4 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        {orders.isError ? (
          <p role="alert" className="p-4 text-red-400">{errorMessage(orders.error, "Orders could not be loaded.")}</p>
        ) : !orders.data ? (
          <div className="p-4"><Loader2 className="animate-spin text-slate-400" aria-label="Loading orders" /></div>
        ) : orders.data.orders.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">No orders match.</p>
        ) : (
          <table className={`w-full text-sm ${orders.isFetching ? "opacity-60" : ""}`}>
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">Order</th>
                <th scope="col" className="p-4 font-medium">Buyer</th>
                <th scope="col" className="p-4 font-medium">Placed</th>
                <th scope="col" className="p-4 font-medium">Status</th>
                <th scope="col" className="p-4 text-right font-medium">Total</th>
                <th scope="col" className="p-4"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {orders.data.orders.map((order) => {
                const status = ORDER_STATUS[order.status] ?? { text: order.status, style: "bg-slate-800 text-slate-300" };
                return (
                  <tr key={order.id} className="border-t border-slate-800 hover:bg-slate-800/50">
                    <td className="p-4 font-mono">
                      <Link href={`/dashboard/orders/${order.id}`} className="text-sky-400 hover:underline">
                        {order.orderNumber}
                      </Link>
                      <span className="block font-sans text-xs text-slate-500">
                        {order.shopCount} {order.shopCount === 1 ? "shop" : "shops"} ·{" "}
                        {order.paymentMethod === "online" ? "Paystack" : "Pay on delivery"}
                      </span>
                    </td>
                    <td className="p-4">
                      <span className="block">{order.buyerName}</span>
                      <span className="block text-xs text-slate-400">{order.buyerEmail}</span>
                    </td>
                    <td className="whitespace-nowrap p-4"><time dateTime={order.createdAt}>{formatDateTime(order.createdAt)}</time></td>
                    <td className="p-4"><span className={`rounded-full px-2 py-0.5 text-xs ${status.style}`}>{status.text}</span></td>
                    <td className="p-4 text-right">{money(order.total, order.currency)}</td>
                    <td className="p-4 text-right">
                      <Link href={`/dashboard/orders/${order.id}`} aria-label={`Open ${order.orderNumber}`} className="text-slate-400 hover:text-white">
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

      {orders.data && (page > 1 || orders.data.hasMore) && (
        <nav aria-label="Order pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || orders.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Newer</button>
          <span>Page {page}</span>
          <button type="button" disabled={!orders.data.hasMore || orders.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Older</button>
        </nav>
      )}
    </div>
  );
};

export default OrdersPage;
