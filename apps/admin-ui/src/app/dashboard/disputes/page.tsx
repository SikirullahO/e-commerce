"use client";

import Link from "next/link";
import React, { FormEvent, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, money } from "apps/admin-ui/src/shared/format";

interface Dispute {
  id: string;
  orderId: string;
  orderNumber: string;
  shopName: string;
  buyerName: string;
  reason: string;
  details: string;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  escalatedFrom: string | null;
  outcome: "refund_buyer" | "release_to_seller" | null;
  outcomeNote: string | null;
  refundAmount: number | null;
  shopOrderTotal: number;
  alreadyRefunded: number;
  createdAt: string;
  closedAt: string | null;
}

interface Message {
  id: number;
  author: "buyer" | "seller" | "admin";
  body: string;
  createdAt: string;
}

const LIST_KEY = ["admin-disputes"];
const REASON_TEXT: Record<string, string> = {
  not_received: "Not received",
  request_declined: "The shop declined a request",
  seller_not_responding: "The shop did not answer",
  not_as_described: "Not as described",
  other: "Other",
};

/** The conversation, a message to both sides, and the decision. */
const DisputeDetail = ({ dispute, onClose }: { dispute: Dispute; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const left = Math.round((dispute.shopOrderTotal - dispute.alreadyRefunded) * 100) / 100;
  const [message, setMessage] = useState("");
  const [outcome, setOutcome] = useState<"refund_buyer" | "release_to_seller">("refund_buyer");
  const [refund, setRefund] = useState(String(left));
  const [note, setNote] = useState("");
  const thread = useQuery({
    queryKey: ["admin-dispute", dispute.id],
    queryFn: async () => (await axiosInstance.get<{ messages: Message[] }>(`/order/api/admin/disputes/${dispute.id}`)).data.messages,
  });
  const send = useMutation({
    mutationFn: () => axiosInstance.post(`/order/api/admin/disputes/${dispute.id}/messages`, { body: message.trim() }),
    onSuccess: () => setMessage(""),
    onSettled: () => thread.refetch(),
  });
  const decide = useMutation({
    mutationFn: () =>
      axiosInstance.post(`/order/api/admin/disputes/${dispute.id}/resolve`, {
        outcome,
        note: note.trim(),
        ...(outcome === "refund_buyer" ? { refund } : {}),
      }),
    onSuccess: onClose,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: LIST_KEY });
      queryClient.invalidateQueries({ queryKey: ["admin-refunds"] });
    },
  });
  const submitDecision = (event: FormEvent) => {
    event.preventDefault();
    if (decide.isPending || note.trim().length < 5) return;
    const summary =
      outcome === "refund_buyer"
        ? `Refund the buyer ${money(Number(refund), dispute.currency)}${dispute.paymentMethod === "cash_on_delivery" ? " (the seller pays it, as the buyer paid in cash)" : ""}?`
        : "Release the money to the seller, with no refund?";
    if (window.confirm(`${summary} Both sides will see your explanation.`)) decide.mutate();
  };
  const open = dispute.closedAt === null;

  return (
    <div className="mt-4 space-y-4">
      {thread.isError ? (
        <p role="alert" className="text-sm text-red-400">{errorMessage(thread.error, "Messages could not be loaded.")}</p>
      ) : !thread.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading messages" />
      ) : thread.data.length === 0 ? (
        <p className="text-sm text-slate-400">No messages yet.</p>
      ) : (
        <ol aria-label="Messages" className="max-h-80 space-y-2 overflow-y-auto rounded-md border border-slate-700 bg-slate-950 p-3 text-sm">
          {thread.data.map((m) => (
            <li key={m.id}>
              <p className="text-xs text-slate-400">
                {m.author === "buyer" ? `${dispute.buyerName} (buyer)` : m.author === "seller" ? `${dispute.shopName} (seller)` : "Ebuy"} ·{" "}
                {formatDateTime(m.createdAt)}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (message.trim() && !send.isPending) send.mutate();
            }}
            className="flex gap-2"
          >
            <label htmlFor={`msg-${dispute.id}`} className="sr-only">Message to both sides</label>
            <input id={`msg-${dispute.id}`} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)}
              placeholder="Ask for photos, tracking, or explain what happens next"
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white outline-none focus:border-sky-500" />
            <button type="submit" disabled={!message.trim() || send.isPending} className="rounded-md border border-slate-700 px-3 py-1.5 text-sm disabled:opacity-50">
              Send to both
            </button>
          </form>
          <form onSubmit={submitDecision} className="space-y-3 rounded-md border border-slate-700 bg-slate-950 p-4 text-sm">
            <fieldset>
              <legend className="font-medium">Decision</legend>
              <label className="mt-2 flex items-center gap-2">
                <input type="radio" name={`outcome-${dispute.id}`} checked={outcome === "refund_buyer"} onChange={() => setOutcome("refund_buyer")} className="accent-sky-500" />
                Refund the buyer
              </label>
              <label className="mt-1 flex items-center gap-2">
                <input type="radio" name={`outcome-${dispute.id}`} checked={outcome === "release_to_seller"} onChange={() => setOutcome("release_to_seller")} className="accent-sky-500" />
                Release the money to the seller
              </label>
            </fieldset>
            {outcome === "refund_buyer" && (
              <label className="block">
                <span className="text-slate-300">Refund amount ({dispute.currency}), up to {money(left, dispute.currency)}</span>
                <input inputMode="decimal" value={refund} onChange={(event) => setRefund(event.target.value)}
                  className="mt-1 block w-48 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-white outline-none focus:border-sky-500" />
              </label>
            )}
            <label className="block">
              <span className="text-slate-300">Explanation (both sides see this)</span>
              <textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-white outline-none focus:border-sky-500" />
            </label>
            {decide.isError && <p role="alert" className="text-red-400">{errorMessage(decide.error, "The decision could not be saved.")}</p>}
            <div className="flex gap-3">
              <button type="submit" disabled={decide.isPending || note.trim().length < 5}
                className="rounded-md bg-sky-600 px-3 py-1.5 font-medium hover:bg-sky-500 disabled:opacity-50">
                {decide.isPending ? "Saving…" : "Decide"}
              </button>
              <button type="button" onClick={onClose} className="text-slate-400 underline">Close</button>
            </div>
          </form>
        </>
      )}
      {!open && <button type="button" onClick={onClose} className="text-sm text-slate-400 underline">Close</button>}
      {send.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(send.error, "The message could not be sent.")}</p>}
    </div>
  );
};

