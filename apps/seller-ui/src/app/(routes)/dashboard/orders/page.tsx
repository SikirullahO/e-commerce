"use client";

import Link from "next/link";
import React, { useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

type OrderStatus =
  | "processing"
  | "packed"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

interface SellerOrder {
  id: string;
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethod: "online" | "cash_on_delivery";
  currency: string;
  subtotal: number;
  shipping: number;
  total: number;
  commission: number;
  payout: number;
  createdAt: string;
  shippingAddress: {
    fullName: string;
    phoneNumber: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
  } | null;
  items: {
    id: string;
    title: string;
    quantity: number;
    lineTotal: number;
    selectedOptions: { color: string | null; size: string | null };
  }[];
}

const TABS: { label: string; status?: OrderStatus }[] = [
  { label: "All" },
  { label: "To pack", status: "processing" },
  { label: "Packed", status: "packed" },
  { label: "Shipped", status: "shipped" },
  { label: "Out for delivery", status: "out_for_delivery" },
  { label: "Delivered", status: "delivered" },
  { label: "Cancelled", status: "cancelled" },
];

const STATUS_TEXT: Record<OrderStatus, string> = {
  processing: "To pack",
  packed: "Packed",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const NEXT_STEP: Partial<
  Record<OrderStatus, { to: OrderStatus; label: string }>
> = {
  processing: { to: "packed", label: "Mark as packed" },
  packed: { to: "shipped", label: "Mark as shipped" },
  shipped: { to: "out_for_delivery", label: "Mark as out for delivery" },
  out_for_delivery: { to: "delivered", label: "Mark as delivered" },
};

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(
    amount,
  );

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));

const errorMessage = (error: unknown, fallback: string) =>
  (error as { response?: { data?: { message?: string } } })?.response?.data
    ?.message || fallback;

