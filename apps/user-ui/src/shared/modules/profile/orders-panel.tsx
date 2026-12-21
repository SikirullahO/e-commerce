"use client";

import Link from "next/link";
import React, { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchOrderCounts, fetchOrders } from "apps/user-ui/src/api/commerce";
import { formatMoney } from "apps/user-ui/src/utils/money";
import {
  formatOrderDate,
  ORDER_STATUS_TEXT,
  SHOP_ORDER_STATUS_TEXT,
} from "apps/user-ui/src/shared/modules/orders/order-status";

// The orders API returns 10 per page by default.
const PAGE_SIZE = 10;

/** The buyer's orders, newest first, each linking to its tracking page. */
const OrdersPanel = () => {
  const [page, setPage] = useState(1);
  const orders = useQuery({
    queryKey: ["orders", page],
    queryFn: () => fetchOrders(page),
    placeholderData: keepPreviousData,
  });
  // The total matches the list exactly, so it decides how many pages there are.
  const counts = useQuery({ queryKey: ["order-counts"], queryFn: fetchOrderCounts });
  const totalPages = counts.data ? Math.max(Math.ceil(counts.data.total / PAGE_SIZE), 1) : null;
  const hasNext = totalPages !== null && page < totalPages;

  return (
    <section aria-labelledby="orders-heading">
      <h2 id="orders-heading" className="text-lg font-semibold mb-4">
        My orders
      </h2>
      {orders.isLoading ? (
        <Loader2 className="animate-spin" aria-label="Loading orders" />
      ) : orders.isError ? (
        <p role="alert" className="text-red-600 text-sm">
          Your orders could not be loaded. Please refresh the page.
        </p>
      ) : orders.data?.length === 0 ? (
        page === 1 ? (
          <p className="text-gray-600 text-sm">
            You have not placed any orders yet.{" "}
            <Link href="/products" className="text-brand underline">
              Start shopping
            </Link>
          </p>
        ) : (
          <p className="text-gray-600 text-sm">
            No more orders.{" "}
            <button type="button" onClick={() => setPage(1)} className="text-brand underline">
              Back to the first page
            </button>
          </p>
        )
      ) : (
        <>
          <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
            {orders.data?.map((order) => {
              const shopStatuses = [
                ...new Set(order.shopOrders.map((s) => SHOP_ORDER_STATUS_TEXT[s.status])),
              ];
              return (
                <li key={order.id}>
                  <Link
                    href={`/orders/${order.id}`}
                    className="flex items-center gap-4 p-4 hover:bg-gray-50"
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block font-medium">{order.orderNumber}</span>
                      <span className="block text-sm text-gray-500">
                        {formatOrderDate(order.createdAt)} · {ORDER_STATUS_TEXT[order.status]}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block font-medium">
                        {formatMoney(order.total, order.currency)}
                      </span>
                      <span className="block text-sm text-gray-500">{shopStatuses.join(", ")}</span>
                    </span>
                    <ChevronRight size={18} className="text-gray-400" aria-hidden="true" />
                    <span className="sr-only">Track this order</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {(page > 1 || hasNext) && (
            <nav aria-label="Order pages" className="mt-4 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={page <= 1 || orders.isFetching}
                onClick={() => setPage((current) => current - 1)}
                className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-sm">
                Page {page}
                {totalPages !== null && ` of ${totalPages}`}
              </span>
              <button
                type="button"
                disabled={!hasNext || orders.isFetching}
                onClick={() => setPage((current) => current + 1)}
                className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
};

export default OrdersPanel;
