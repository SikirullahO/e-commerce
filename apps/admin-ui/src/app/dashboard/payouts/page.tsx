"use client";

import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { currencyDigits, errorMessage, formatDateTime, money } from "apps/admin-ui/src/shared/format";

interface OwedSeller {
  sellerId: string;
  sellerName: string;
  sellerEmail: string;
  shopName: string;
  currency: string;
  due: number;
  dueOrders: number;
  onHold: number;
  onHoldOrders: number;
  oldestDueAt: string | null;
  bankName: string | null;
  accountName: string | null;
  accountNumberLast4: string | null;
}

interface OwedOrder {
  shopOrderId: string;
  orderNumber: string;
  currency: string;
  amount: number;
  deliveredAt: string | null;
  settlement: "due" | "on_hold";
}

interface Payout {
  id: string;
  sellerName: string;
  shopName: string | null;
  currency: string;
  amount: number;
  reference: string;
  note: string | null;
  bankName: string;
  accountNumberLast4: string;
  paidByEmail: string;
  paidAt: string;
  orderNumbers: string[];
}

const OWED_KEY = ["admin-payouts-owed"];
const HISTORY_KEY = ["admin-payouts"];
const DAY_MS = 24 * 60 * 60 * 1000;

/** Adds amounts in whole minor units (kobo for NGN) so the shown total has no rounding drift. */
const sumAmounts = (amounts: number[], currency: string) => {
  const scale = 10 ** currencyDigits(currency);
  return amounts.reduce((sum, amount) => sum + Math.round(amount * scale), 0) / scale;
};