const OrdersPage = () => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<OrderStatus | undefined>();
  const [expanded, setExpanded] = useState<string | null>(null);

  const orders = useQuery({
    queryKey: ["seller-orders", status ?? "all"],
    queryFn: async () => {
      const res = await axiosInstance.get<{ orders: SellerOrder[] }>(
        "/order/api/seller/orders",
        {
          params: status ? { status } : {},
        },
      );
      return res.data.orders;
    },
  });

  const advance = useMutation({
    mutationFn: async ({ id, to }: { id: string; to: OrderStatus }) =>
      (
        await axiosInstance.post(`/order/api/seller/orders/${id}/status`, {
          status: to,
        })
      ).data,
    onSuccess: (_data, { to }) => {
      toast.success(`Marked as ${STATUS_TEXT[to].toLowerCase()}.`);
      queryClient.invalidateQueries({ queryKey: ["seller-orders"] });
      queryClient.invalidateQueries({ queryKey: ["seller-stats"] });
    },
    onError: (error) =>
      toast.error(errorMessage(error, "The order could not be updated.")),
  });

  return (
    <div className="w-full min-h-screen p-8 text-white">
      <h2 className="text-2xl font-semibold mb-2">Orders</h2>
      <nav aria-label="Breadcrumb" className="flex items-center mb-6 text-sm">
        <Link href="/dashboard" className="text-[#80Deea]">
          Dashboard
        </Link>
        <ChevronRight size={18} className="opacity-80" aria-hidden />
        <span>Orders</span>
      </nav>

      <div
        role="tablist"
        aria-label="Filter orders"
        className="flex gap-2 mb-6 flex-wrap"
      >
        {TABS.map((tab) => (
          <button
            key={tab.label}
            type="button"
            role="tab"
            aria-selected={status === tab.status}
            onClick={() => setStatus(tab.status)}
            className={`px-4 py-2 rounded-md text-sm ${
              status === tab.status
                ? "bg-blue-600"
                : "bg-gray-800 hover:bg-gray-700"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {orders.isLoading ? (
        <Loader2 className="animate-spin" aria-label="Loading orders" />
      ) : orders.isError ? (
        <p role="alert" className="text-red-400">
          {errorMessage(orders.error, "Orders could not be loaded.")}
        </p>
      ) : orders.data?.length === 0 ? (
        <p className="text-gray-400">No orders here yet.</p>
      ) : (
        <div className="bg-gray-900 rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-400">
              <tr>
                <th scope="col" className="p-3">
                  <span className="sr-only">Details</span>
                </th>
                <th scope="col" className="p-3">
                  Order
                </th>
                <th scope="col" className="p-3">
                  Placed
                </th>
                <th scope="col" className="p-3">
                  Payment
                </th>
                <th scope="col" className="p-3">
                  Total
                </th>
                <th scope="col" className="p-3">
                  Your payout
                </th>
                <th scope="col" className="p-3">
                  Status
                </th>
                <th scope="col" className="p-3">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.data?.map((order) => {
                const next = NEXT_STEP[order.status];
                const isOpen = expanded === order.id;
                return (
                  <React.Fragment key={order.id}>
                    <tr className="border-t border-gray-800">
                      <td className="p-3">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={`order-${order.id}`}
                          aria-label={`Show details for ${order.orderNumber}`}
                          onClick={() => setExpanded(isOpen ? null : order.id)}
                        >
                          {isOpen ? (
                            <ChevronDown size={18} />
                          ) : (
                            <ChevronRight size={18} />
                          )}
                        </button>
                      </td>
                      <td className="p-3 font-medium">{order.orderNumber}</td>
                      <td className="p-3">{formatDate(order.createdAt)}</td>
                      <td className="p-3">
                        {order.paymentMethod === "online"
                          ? "Paid online"
                          : "Pay on delivery"}
                      </td>
                      <td className="p-3">
                        {money(order.total, order.currency)}
                      </td>
                      <td className="p-3">
                        {money(order.payout, order.currency)}
                      </td>
                      <td className="p-3">{STATUS_TEXT[order.status]}</td>
                      <td className="p-3">
                        {next && (
                          <button
                            type="button"
                            disabled={advance.isPending}
                            onClick={() =>
                              advance.mutate({ id: order.id, to: next.to })
                            }
                            className="px-3 py-1 bg-blue-600 rounded disabled:opacity-60"
                          >
                            {next.label}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr id={`order-${order.id}`} className="bg-gray-950">
                        <td colSpan={8} className="p-4">
                          <div className="grid md:grid-cols-2 gap-6">
                            <div>
                              <h3 className="font-semibold mb-2">Items</h3>
                              <ul className="space-y-1">
                                {order.items.map((item) => (
                                  <li
                                    key={item.id}
                                    className="flex justify-between gap-4"
                                  >
                                    <span>
                                      {item.title} × {item.quantity}
                                      {(item.selectedOptions.size ||
                                        item.selectedOptions.color) && (
                                        <span className="text-gray-400">
                                          {" "}
                                          (
                                          {[
                                            item.selectedOptions.size,
                                            item.selectedOptions.color,
                                          ]
                                            .filter(Boolean)
                                            .join(", ")}
                                          )
                                        </span>
                                      )}
                                    </span>
                                    <span>
                                      {money(item.lineTotal, order.currency)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              <p className="text-gray-400 mt-2">
                                Commission:{" "}
                                {money(order.commission, order.currency)}
                              </p>
                            </div>
                            <div>
                              <h3 className="font-semibold mb-2">Deliver to</h3>
                              {order.shippingAddress ? (
                                <address className="not-italic text-gray-300">
                                  {order.shippingAddress.fullName}
                                  <br />
                                  {order.shippingAddress.line1}
                                  {order.shippingAddress.line2
                                    ? `, ${order.shippingAddress.line2}`
                                    : ""}
                                  <br />
                                  {order.shippingAddress.city},{" "}
                                  {order.shippingAddress.state}
                                  <br />
                                  {order.shippingAddress.phoneNumber}
                                </address>
                              ) : (
                                <p className="text-gray-400">
                                  Not available for this order.
                                </p>
                              )}
                              {order.status !== "cancelled" && (
                                <Link
                                  href={`/dashboard/inbox?orderId=${order.orderId}&about=${encodeURIComponent(`order ${order.orderNumber}`)}`}
                                  className="mt-3 inline-flex items-center gap-1 text-sky-400 hover:underline"
                                >
                                  Message buyer
                                </Link>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default OrdersPage;
