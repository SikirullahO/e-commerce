"use client";

import Link from "next/link";
import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, money, REFUND_REASON } from "apps/admin-ui/src/shared/format";
import OrderRefunds from "apps/admin-ui/src/shared/order-refunds";

interface OwedRefund {
  paymentId: string;
  reference: string;
  /** What to pay back: the amount Paystack actually received. */
  amount: number;
  currency: string;
  /** What the order asked for; differs from `amount` on an amount mismatch. */
  chargedAmount: number;
  chargedCurrency: string;
  reason: string | null;
  orderId: string;
  orderNumber: string;
  buyerEmail: string;
  paidAt: string | null;
  /** Already settled to sellers through the Paystack split; must be reclaimed. */
  sellerSharesPaid: number;
}

const MAX_NOTE_LENGTH = 500;

/** Records one owed refund as paid back, with the refund reference as the note. */
const RecordRefund = ({ refund, onDone }: { refund: OwedRefund; onDone: () => void }) => {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const record = useMutation({
    mutationFn: () => axiosInstance.post(`/order/api/admin/refunds/${refund.paymentId}`, { note: note.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-refunds"] });
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
      onDone();
    },
    // Another admin may have recorded it already (409) or it may be gone (404):
    // reload the queue so it shows the current state.
    onError: () => queryClient.invalidateQueries({ queryKey: ["admin-refunds"] }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (record.isPending || !note.trim()) return;
    if (window.confirm(`Record that ${money(refund.amount, refund.currency)} was refunded for ${refund.orderNumber}?`)) {
      record.mutate();
    }
  };

  return (
    <form onSubmit={submit} className="mt-3 space-y-2 rounded-md border border-slate-700 bg-slate-950 p-3">
      <label htmlFor={`note-${refund.paymentId}`} className="block text-sm text-slate-300">
        How was it refunded? Include the Paystack refund or transfer reference.
      </label>
      <input
        id={`note-${refund.paymentId}`}
        maxLength={MAX_NOTE_LENGTH}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="e.g. Paystack refund RF_123456"
        className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
      />
      {record.isError && (
        <p role="alert" className="text-sm text-red-400">{errorMessage(record.error, "The refund could not be recorded.")}</p>
      )}
      <div className="flex gap-3">
        <button type="submit" disabled={record.isPending || !note.trim()}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
          {record.isPending ? "Recording…" : "Record refund"}
        </button>
        <button type="button" onClick={onDone} className="text-sm text-slate-400 underline">Cancel</button>
      </div>
    </form>
  );
};

/**
 * Payments that were taken but must go back to the buyer: double payments,
 * payments for expired orders and amount mismatches. The refund itself is
 * made in Paystack; this records it.
 */
const RefundsPage = () => {
  const { can } = useAdmin();
  const [open, setOpen] = useState<string | null>(null);
  const refunds = useQuery({
    queryKey: ["admin-refunds"],
    queryFn: async () => (await axiosInstance.get<{ refunds: OwedRefund[] }>("/order/api/admin/refunds")).data.refunds,
    enabled: can("manage_refunds"),
  });

  if (!can("manage_refunds")) return <p className="text-slate-300">Your role does not include refunds.</p>;

  return (
    <div>
      <h1 className="text-2xl font-semibold">Refunds owed</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Money buyers paid that must go back to them. Refund it in the Paystack dashboard first, then record it here
        with the refund reference. Each record is kept in the audit log.
      </p>

      <section aria-label="Refunds owed" className="mt-6 space-y-3">
        {refunds.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(refunds.error, "Refunds could not be loaded.")}</p>
        ) : !refunds.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading refunds" />
        ) : refunds.data.length === 0 ? (
          <p className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
            <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" /> No refunds are owed.
          </p>
        ) : (
          refunds.data.map((refund) => (
            <article key={refund.paymentId} className="rounded-lg border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold">{money(refund.amount, refund.currency)}</p>
                  <p className="text-sm text-slate-300">
                    {REFUND_REASON[refund.reason ?? ""] ?? refund.reason ?? "Refund owed"}
                  </p>
                  {(refund.chargedAmount !== refund.amount || refund.chargedCurrency !== refund.currency) && (
                    <p className="text-xs text-slate-400">
                      Received {money(refund.amount, refund.currency)}; the order asked for{" "}
                      {money(refund.chargedAmount, refund.chargedCurrency)}.
                    </p>
                  )}
                  <p className="mt-1 text-xs text-slate-400">
                    Order{" "}
                    {can("view_orders") ? (
                      <Link href={`/dashboard/orders/${refund.orderId}`} className="font-mono text-sky-400 hover:underline">
                        {refund.orderNumber}
                      </Link>
                    ) : (
                      <span className="font-mono">{refund.orderNumber}</span>
                    )}{" "}
                    · {refund.buyerEmail} · paid {formatDateTime(refund.paidAt)} ·{" "}
                    <span className="font-mono">{refund.reference}</span>
                  </p>
                </div>
                {open !== refund.paymentId && (
                  <button type="button" onClick={() => setOpen(refund.paymentId)}
                    className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">
                    Record refund
                  </button>
                )}
              </div>
              {refund.sellerSharesPaid > 0 && (
                <p role="note" className="mt-3 flex items-start gap-2 rounded-md bg-amber-500/10 p-3 text-sm text-amber-200">
                  <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {money(refund.sellerSharesPaid, refund.chargedCurrency)} of this payment was already paid to sellers through the
                  Paystack split. Reclaim it from their next payouts.
                </p>
              )}
              {open === refund.paymentId && <RecordRefund refund={refund} onDone={() => setOpen(null)} />}
            </article>
          ))
        )}
      </section>
      <OrderRefunds />
    </div>
  );
};

export default RefundsPage;
