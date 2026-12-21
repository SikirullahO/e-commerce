"use client";

import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Loader2 } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

type Settlement = "cash_on_delivery" | "paystack_split" | "paid_out" | "awaiting_delivery" | "on_hold" | "due";

interface Summary {
  currency: string;
  paidOut: number;
  paidBySplit: number;
  due: number;
  onHold: number;
  awaitingDelivery: number;
  cashCollected: number;
  cashCommission: number;
}

interface Transaction {
  shopOrderId: string;
  orderNumber: string;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  status: string;
  total: number;
  commission: number;
  payout: number;
  /** Refunded to the buyer after a return or dispute (taken from your share). */
  refunded: number;
  createdAt: string;
  deliveredAt: string | null;
  settlement: Settlement;
  payoutReference: string | null;
  paidAt: string | null;
}

interface Payout {
  id: string;
  currency: string;
  amount: number;
  reference: string;
  note: string | null;
  bankName: string;
  accountNumberLast4: string;
  paidAt: string;
  orderNumbers: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const money = (amount: number, currency = "NGN") =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(iso));
const errorText = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

/** How (and when) an order's share reaches the seller, in plain words. */
const settlementText = (t: Transaction, holdDays: number): { text: string; style: string } => {
  switch (t.settlement) {
    case "cash_on_delivery":
      return t.status === "delivered"
        ? { text: `Cash on delivery: you collected ${money(t.total, t.currency)}`, style: "text-slate-300" }
        : { text: `Cash on delivery: collect ${money(t.total, t.currency)} when you deliver`, style: "text-slate-400" };
    case "paystack_split":
      return { text: "Paid to your bank by Paystack", style: "text-emerald-400" };
    case "paid_out":
      return {
        text: `Paid by Ebuy${t.paidAt ? ` on ${formatDate(t.paidAt)}` : ""} · ref ${t.payoutReference}`,
        style: "text-emerald-400",
      };
    case "awaiting_delivery":
      return { text: "Paid by Ebuy after delivery", style: "text-slate-400" };
    case "on_hold":
      return {
        text: t.deliveredAt
          ? `Due from Ebuy on ${formatDate(new Date(new Date(t.deliveredAt).getTime() + holdDays * DAY_MS).toISOString())}`
          : "On hold",
        style: "text-amber-300",
      };
    case "due":
      return { text: "Due from Ebuy now", style: "text-sky-300" };
  }
};

const Figure = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
    <dt className="text-sm text-slate-400">{label}</dt>
    <dd className="mt-1 text-xl font-semibold text-white">{value}</dd>
    {hint && <dd className="mt-1 text-xs text-slate-500">{hint}</dd>}
  </div>
);