/** Choose the delivered orders the bank transfer covers and record it with its reference. */
const RecordPayout = ({ seller, holdDays, onDone }: { seller: OwedSeller; holdDays: number; onDone: () => void }) => {
  const queryClient = useQueryClient();
  const orders = useQuery({
    queryKey: ["admin-payout-orders", seller.sellerId, seller.currency],
    // One payout per currency: only this card's currency.
    queryFn: async () =>
      (
        await axiosInstance.get<{ orders: OwedOrder[] }>(`/order/api/admin/payouts/owed/${seller.sellerId}`, {
          params: { currency: seller.currency },
        })
      ).data.orders,
  });
  const dueOrders = useMemo(() => (orders.data ?? []).filter((order) => order.settlement === "due"), [orders.data]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");

  // Every due order is selected when the list first loads. Later reloads
  // (e.g. coming back from the bank app) never add orders to the selection:
  // they only drop ones that are no longer due, so the payout matches the
  // transfer the admin actually made.
  const initialised = useRef(false);
  useEffect(() => {
    if (!orders.data) return;
    const dueIds = new Set(dueOrders.map((order) => order.shopOrderId));
    if (!initialised.current) {
      initialised.current = true;
      setSelected(dueIds);
    } else {
      setSelected((current) => new Set([...current].filter((id) => dueIds.has(id))));
    }
  }, [orders.data, dueOrders]);

  const record = useMutation({
    mutationFn: () =>
      axiosInstance.post("/order/api/admin/payouts", {
        sellerId: seller.sellerId,
        shopOrderIds: [...selected],
        reference: reference.trim(),
        note: note.trim() || undefined,
        // The account shown here; refused if the seller has changed it since.
        paidTo: { bankName: seller.bankName, accountNumberLast4: seller.accountNumberLast4 },
      }),
    onSuccess: onDone,
    // Reload either way: another admin may have paid some of these meanwhile.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: OWED_KEY });
      queryClient.invalidateQueries({ queryKey: HISTORY_KEY });
      queryClient.invalidateQueries({ queryKey: ["admin-payout-orders", seller.sellerId] });
    },
  });

  const total = sumAmounts(
    dueOrders.filter((order) => selected.has(order.shopOrderId)).map((order) => order.amount),
    seller.currency,
  );
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (record.isPending || selected.size === 0 || !reference.trim()) return;
    const destination = `${seller.bankName} ···${seller.accountNumberLast4}`;
    if (
      window.confirm(
        `Record that ${money(total, seller.currency)} was sent to ${seller.sellerName} (${destination}) with reference ${reference.trim()}? ` +
          "Do this only after the bank transfer has gone through.",
      )
    ) {
      record.mutate();
    }
  };

  if (orders.isError) return <p role="alert" className="mt-3 text-sm text-red-400">{errorMessage(orders.error, "Orders could not be loaded.")}</p>;
  if (!orders.data) return <Loader2 className="mt-3 animate-spin text-slate-400" aria-label="Loading orders" />;

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-md border border-slate-700 bg-slate-950 p-4">
      <fieldset>
        <legend className="text-sm font-medium text-slate-300">Orders this transfer pays</legend>
        <ul className="mt-2 divide-y divide-slate-800 text-sm">
          {orders.data.map((order) => {
            const due = order.settlement === "due";
            const availableAt = order.deliveredAt ? new Date(new Date(order.deliveredAt).getTime() + holdDays * DAY_MS) : null;
            return (
              <li key={order.shopOrderId} className="flex items-center justify-between gap-3 py-2">
                <label className={`flex items-center gap-2 ${due ? "" : "text-slate-500"}`}>
                  <input
                    type="checkbox"
                    disabled={!due}
                    checked={selected.has(order.shopOrderId)}
                    onChange={() => toggle(order.shopOrderId)}
                    className="h-4 w-4 accent-sky-500"
                  />
                  <span className="font-mono">{order.orderNumber}</span>
                  <span className="text-xs text-slate-400">
                    delivered {formatDateTime(order.deliveredAt)}
                    {!due && availableAt ? ` · on hold until ${formatDateTime(availableAt.toISOString())}` : ""}
                  </span>
                </label>
                <span>{money(order.amount, order.currency)}</span>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-slate-300">Bank transfer reference</span>
          <input
            required
            maxLength={100}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="e.g. GTB-TRF-20261130-0012"
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
          />
        </label>
        <label className="block text-sm">
          <span className="text-slate-300">Note (optional)</span>
          <input
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
          />
        </label>
      </div>
      {record.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(record.error, "The payout could not be recorded.")}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={record.isPending || selected.size === 0 || !reference.trim()}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {record.isPending ? "Recording…" : `Record payout of ${money(total, seller.currency)}`}
        </button>
        <button type="button" onClick={onDone} className="text-sm text-slate-400 underline">Cancel</button>
        <span className="text-xs text-slate-500">The amount is worked out from the selected orders.</span>
      </div>
    </form>
  );
};

const ToPay = () => {
  const [open, setOpen] = useState<string | null>(null);
  const owed = useQuery({
    queryKey: OWED_KEY,
    queryFn: async () =>
      (await axiosInstance.get<{ sellers: OwedSeller[]; holdDays: number }>("/order/api/admin/payouts/owed")).data,
  });

  if (owed.isError) return <p role="alert" className="text-red-400">{errorMessage(owed.error, "Payouts could not be loaded.")}</p>;
  if (!owed.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading payouts" />;
  if (owed.data.sellers.length === 0) {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
        <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" /> No seller is waiting for a payout.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {owed.data.sellers.map((seller) => {
        const key = `${seller.sellerId}-${seller.currency}`;
        return (
          <article key={key} className="rounded-lg border border-slate-800 bg-slate-900 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{seller.sellerName} <span className="font-normal text-slate-400">· {seller.shopName}</span></p>
                <p className="text-xs text-slate-400">{seller.sellerEmail}</p>
                {seller.bankName ? (
                  <p className="mt-1 text-sm text-slate-300">
                    Pay to {seller.bankName} ···{seller.accountNumberLast4} · {seller.accountName}
                  </p>
                ) : (
                  <p className="mt-1 flex items-center gap-1 text-sm text-amber-300">
                    <TriangleAlert size={14} aria-hidden="true" /> No bank account saved yet; ask the seller to add one.
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="text-lg font-semibold">{money(seller.due, seller.currency)}</p>
                <p className="text-xs text-slate-400">
                  due for {seller.dueOrders} {seller.dueOrders === 1 ? "order" : "orders"}
                  {seller.oldestDueAt ? ` · oldest delivered ${formatDateTime(seller.oldestDueAt)}` : ""}
                </p>
                {seller.onHoldOrders > 0 && (
                  <p className="text-xs text-slate-500">
                    + {money(seller.onHold, seller.currency)} on hold ({seller.onHoldOrders})
                  </p>
                )}
              </div>
            </div>
            {open === key ? (
              <RecordPayout seller={seller} holdDays={owed.data.holdDays} onDone={() => setOpen(null)} />
            ) : (
              seller.dueOrders > 0 &&
              seller.bankName && (
                <button type="button" onClick={() => setOpen(key)}
                  className="mt-3 rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">
                  Record payout
                </button>
              )
            )}
          </article>
        );
      })}
    </div>
  );
};

const History = () => {
  const [page, setPage] = useState(1);
  const payouts = useQuery({
    queryKey: [...HISTORY_KEY, page],
    queryFn: async () =>
      (await axiosInstance.get<{ payouts: Payout[]; hasMore: boolean }>("/order/api/admin/payouts", { params: { page } })).data,
    placeholderData: keepPreviousData,
  });
  if (payouts.isError) return <p role="alert" className="text-red-400">{errorMessage(payouts.error, "Payouts could not be loaded.")}</p>;
  if (!payouts.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading payouts" />;
  if (payouts.data.payouts.length === 0) return <p className="text-sm text-slate-400">No payouts recorded yet.</p>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-400">
            <tr>
              <th scope="col" className="p-4 font-medium">Paid</th>
              <th scope="col" className="p-4 font-medium">Seller</th>
              <th scope="col" className="p-4 font-medium">Transfer</th>
              <th scope="col" className="p-4 font-medium">Orders</th>
              <th scope="col" className="p-4 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {payouts.data.payouts.map((payout) => (
              <tr key={payout.id} className="border-t border-slate-800 align-top">
                <td className="whitespace-nowrap p-4">
                  <time dateTime={payout.paidAt}>{formatDateTime(payout.paidAt)}</time>
                  <span className="block text-xs text-slate-500">by {payout.paidByEmail}</span>
                </td>
                <td className="p-4">{payout.sellerName}<span className="block text-xs text-slate-400">{payout.shopName}</span></td>
                <td className="p-4">
                  <span className="font-mono text-xs">{payout.reference}</span>
                  <span className="block text-xs text-slate-400">{payout.bankName} ···{payout.accountNumberLast4}</span>
                  {payout.note && <span className="block text-xs text-slate-400">{payout.note}</span>}
                </td>
                <td className="p-4 font-mono text-xs">{payout.orderNumbers.join(", ")}</td>
                <td className="p-4 text-right">{money(payout.amount, payout.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(page > 1 || payouts.data.hasMore) && (
        <nav aria-label="Payout pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || payouts.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Newer</button>
          <span>Page {page}</span>
          <button type="button" disabled={!payouts.data.hasMore || payouts.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Older</button>
        </nav>
      )}
    </>
  );
};

/**
 * Seller shares Ebuy holds (no Paystack split) are paid by bank transfer once
 * the order is delivered and the hold has passed, then recorded here.
 */
const PayoutsPage = () => {
  const { can } = useAdmin();
  const [tab, setTab] = useState<"owed" | "paid">("owed");
  if (!can("manage_payouts")) return <p className="text-slate-300">Your role does not include payouts.</p>;
  return (
    <div>
      <h1 className="text-2xl font-semibold">Payouts</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Sellers whose bank is connected to Paystack are paid automatically. For the rest, Ebuy holds their share:
        send it by bank transfer once the order is delivered and the hold has passed, then record it here with the
        transfer reference. The seller is notified.
      </p>
      <div role="tablist" aria-label="Payouts" className="mt-6 inline-flex gap-1 rounded-lg bg-slate-900 p-1">
        {(
          [
            ["owed", "To pay"],
            ["paid", "Paid"],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
            className={`rounded-md px-3 py-1.5 text-sm ${tab === value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
            {label}
          </button>
        ))}
      </div>
      <section className="mt-4">{tab === "owed" ? <ToPay /> : <History />}</section>
    </div>
  );
};

export default PayoutsPage;
