"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import {
  errorMessage,
  formatDateTime,
  money,
  ORDER_STATUS,
  PAYMENT_STATUS,
  REFUND_REASON,
  SHOP_ORDER_STATUS,
} from "apps/admin-ui/src/shared/format";

interface OrderDetail {
  order: {
    id: string;
    orderNumber: string;
    status: string;
    paymentMethod: "online" | "cash_on_delivery";
    currency: string;
    subtotal: number;
    shipping: number;
    discount: number;
    total: number;
    discountCode: string | null;
    shippingAddress: { fullName: string; phoneNumber: string; line1: string; line2: string | null; city: string; state: string };
    createdAt: string;
    paidAt: string | null;
    cancelledAt: string | null;
    shopOrders: {
      id: string;
      shopId: string;
      shopName: string;
      status: string;
      total: number;
      commission: number;
      commissionPercent: number;
      sellerPayout: number;
      items: { id: string; title: string; quantity: number; lineTotal: number }[];
      statusHistory: { status: string; at: string }[];
    }[];
  };
  buyer: { id: string; name: string; email: string };
  payments: {
    id: string;
    reference: string;
    amount: number;
    currency: string;
    status: string;
    failureReason: string | null;
    requiresRefund: boolean;
    refundedAt: string | null;
    refundNote: string | null;
    /** Set on an amount mismatch: what Paystack actually received. */
    received: number | null;
    receivedCurrency: string | null;
    createdAt: string;
  }[];
}

const card = "rounded-lg border border-slate-800 bg-slate-900 p-5";

/** One order in full: buyer, delivery address, each shop's part and every payment attempt. */
const OrderDetailPage = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const { can } = useAdmin();
  const detail = useQuery({
    queryKey: ["admin-order", orderId],
    queryFn: async () => (await axiosInstance.get<OrderDetail>(`/order/api/admin/orders/${orderId}`)).data,
    enabled: can("view_orders"),
    retry: (count, error) => (error as { response?: { status?: number } }).response?.status !== 404 && count < 2,
  });

  if (!can("view_orders")) return <p className="text-slate-300">Your role does not include orders.</p>;

  const back = (
    <Link href="/dashboard/orders" className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white">
      <ArrowLeft size={15} aria-hidden="true" /> All orders
    </Link>
  );
  if (detail.isError) {
    return <div>{back}<p role="alert" className="mt-4 text-red-400">{errorMessage(detail.error, "This order could not be loaded.")}</p></div>;
  }
  if (!detail.data) return <div>{back}<Loader2 className="mt-4 animate-spin text-slate-400" aria-label="Loading order" /></div>;

  const { order, buyer, payments } = detail.data;
  const status = ORDER_STATUS[order.status] ?? { text: order.status, style: "bg-slate-800 text-slate-300" };
  const m = (amount: number) => money(amount, order.currency);

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-semibold">{order.orderNumber}</h1>
        <span className={`rounded-full px-2 py-0.5 text-xs ${status.style}`}>{status.text}</span>
        <span className="text-sm text-slate-400">
          Placed {formatDateTime(order.createdAt)} · {order.paymentMethod === "online" ? "Paystack" : "Pay on delivery"}
        </span>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="buyer-heading" className={card}>
          <h2 id="buyer-heading" className="font-semibold">Buyer</h2>
          <p className="mt-2">{buyer.name}</p>
          <p className="text-sm text-slate-400">{buyer.email}</p>
        </section>
        <section aria-labelledby="address-heading" className={card}>
          <h2 id="address-heading" className="font-semibold">Delivery address</h2>
          <address className="mt-2 text-sm not-italic text-slate-300">
            {order.shippingAddress.fullName}<br />
            {order.shippingAddress.line1}{order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ""}<br />
            {order.shippingAddress.city}, {order.shippingAddress.state}<br />
            {order.shippingAddress.phoneNumber}
          </address>
        </section>
        <section aria-labelledby="totals-heading" className={card}>
          <h2 id="totals-heading" className="font-semibold">Totals</h2>
          <dl className="mt-2 grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-slate-400">Goods</dt><dd className="text-right">{m(order.subtotal)}</dd>
            <dt className="text-slate-400">Shipping</dt><dd className="text-right">{m(order.shipping)}</dd>
            {order.discount > 0 && (
              <><dt className="text-slate-400">Discount{order.discountCode ? ` (${order.discountCode})` : ""}</dt><dd className="text-right">−{m(order.discount)}</dd></>
            )}
            <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{m(order.total)}</dd>
          </dl>
        </section>
      </div>

      {order.shopOrders.map((shopOrder) => (
        <section key={shopOrder.id} aria-label={shopOrder.shopName} className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{shopOrder.shopName}</h2>
            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs">{SHOP_ORDER_STATUS[shopOrder.status] ?? shopOrder.status}</span>
          </div>
          <ul className="mt-3 divide-y divide-slate-800 text-sm">
            {shopOrder.items.map((item) => (
              <li key={item.id} className="flex justify-between py-2">
                <span>{item.title} × {item.quantity}</span>
                <span>{m(item.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <div><dt className="text-slate-400">Shop total</dt><dd>{m(shopOrder.total)}</dd></div>
            <div><dt className="text-slate-400">Commission ({shopOrder.commissionPercent}%)</dt><dd>{m(shopOrder.commission)}</dd></div>
            <div><dt className="text-slate-400">Seller payout</dt><dd>{m(shopOrder.sellerPayout)}</dd></div>
          </dl>
          <h3 className="mt-4 text-sm font-semibold text-slate-300">Status history</h3>
          <ol className="mt-1 space-y-0.5 text-sm text-slate-400">
            {shopOrder.statusHistory.map((event, index) => (
              <li key={`${event.status}-${index}`}>
                {SHOP_ORDER_STATUS[event.status] ?? event.status} · <time dateTime={event.at}>{formatDateTime(event.at)}</time>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <section aria-labelledby="payments-heading" className={card}>
        <h2 id="payments-heading" className="font-semibold">Payment attempts</h2>
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">
            {order.paymentMethod === "online" ? "The buyer has not started a payment." : "Paid on delivery; no online payment."}
          </p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="py-2 font-medium">Reference</th>
                <th scope="col" className="py-2 font-medium">Started</th>
                <th scope="col" className="py-2 font-medium">Result</th>
                <th scope="col" className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id} className="border-t border-slate-800 align-top">
                  <td className="py-2 font-mono text-xs">{payment.reference}</td>
                  <td className="py-2">{formatDateTime(payment.createdAt)}</td>
                  <td className="py-2">
                    {/* Money was taken even though the order was not paid by it. */}
                    {payment.requiresRefund
                      ? payment.refundedAt
                        ? "Payment taken, refunded"
                        : "Payment taken, refund owed"
                      : PAYMENT_STATUS[payment.status] ?? payment.status}
                    {payment.requiresRefund && (
                      <span className="block text-xs text-amber-300">
                        {REFUND_REASON[payment.failureReason ?? ""] ?? payment.failureReason}
                        {payment.refundedAt && ` · refunded ${formatDateTime(payment.refundedAt)}`}
                        {payment.refundNote && ` · ${payment.refundNote}`}
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {money(payment.amount, payment.currency)}
                    {payment.received !== null && payment.receivedCurrency && (
                      <span className="block text-xs text-amber-300">
                        received {money(payment.received, payment.receivedCurrency)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};

export default OrderDetailPage;