/** Disputes between buyers and sellers that Ebuy decides. */
const DisputesPage = () => {
  const { can } = useAdmin();
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<string | null>(null);
  const disputes = useQuery({
    queryKey: [...LIST_KEY, status, page],
    queryFn: async () =>
      (await axiosInstance.get<{ disputes: Dispute[]; hasMore: boolean }>("/order/api/admin/disputes", { params: { status, page } })).data,
    placeholderData: keepPreviousData,
    enabled: can("manage_disputes"),
  });

  if (!can("manage_disputes")) return <p className="text-slate-300">Your role does not include disputes.</p>;

  return (
    <div>
      <h1 className="text-2xl font-semibold">Disputes</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Buyers ask Ebuy to step in when a shop declines a request, does not answer, or an order does not arrive. The payout
        for the order is held until you decide. A refund for an online order is added to Refunds.
      </p>
      <div role="tablist" aria-label="Dispute status" className="mt-6 inline-flex gap-1 rounded-lg bg-slate-900 p-1">
        {(["open", "resolved"] as const).map((value) => (
          <button key={value} type="button" role="tab" aria-selected={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
              setOpened(null);
            }}
            className={`rounded-md px-3 py-1.5 text-sm ${status === value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
            {value === "open" ? "Waiting for a decision" : "Decided"}
          </button>
        ))}
      </div>
      <section aria-label="Disputes" className="mt-4 space-y-3">
        {disputes.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(disputes.error, "Disputes could not be loaded.")}</p>
        ) : !disputes.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading disputes" />
        ) : disputes.data.disputes.length === 0 ? (
          <p className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
            <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" />
            {status === "open" ? "No disputes are waiting." : "No decided disputes yet."}
          </p>
        ) : (
          disputes.data.disputes.map((d) => (
            <article key={d.id} className="rounded-lg border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {can("view_orders") ? (
                      <Link href={`/dashboard/orders/${d.orderId}`} className="font-mono text-sky-400 hover:underline">{d.orderNumber}</Link>
                    ) : (
                      <span className="font-mono">{d.orderNumber}</span>
                    )}{" "}
                    · {d.buyerName} <span className="font-normal text-slate-400">vs</span> {d.shopName}
                  </p>
                  <p className="text-xs text-slate-400">
                    {REASON_TEXT[d.reason] ?? d.reason} · opened {formatDateTime(d.createdAt)}
                    {d.escalatedFrom && " · after a request to the shop"} ·{" "}
                    {d.paymentMethod === "online" ? "paid online" : "paid on delivery"} · shop total {money(d.shopOrderTotal, d.currency)}
                    {d.alreadyRefunded > 0 && ` · ${money(d.alreadyRefunded, d.currency)} already refunded`}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-slate-200">{d.details}</p>
                  {d.outcome && (
                    <p className="mt-2 text-sm text-emerald-300">
                      {d.outcome === "refund_buyer" ? `Refunded ${money(d.refundAmount ?? 0, d.currency)}` : "Released to the seller"} ·{" "}
                      {d.outcomeNote}
                    </p>
                  )}
                </div>
                {opened !== d.id && (
                  <button type="button" onClick={() => setOpened(d.id)} className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">
                    {d.closedAt ? "View" : "Review"}
                  </button>
                )}
              </div>
              {opened === d.id && <DisputeDetail dispute={d} onClose={() => setOpened(null)} />}
            </article>
          ))
        )}
      </section>
      {disputes.data && (page > 1 || disputes.data.hasMore) && (
        <nav aria-label="Dispute pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || disputes.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!disputes.data.hasMore || disputes.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </nav>
      )}
    </div>
  );
};

export default DisputesPage;
