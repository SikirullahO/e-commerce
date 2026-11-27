"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  apiErrorMessage,
  cancelOrder,
  fetchOrder,
  startPayment,
} from "apps/user-ui/src/api/commerce";
import useUser from "apps/user-ui/src/hooks/useUser";
import { formatMoney } from "apps/user-ui/src/utils/money";
import {
  canCancel,
  canPay,
  formatOrderDate,
  ORDER_STATUS_TEXT,
  SHOP_ORDER_STATUS_TEXT,
} from "apps/user-ui/src/shared/modules/orders/order-status";

const OrderDetails = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isLoading: userLoading } = useUser();
  const [error, setError] = useState<string | null>(
    searchParams.get("payment_error"),
  );

  useEffect(() => {
    if (!userLoading && !user) router.replace("/login");
  }, [user, userLoading, router]);

  const order = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => fetchOrder(orderId),
    enabled: Boolean(user && orderId),
  });

  const pay = useMutation({
    mutationFn: () => startPayment(orderId),
    onMutate: () => setError(null),
    onSuccess: ({ authorizationUrl }) =>
      window.location.assign(authorizationUrl),
    onError: (err) =>
      setError(apiErrorMessage(err, "Payment could not be started.")),
  });

  const cancel = useMutation({
    mutationFn: () => cancelOrder(orderId),
    onMutate: () => setError(null),
    onSuccess: (updated) => {
      queryClient.setQueryData(["order", orderId], updated);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err) =>
      setError(apiErrorMessage(err, "The order could not be cancelled.")),
  });

  if (order.isLoading || userLoading) {
    return <Loader2 className="animate-spin m-10" aria-label="Loading order" />;
  }
  if (!order.data) {
    return (
      <p role="alert" className="m-10 text-red-600">
        Order not found.{" "}
        <Link href="/orders" className="underline">
          Back to my orders
        </Link>
      </p>
    );
  }

  const o = order.data;
  const money = (amount: number) => formatMoney(amount, o.currency);
  const busy = pay.isPending || cancel.isPending;

  return (
    <div className="md:w-[80%] w-[95%] mx-auto min-h-screen py-10 space-y-6">
      <Link href="/orders" className="text-blue-600 underline">
        ← My orders
      </Link>

      {searchParams.get("placed") && (
        <p role="status" className="p-3 bg-green-50 text-green-800 rounded">
          Thank you! Your order has been placed.
        </p>
      )}
      {error && (
        <p role="alert" className="p-3 bg-red-50 text-red-700 rounded">
          {error}
        </p>
      )}

      <header className="flex flex-wrap justify-between gap-4">
        <div>
          <h1 className="text-3xl font-medium">Order {o.orderNumber}</h1>
          <p className="text-gray-600">Placed {formatOrderDate(o.createdAt)}</p>
          <p className="font-medium mt-1">{ORDER_STATUS_TEXT[o.status]}</p>
          {canPay(o) && o.reservedUntil && (
            <p className="text-sm text-gray-600">
              Please pay by {formatOrderDate(o.reservedUntil)}, after which the
              items are released.
            </p>
          )}
        </div>
        <div className="flex gap-3 items-start">
          {canPay(o) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => pay.mutate()}
              className="px-5 py-2 bg-[#010f1c] text-white rounded disabled:opacity-60"
            >
              {pay.isPending ? "Redirecting..." : "Pay now"}
            </button>
          )}
          {canCancel(o) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Cancel this order?")) cancel.mutate();
              }}
              className="px-5 py-2 border border-red-600 text-red-600 rounded disabled:opacity-60"
            >
              {cancel.isPending ? "Cancelling..." : "Cancel order"}
            </button>
          )}
        </div>
      </header>

      {o.shopOrders.map((shopOrder) => (
        <section
          key={shopOrder.id}
          className="border rounded p-4"
          aria-label={shopOrder.shopName}
        >
          <div className="flex justify-between mb-3">
            <h2 className="font-semibold">{shopOrder.shopName}</h2>
            <span className="text-sm">
              {SHOP_ORDER_STATUS_TEXT[shopOrder.status]}
            </span>
          </div>
          <ul className="space-y-3">
            {shopOrder.items.map((item) => (
              <li key={item.id} className="flex gap-4 items-center">
                {item.image ? (
                  <Image
                    src={item.image}
                    alt={item.title}
                    width={56}
                    height={56}
                    className="rounded"
                  />
                ) : (
                  <div className="w-14 h-14 rounded bg-gray-100" />
                )}
                <span className="flex-1">
                  {item.title} × {item.quantity}
                  {(item.selectedOptions.size ||
                    item.selectedOptions.color) && (
                    <span className="block text-sm text-gray-500">
                      {[item.selectedOptions.size, item.selectedOptions.color]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <span>{money(item.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600 mt-3">
            Shipping: {money(shopOrder.shipping)}
          </p>
        </section>
      ))}

      <section className="grid md:grid-cols-2 gap-6">
        <div>
          <h2 className="font-semibold mb-2">Delivery address</h2>
          <address className="not-italic text-gray-700">
            {o.shippingAddress.fullName}
            <br />
            {o.shippingAddress.line1}
            {o.shippingAddress.line2 ? `, ${o.shippingAddress.line2}` : ""}
            <br />
            {o.shippingAddress.city}, {o.shippingAddress.state}
            <br />
            {o.shippingAddress.phoneNumber}
          </address>
        </div>
        <dl className="grid grid-cols-2 gap-y-1">
          <dt>Subtotal</dt>
          <dd className="text-right">{money(o.subtotal)}</dd>
          <dt>Shipping</dt>
          <dd className="text-right">{money(o.shipping)}</dd>
          {o.discount > 0 && (
            <>
              <dt>Discount{o.discountCode ? ` (${o.discountCode})` : ""}</dt>
              <dd className="text-right">−{money(o.discount)}</dd>
            </>
          )}
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold">{money(o.total)}</dd>
        </dl>
      </section>
    </div>
  );
};

const OrderPage = () => (
  <Suspense
    fallback={
      <Loader2 className="animate-spin m-10" aria-label="Loading order" />
    }
  >
    <OrderDetails />
  </Suspense>
);

export default OrderPage;
