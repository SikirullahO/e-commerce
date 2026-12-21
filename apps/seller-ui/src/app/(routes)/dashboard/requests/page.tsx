"use client";

import { useSearchParams } from "next/navigation";
import React, { FormEvent, Suspense, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { CheckCircle2, Loader2 } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { SELLER_CASE_COUNT_KEY } from "apps/seller-ui/src/shared/modules/cases/cases-api";

type CaseKind = "cancellation" | "return" | "dispute";
type CaseStatus = "requested" | "approved" | "open" | "accepted" | "declined" | "completed" | "withdrawn" | "resolved" | "escalated";

interface SellerCase {
  id: string;
  orderNumber: string;
  buyerName: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: string;
  details: string;
  items: { orderItemId: string; quantity: number; title: string; unitPrice: number }[] | null;
  refundAmount: number | null;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  sellerResponse: string | null;
  outcome: "refund_buyer" | "release_to_seller" | null;
  outcomeNote: string | null;
  createdAt: string;
}

interface Message {
  id: number;
  author: "buyer" | "seller" | "admin";
  body: string;
  createdAt: string;
}

const LIST_KEY = ["seller-cases"];

const KIND_TEXT: Record<CaseKind, string> = {
  cancellation: "Cancellation request",
  return: "Return request",
  dispute: "Dispute (Ebuy decides)",
};
const STATUS_TEXT: Record<CaseStatus, string> = {
  requested: "Waiting for you",
  approved: "Waiting for the items",
  open: "Ebuy is reviewing",
  accepted: "Accepted",
  declined: "Declined",
  completed: "Completed",
  withdrawn: "Withdrawn by the buyer",
  resolved: "Decided by Ebuy",
  escalated: "Taken to Ebuy",
};
const REASON_TEXT: Record<string, string> = {
  changed_mind: "Changed their mind",
  ordered_by_mistake: "Ordered by mistake",
  found_better_price: "Found a better price",
  delivery_too_slow: "Delivery taking too long",
  damaged: "Arrived damaged",
  wrong_item: "Wrong item",
  not_as_described: "Not as described",
  missing_parts: "Parts missing",
  not_received: "Not received",
  request_declined: "Request declined",
  seller_not_responding: "No answer from the shop",
  other: "Other",
};

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(iso));
const errorText = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