/** The seller's earnings: totals, how each order is paid, and the transfers received from Ebuy. */
const Earnings = () => {
  const [page, setPage] = useState(1);
  const [payoutPage, setPayoutPage] = useState(1);
  const earnings = useQuery({
    queryKey: ["seller-earnings", page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ summary: Summary[]; transactions: Transaction[]; holdDays: number; hasMore: boolean }>(
          "/order/api/seller/earnings",
          { params: { page } },
        )
      ).data,
    placeholderData: keepPreviousData,
  });
  const payouts = useQuery({
    queryKey: ["seller-payouts", payoutPage],
    queryFn: async () =>
      (
        await axiosInstance.get<{ payouts: Payout[]; hasMore: boolean }>("/order/api/seller/payouts", {
          params: { page: payoutPage },
        })
      ).data,
    placeholderData: keepPreviousData,
  });

  if (earnings.isError) {
    return <p role="alert" className="text-red-400">{errorText(earnings.error, "Your earnings could not be loaded.")}</p>;
  }
  if (!earnings.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading earnings" />;
  const { summary, transactions, holdDays, hasMore } = earnings.data;

  return (
    <div className="space-y-8">
      {summary.length === 0 ? (
        <p className="text-sm text-slate-400">No paid orders yet. Your earnings will appear here.</p>
      ) : (
        summary.map((s) => (
          <dl key={s.currency} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Figure label="Paid to you by Paystack" value={money(s.paidBySplit, s.currency)} />
            <Figure label="Paid to you by Ebuy" value={money(s.paidOut, s.currency)} />
            <Figure label="Due from Ebuy now" value={money(s.due, s.currency)} hint="Sent by bank transfer; you are notified." />
            <Figure label="On hold" value={money(s.onHold, s.currency)} hint={`Due ${holdDays} days after delivery.`} />
            <Figure label="Waiting for delivery" value={money(s.awaitingDelivery, s.currency)} />
            <Figure
              label="Cash collected on delivery"
              value={money(s.cashCollected, s.currency)}
              hint={`Includes Ebuy's commission of ${money(s.cashCommission, s.currency)}.`}
            />
          </dl>
        ))
      )}

      <section aria-labelledby="transactions-heading">
        <h2 id="transactions-heading" className="text-lg font-semibold text-white">Orders</h2>
        <p className="text-sm text-slate-400">Your share is the order total less Ebuy&apos;s commission on goods.</p>
        {transactions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">No orders yet.</p>
        ) : (
          <div className={`mt-3 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900 ${earnings.isFetching ? "opacity-60" : ""}`}>
            <table className="w-full text-sm text-slate-200">
              <thead className="text-left text-slate-400">
                <tr>
                  <th scope="col" className="p-3 font-medium">Order</th>
                  <th scope="col" className="p-3 text-right font-medium">Total</th>
                  <th scope="col" className="p-3 text-right font-medium">Commission</th>
                  <th scope="col" className="p-3 text-right font-medium">Your share</th>
                  <th scope="col" className="p-3 font-medium">How you are paid</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => {
                  const how = settlementText(t, holdDays);
                  return (
                    <tr key={t.shopOrderId} className="border-t border-slate-800">
                      <td className="p-3">
                        <span className="font-mono">{t.orderNumber}</span>
                        <span className="block text-xs text-slate-500">{formatDate(t.createdAt)}</span>
                      </td>
                      <td className="p-3 text-right">{money(t.total, t.currency)}</td>
                      <td className="p-3 text-right">−{money(t.commission, t.currency)}</td>
                      <td className="p-3 text-right font-medium">
                        {money(t.payout, t.currency)}
                        {t.refunded > 0 && (
                          <span className="block text-xs font-normal text-amber-300">after {money(t.refunded, t.currency)} refund</span>
                        )}
                      </td>
                      <td className={`p-3 ${how.style}`}>{how.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(page > 1 || hasMore) && (
          <nav aria-label="Order pages" className="mt-3 flex items-center gap-3 text-sm text-slate-300">
            <button type="button" disabled={page <= 1 || earnings.isFetching} onClick={() => setPage((p) => p - 1)}
              className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Newer</button>
            <span>Page {page}</span>
            <button type="button" disabled={!hasMore || earnings.isFetching} onClick={() => setPage((p) => p + 1)}
              className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Older</button>
          </nav>
        )}
      </section>

      <section aria-labelledby="payouts-heading">
        <h2 id="payouts-heading" className="text-lg font-semibold text-white">Transfers from Ebuy</h2>
        {payouts.isError ? (
          <p role="alert" className="mt-2 text-sm text-red-400">{errorText(payouts.error, "Transfers could not be loaded.")}</p>
        ) : !payouts.data ? (
          <Loader2 className="mt-2 animate-spin text-slate-400" aria-label="Loading transfers" />
        ) : payouts.data.payouts.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">No transfers yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-900 text-sm text-slate-200">
            {payouts.data.payouts.map((payout) => (
              <li key={payout.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
                <div>
                  <p>{formatDate(payout.paidAt)} · to {payout.bankName} ···{payout.accountNumberLast4}</p>
                  <p className="text-xs text-slate-400">
                    Reference <span className="font-mono">{payout.reference}</span> · {payout.orderNumbers.join(", ")}
                  </p>
                  {payout.note && <p className="text-xs text-slate-500">{payout.note}</p>}
                </div>
                <p className="font-semibold">{money(payout.amount, payout.currency)}</p>
              </li>
            ))}
          </ul>
        )}
        {payouts.data && (payoutPage > 1 || payouts.data.hasMore) && (
          <nav aria-label="Transfer pages" className="mt-3 flex items-center gap-3 text-sm text-slate-300">
            <button type="button" disabled={payoutPage <= 1 || payouts.isFetching} onClick={() => setPayoutPage((p) => p - 1)}
              className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Newer</button>
            <span>Page {payoutPage}</span>
            <button type="button" disabled={!payouts.data.hasMore || payouts.isFetching} onClick={() => setPayoutPage((p) => p + 1)}
              className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Older</button>
          </nav>
        )}
      </section>
    </div>
  );
};

export default Earnings;
