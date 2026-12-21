"use client";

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
import OrderTimeline from "apps/user-ui/src/shared/modules/orders/order-timeline";
import ProductImage from "apps/user-ui/src/shared/components/product-image";
import { colorName } from "apps/user-ui/src/utils/colors";
import MessageSellerLink from "apps/user-ui/src/shared/modules/chat/message-seller-link";
import OrderHelp, { useOrderCases } from "apps/user-ui/src/shared/modules/orders/order-help";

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
    // A missing order will not appear on a retry; other failures might pass.
    retry: (count, error) =>
      (error as { response?: { status?: number } }).response?.status !== 404 && count < 2,
  });

  const cases = useOrderCases(orderId, Boolean(user && orderId));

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
      queryClient.invalidateQueries({ queryKey: ["order-counts"] });
    },
    onError: (err) =>
      setError(apiErrorMessage(err, "The order could not be cancelled.")),
  });

  // Keep the spinner while the session loads or a sign-in redirect is pending.
  if (order.isLoading || userLoading || !user) {
    return <Loader2 className="animate-spin m-10" aria-label="Loading order" />;
  }
  const loadStatus = (order.error as { response?: { status?: number } } | null)?.response?.status;
  if (order.isError && loadStatus !== 404 && loadStatus !== 400) {
    return (
      <p role="alert" className="m-10 text-red-600">
        This order could not be loaded.{" "}
        <button type="button" onClick={() => order.refetch()} className="underline">
          Try again
        </button>
      </p>
    );
  }
  if (!order.data) {
    return (
      <p role="alert" className="m-10 text-red-600">
        Order not found.{" "}
        <Link href="/profile?tab=orders" className="underline">
          Back to my orders
        </Link>
      </p>
    );
  }

  const o = order.data;
  const money = (amount: number) => formatMoney(amount, o.currency);
  const busy = pay.isPending || cancel.isPending;

  return (
    <div className="w-full bg-[#f5f5f5]">
      <div className="md:w-[70%] w-[95%] mx-auto min-h-screen py-10 space-y-6">
        <nav aria-label="Breadcrumb" className="text-sm text-gray-600">
          <Link href="/profile" className="hover:underline">
            My account
          </Link>
          <span aria-hidden="true"> / </span>
          <Link href="/profile?tab=orders" className="hover:underline">
            My orders
          </Link>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{o.orderNumber}</span>
        </nav>

        {searchParams.get("placed") && (
          <p role="status" className="p-3 bg-green-50 text-green-800 rounded-lg">
            Thank you! Your order has been placed.
          </p>
        )}
        {error && (
          <p role="alert" className="p-3 bg-red-50 text-red-700 rounded-lg">
            {error}
          </p>
        )}

        <header className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 flex flex-wrap justify-between gap-4">
          <div>
            <h1 className="font-Poppins text-2xl font-semibold">Order {o.orderNumber}</h1>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-gray-500">Placed</dt>
              <dd>{formatOrderDate(o.createdAt)}</dd>
              <dt className="text-gray-500">Payment</dt>
              <dd className={o.status === "paid" ? "font-medium text-green-700" : "font-medium"}>
                {ORDER_STATUS_TEXT[o.status]}
              </dd>
              <dt className="text-gray-500">Total</dt>
              <dd className="font-medium">{money(o.total)}</dd>
            </dl>
            {canPay(o) && o.reservedUntil && (
              <p className="mt-2 text-sm text-gray-600">
                Please pay by {formatOrderDate(o.reservedUntil)}, after which the items are
                released.
              </p>
            )}
          </div>
          <div className="flex gap-3 items-start">
            {canPay(o) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => pay.mutate()}
                className="px-5 py-2 bg-brand hover:bg-brand-dark text-white rounded-lg disabled:opacity-60"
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
                className="px-5 py-2 border border-red-600 text-red-600 rounded-lg disabled:opacity-60"
              >
                {cancel.isPending ? "Cancelling..." : "Cancel order"}
              </button>
            )}
          </div>
        </header>

        {o.shopOrders.map((shopOrder) => (
          <section
            key={shopOrder.id}
            aria-labelledby={`shop-${shopOrder.id}`}
            className="bg-white rounded-xl border border-gray-100 shadow-sm p-5"
          >
            <div className="flex flex-wrap justify-between gap-2 mb-5">
              <h2 id={`shop-${shopOrder.id}`} className="font-semibold">
                <Link href={`/shop/${shopOrder.shopId}`} className="hover:underline">
                  {shopOrder.shopName}
                </Link>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm rounded-full bg-gray-100 px-3 py-0.5">
                  {SHOP_ORDER_STATUS_TEXT[shopOrder.status]}
                </span>
                <MessageSellerLink
                  shopId={shopOrder.shopId}
                  orderId={o.id}
                  about={`order ${o.orderNumber}`}
                  className="inline-flex items-center gap-1 text-sm text-brand hover:underline"
                >
                  Message seller
                </MessageSellerLink>
              </div>
            </div>

            {o.status !== "expired" && o.status !== "pending_payment" && (
              <div className="mb-6">
                <OrderTimeline shopOrder={shopOrder} orderedAt={o.createdAt} />
              </div>
            )}

            <h3 className="text-sm font-semibold text-gray-700 mb-2">Items</h3>
            <ul className="divide-y divide-gray-100">
              {shopOrder.items.map((item) => (
                <li key={item.id} className="flex gap-4 items-center py-3">
                  <ProductImage
                    src={item.image}
                    alt={item.title}
                    className="w-14 h-14 rounded-lg object-cover"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium">{item.title}</span>
                    <span className="block text-sm text-gray-500">
                      Quantity: {item.quantity}
                      {item.selectedOptions.size && ` · Size: ${item.selectedOptions.size}`}
                      {item.selectedOptions.color && ` · Colour: ${colorName(item.selectedOptions.color)}`}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-medium">{money(item.lineTotal)}</span>
                    {shopOrder.status === "delivered" && item.productAvailable && (
                      <Link
                        href={`/product/${item.slug}#reviews`}
                        className="text-sm text-brand hover:underline"
                      >
                        Write a review
                      </Link>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="text-gray-600">Shipping: {money(shopOrder.shipping)}</p>
              {shopOrder.status === "delivered" && (
                <Link href={`/shop/${shopOrder.shopId}#reviews`} className="text-brand hover:underline">
                  Review this shop
                </Link>
              )}
            </div>
            {(o.status === "paid" || o.status === "confirmed") && cases.data && (
              <OrderHelp order={o} shopOrder={shopOrder} cases={cases.data.cases} policy={cases.data.policy} />
            )}
          </section>
        ))}

        <section className="grid md:grid-cols-2 gap-6 bg-white rounded-xl border border-gray-100 shadow-sm p-5">
          <div>
            <h2 className="font-semibold mb-2">Delivery address</h2>
            <address className="not-italic text-gray-700 text-sm">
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
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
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
            <dt className="font-semibold text-base">Total</dt>
            <dd className="text-right font-semibold text-base">{money(o.total)}</dd>
          </dl>
        </section>
      </div>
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