/** The seller's possible answers for the case's current state. */
const Answer = ({ item, onDone }: { item: SellerCase; onDone: () => void }) => {
  const [declining, setDeclining] = useState(false);
  const [text, setText] = useState("");
  const respond = useMutation({
    mutationFn: (body: { action: string; response?: string }) => axiosInstance.post(`/order/api/seller/cases/${item.id}/respond`, body),
    onSuccess: () => {
      setDeclining(false);
      setText("");
    },
    onSettled: onDone,
  });
  const refund = item.refundAmount !== null ? money(item.refundAmount, item.currency) : "";
  const cod = item.paymentMethod === "cash_on_delivery";
  const confirmThen = (message: string, body: { action: string; response?: string }) => {
    if (!respond.isPending && window.confirm(message)) respond.mutate(body);
  };

  if (!["requested", "approved"].includes(item.status)) return null;

  if (declining) {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      if (text.trim().length >= 5 && !respond.isPending) respond.mutate({ action: "decline", response: text.trim() });
    };
    return (
      <form onSubmit={submit} className="mt-3 space-y-2">
        <label htmlFor={`decline-${item.id}`} className="block text-sm text-slate-300">Why? The buyer will read this, and can take it to Ebuy.</label>
        <textarea id={`decline-${item.id}`} rows={2} maxLength={1000} value={text} onChange={(event) => setText(event.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500" />
        {respond.isError && <p role="alert" className="text-sm text-red-400">{errorText(respond.error, "That could not be saved.")}</p>}
        <div className="flex gap-3">
          <button type="submit" disabled={text.trim().length < 5 || respond.isPending}
            className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">Decline</button>
          <button type="button" onClick={() => setDeclining(false)} className="text-sm text-slate-400 underline">Back</button>
        </div>
      </form>
    );
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-3">
        {item.kind === "cancellation" && item.status === "requested" && (
          <button type="button" disabled={respond.isPending}
            onClick={() => confirmThen(`Cancel order ${item.orderNumber}? Its stock comes back and the buyer is refunded ${refund}.`, { action: "accept" })}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">
            Accept and cancel
          </button>
        )}
        {item.kind === "return" && item.status === "requested" && (
          <button type="button" disabled={respond.isPending}
            onClick={() => confirmThen("Approve this return? The buyer will send the items back.", { action: "approve" })}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">
            Approve return
          </button>
        )}
        {item.kind === "return" && item.status === "approved" && (
          <button type="button" disabled={respond.isPending}
            onClick={() =>
              confirmThen(
                cod
                  ? `Confirm you received the items and refunded ${refund} to the buyer yourself (they paid you in cash)?`
                  : `Confirm you received the items? Ebuy will refund the buyer ${refund}.`,
                { action: "received" },
              )
            }
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">
            {cod ? "Items received and buyer refunded" : "Items received"}
          </button>
        )}
        {item.status === "requested" && (
          <button type="button" onClick={() => setDeclining(true)}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800">
            Decline
          </button>
        )}
      </div>
      {respond.isError && <p role="alert" className="mt-2 text-sm text-red-400">{errorText(respond.error, "That could not be saved.")}</p>}
    </div>
  );
};

/** One case: what the buyer asked, the conversation, and the seller's answers. */
const CaseCard = ({ item, highlighted, onChanged }: { item: SellerCase; highlighted: boolean; onChanged: () => void }) => {
  const open = ["requested", "approved", "open"].includes(item.status);
  const [reply, setReply] = useState("");
  const thread = useQuery({
    queryKey: ["seller-case", item.id],
    queryFn: async () => (await axiosInstance.get<{ messages: Message[] }>(`/order/api/seller/cases/${item.id}`)).data.messages,
    refetchInterval: open ? 30_000 : false,
  });
  const send = useMutation({
    mutationFn: () => axiosInstance.post(`/order/api/seller/cases/${item.id}/messages`, { body: reply.trim() }),
    onSuccess: () => setReply(""),
    onSettled: () => thread.refetch(),
  });

  return (
    <article id={`case-${item.id}`} className={`rounded-lg border bg-slate-900 p-5 ${highlighted ? "border-sky-500" : "border-slate-800"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-white">{KIND_TEXT[item.kind]} · <span className="font-mono">{item.orderNumber}</span></h2>
        <span className={`rounded-full px-2 py-0.5 text-xs ${open ? "bg-amber-500/15 text-amber-300" : "bg-slate-800 text-slate-300"}`}>
          {STATUS_TEXT[item.status]}
        </span>
      </div>
      <p className="mt-1 text-sm text-slate-400">
        {item.buyerName} · {REASON_TEXT[item.reason] ?? item.reason} · {formatDate(item.createdAt)}
        {item.paymentMethod === "cash_on_delivery" && " · paid on delivery"}
      </p>
      {item.items && (
        <p className="mt-1 text-sm text-slate-300">Items: {item.items.map((line) => `${line.title} × ${line.quantity}`).join(", ")}</p>
      )}
      {/* Plain text only. */}
      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-200">{item.details}</p>
      {item.refundAmount !== null && <p className="mt-2 text-sm text-slate-300">Refund to the buyer: {money(item.refundAmount, item.currency)}</p>}
      {item.sellerResponse && <p className="mt-2 text-sm text-slate-300"><span className="font-medium">You said:</span> {item.sellerResponse}</p>}
      {item.outcomeNote && <p className="mt-2 text-sm text-slate-300"><span className="font-medium">Ebuy&apos;s decision:</span> {item.outcomeNote}</p>}
      {item.kind === "dispute" && item.status === "open" && (
        <p className="mt-2 text-sm text-amber-200">Ebuy will decide. Add your side below; the payout for this order is on hold.</p>
      )}

      {thread.data && thread.data.length > 0 && (
        <ol aria-label="Messages" className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-sm">
          {thread.data.map((message) => (
            <li key={message.id}>
              <span className="text-xs text-slate-500">
                {message.author === "seller" ? "You" : message.author === "buyer" ? item.buyerName : "Ebuy"} · {formatDate(message.createdAt)}
              </span>
              <p className="whitespace-pre-wrap text-slate-200">{message.body}</p>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (reply.trim() && !send.isPending) send.mutate();
          }}
          className="mt-3 flex gap-2"
        >
          <label htmlFor={`reply-${item.id}`} className="sr-only">Add a message</label>
          <input id={`reply-${item.id}`} maxLength={2000} value={reply} onChange={(event) => setReply(event.target.value)}
            placeholder={item.kind === "dispute" ? "Your side of the story" : "Add a message"}
            className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white outline-none focus:border-sky-500" />
          <button type="submit" disabled={!reply.trim() || send.isPending}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send</button>
        </form>
      )}
      {send.isError && <p role="alert" className="mt-2 text-sm text-red-400">{errorText(send.error, "Your message could not be sent.")}</p>}
      <Answer item={item} onDone={onChanged} />
    </article>
  );
};

const Requests = () => {
  const params = useSearchParams();
  const highlighted = params.get("case");
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [page, setPage] = useState(1);
  const cases = useQuery({
    queryKey: [...LIST_KEY, status, page],
    queryFn: async () =>
      (await axiosInstance.get<{ cases: SellerCase[]; hasMore: boolean }>("/order/api/seller/cases", { params: { status, page } })).data,
    placeholderData: keepPreviousData,
  });
  const onChanged = () => {
    queryClient.invalidateQueries({ queryKey: LIST_KEY });
    queryClient.invalidateQueries({ queryKey: SELLER_CASE_COUNT_KEY });
    queryClient.invalidateQueries({ queryKey: ["seller-orders"] });
  };

  return (
    <div className="w-full p-8 text-white">
      <h1 className="text-2xl font-semibold">Requests</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Cancellations, returns and disputes from buyers. Answer requests within a few days, or the buyer can ask Ebuy to step
        in. Payouts for these orders are on hold until they are settled.
      </p>
      <div role="tablist" aria-label="Request status" className="mt-6 inline-flex gap-1 rounded-lg bg-slate-900 p-1">
        {(["open", "closed"] as const).map((value) => (
          <button key={value} type="button" role="tab" aria-selected={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
            }}
            className={`rounded-md px-3 py-1.5 text-sm ${status === value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
            {value === "open" ? "Open" : "Closed"}
          </button>
        ))}
      </div>
      <section aria-label="Requests" className="mt-4 space-y-3">
        {cases.isError ? (
          <p role="alert" className="text-red-400">{errorText(cases.error, "Requests could not be loaded.")}</p>
        ) : !cases.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading requests" />
        ) : cases.data.cases.length === 0 ? (
          <p className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
            <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" />
            {status === "open" ? "Nothing waiting for you." : "No closed requests yet."}
          </p>
        ) : (
          cases.data.cases.map((item) => (
            <CaseCard key={item.id} item={item} highlighted={item.id === highlighted} onChanged={onChanged} />
          ))
        )}
      </section>
      {cases.data && (page > 1 || cases.data.hasMore) && (
        <nav aria-label="Request pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || cases.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!cases.data.hasMore || cases.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </nav>
      )}
    </div>
  );
};

const RequestsPage = () => (
  <Suspense fallback={null}>
    <Requests />
  </Suspense>
);

export default RequestsPage;
