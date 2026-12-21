"use client";

import Link from "next/link";
import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, money } from "apps/admin-ui/src/shared/format";

interface OrderRefund {
  id: string;
  kind: "cancellation" | "return" | "dispute";
  orderId: string;
  orderNumber: string;
  shopName: string;
  buyerEmail: string;
  paymentReference: string;
  amount: number;
  currency: string;
  createdAt: string;
  paidBySplit: boolean;
}

const KEY = ["admin-refunds", "orders"];
const KIND_TEXT = { cancellation: "Cancelled by the shop", return: "Items returned", dispute: "Ebuy's dispute decision" };

const Record = ({ refund }: { refund: OrderRefund }) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const record = useMutation({
    mutationFn: () => axiosInstance.post(`/order/api/admin/order-refunds/${refund.id}`, { note: note.trim() }),
    onSuccess: () => setOpen(false),
    // Reload either way: another admin may have recorded it.
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">
        Record refund
      </button>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (record.isPending || note.trim().length < 5) return;
    if (window.confirm(`Record that ${money(refund.amount, refund.currency)} was refunded for ${refund.orderNumber}?`)) record.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-3 w-full space-y-2 rounded-md border border-slate-700 bg-slate-950 p-3">
      <label htmlFor={`order-refund-${refund.id}`} className="block text-sm text-slate-300">
        Refund it in Paystack (payment {refund.paymentReference}), then add the refund reference.
      </label>
      <input id={`order-refund-${refund.id}`} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)}
        className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500" />
      {record.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(record.error, "The refund could not be recorded.")}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={record.isPending || note.trim().length < 5}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
          {record.isPending ? "Recording…" : "Record refund"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-slate-400 underline">Cancel</button>
      </div>
    </form>
  );
};

/** Partial refunds owed from cancellations, returns and disputes on online orders. */
const OrderRefunds = () => {
  const { can } = useAdmin();
  const refunds = useQuery({
    queryKey: KEY,
    queryFn: async () => (await axiosInstance.get<{ refunds: OrderRefund[] }>("/order/api/admin/order-refunds")).data.refunds,
  });
  return (
    <section aria-labelledby="order-refunds-heading" className="mt-10">
      <h2 id="order-refunds-heading" className="text-lg font-semibold">From cancellations, returns and disputes</h2>
      <div className="mt-3 space-y-3">
        {refunds.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(refunds.error, "These refunds could not be loaded.")}</p>
        ) : !refunds.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading refunds" />
        ) : refunds.data.length === 0 ? (
          <p className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">None owed.</p>
        ) : (
          refunds.data.map((refund) => (
            <article key={refund.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900 p-5">
              <div>
                <p className="text-lg font-semibold">{money(refund.amount, refund.currency)}</p>
                <p className="text-sm text-slate-300">{KIND_TEXT[refund.kind]} · {refund.shopName}</p>
                <p className="mt-1 text-xs text-slate-400">
                  Order{" "}
                  {can("view_orders") ? (
                    <Link href={`/dashboard/orders/${refund.orderId}`} className="font-mono text-sky-400 hover:underline">{refund.orderNumber}</Link>
                  ) : (
                    <span className="font-mono">{refund.orderNumber}</span>
                  )}{" "}
                  · {refund.buyerEmail} · owed since {formatDateTime(refund.createdAt)}
                </p>
                {refund.paidBySplit && (
                  <p role="note" className="mt-2 flex items-start gap-2 text-sm text-amber-200">
                    <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    The seller&apos;s share was already sent through the Paystack split. Reclaim it from their next payouts.
                  </p>
                )}
              </div>
              <Record refund={refund} />
            </article>
          ))
        )}
      </div>
    </section>
  );
};

export default OrderRefunds;
