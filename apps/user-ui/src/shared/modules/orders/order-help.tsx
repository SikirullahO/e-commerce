"use client";

import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Order, ShopOrder } from "apps/user-ui/src/api/commerce";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import {
  CaseKind,
  caseKeys,
  CasePolicy,
  fetchCaseThread,
  fetchOrderCases,
  KIND_TEXT,
  OPEN_CASE_STATUSES,
  openCase,
  OrderCase,
  REASON_TEXT,
  REASONS,
  sendCaseMessage,
  STATUS_TEXT,
  withdrawCase,
} from "apps/user-ui/src/api/cases";
import { formatMoney } from "apps/user-ui/src/utils/money";
import { formatOrderDate } from "./order-status";

const DAY_MS = 24 * 60 * 60 * 1000;

const within = (iso: string | null | undefined, days: number) =>
  iso ? new Date(iso).getTime() + days * DAY_MS > Date.now() : false;

/** How many of each item can still be returned (bought less completed returns). */
const returnableQuantities = (shopOrder: ShopOrder, cases: OrderCase[]) => {
  const left = new Map(shopOrder.items.map((item) => [item.id, item.quantity]));
  for (const item of cases) {
    if (item.kind !== "return" || item.status !== "completed") continue;
    for (const line of item.items ?? []) left.set(line.orderItemId, (left.get(line.orderItemId) ?? 0) - line.quantity);
  }
  return left;
};

/** Which requests the buyer can start now. Mirrors the server's rules; it makes the final check. */
const availableKinds = (order: Order, shopOrder: ShopOrder, cases: OrderCase[], policy: CasePolicy): CaseKind[] => {
  if (order.status !== "paid" && order.status !== "confirmed") return [];
  const decided = cases.some((item) => item.kind === "dispute" && item.status === "resolved");
  const kinds: CaseKind[] = [];
  if (order.paymentMethod === "online" && order.status === "paid" && ["processing", "packed"].includes(shopOrder.status)) {
    kinds.push("cancellation");
  }
  const deliveredAt = [...shopOrder.statusHistory].reverse().find((event) => event.status === "delivered")?.at;
  const recentlyDelivered = shopOrder.status === "delivered" && within(deliveredAt, policy.returnWindowDays);
  const anyLeft = [...returnableQuantities(shopOrder, cases).values()].some((quantity) => quantity > 0);
  if (recentlyDelivered && !decided && anyLeft) kinds.push("return");
  const latest = cases[0];
  const recentlyDeclined = latest?.status === "declined" && within(latest.closedAt, policy.escalationDays);
  const sent = ["shipped", "out_for_delivery"].includes(shopOrder.status);
  if (!decided && shopOrder.status !== "cancelled" && (sent || recentlyDelivered || recentlyDeclined)) kinds.push("dispute");
  return kinds;
};

/** An open request the shop has had time to act on, which the buyer can take to Ebuy. */
const overdueRequest = (cases: OrderCase[], policy: CasePolicy) => {
  const open = cases.find((item) => OPEN_CASE_STATUSES.includes(item.status));
  if (!open || open.kind === "dispute") return null;
  const since = open.status === "approved" ? open.updatedAt : open.createdAt;
  return within(since, policy.answerDays) ? null : open;
};

/** Start a cancellation request, a return or a dispute. */
const NewCase = ({
  order,
  shopOrder,
  kinds,
  returnable,
  onDone,
}: {
  order: Order;
  shopOrder: ShopOrder;
  kinds: CaseKind[];
  /** How many of each item can still be returned. */
  returnable: Map<string, number>;
  onDone: () => void;
}) => {
  const [kind, setKind] = useState<CaseKind>(kinds[0]);
  const [reason, setReason] = useState(REASONS[kinds[0]][0]);
  const [details, setDetails] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const create = useMutation({
    mutationFn: () =>
      openCase(shopOrder.id, {
        kind,
        reason,
        details: details.trim(),
        ...(kind === "return"
          ? {
              items: Object.entries(quantities)
                .filter(([, quantity]) => quantity > 0)
                .map(([orderItemId, quantity]) => ({ orderItemId, quantity })),
            }
          : {}),
      }),
    onSuccess: onDone,
  });
  const chosenItems = Object.values(quantities).some((quantity) => quantity > 0);
  const valid = details.trim().length >= 5 && (kind !== "return" || chosenItems);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || create.isPending) return;
    create.mutate();
  };
  const idPrefix = `case-${shopOrder.id}`;

  return (
    <form onSubmit={submit} className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
      <fieldset>
        <legend className="font-medium text-gray-800">What do you need?</legend>
        <div className="mt-2 flex flex-wrap gap-3">
          {kinds.map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${idPrefix}-kind`}
                checked={kind === option}
                onChange={() => {
                  setKind(option);
                  setReason(REASONS[option][0]);
                }}
                className="accent-brand"
              />
              {option === "cancellation" ? "Cancel this order" : option === "return" ? "Return items" : "Ask Ebuy to step in"}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === "return" && (
        <fieldset>
          <legend className="font-medium text-gray-800">Which items?</legend>
          <ul className="mt-2 space-y-2">
            {shopOrder.items.filter((item) => (returnable.get(item.id) ?? 0) > 0).map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <label htmlFor={`${idPrefix}-qty-${item.id}`}>{item.title}</label>
                <select
                  id={`${idPrefix}-qty-${item.id}`}
                  value={quantities[item.id] ?? 0}
                  onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: Number(event.target.value) }))}
                  className="rounded border border-gray-300 px-2 py-1"
                >
                  {Array.from({ length: (returnable.get(item.id) ?? 0) + 1 }, (_, quantity) => (
                    <option key={quantity} value={quantity}>{quantity}</option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <label className="block">
        <span className="font-medium text-gray-800">Reason</span>
        <select value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 block w-full rounded border border-gray-300 px-2 py-1.5">
          {REASONS[kind].map((code) => (
            <option key={code} value={code}>{REASON_TEXT[code]}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="font-medium text-gray-800">Tell the {kind === "dispute" ? "Ebuy team" : "shop"} what happened</span>
        <textarea rows={3} maxLength={2000} value={details} onChange={(event) => setDetails(event.target.value)}
          className="mt-1 block w-full rounded border border-gray-300 px-2 py-1.5 outline-none focus:border-brand" />
      </label>
      {kind === "dispute" && (
        <p className="text-gray-600">
          Ebuy reviews both sides and decides. Use this if the shop declined your request, has not answered, or the order did not
          arrive.
        </p>
      )}
      {kind === "return" && order.paymentMethod === "cash_on_delivery" && (
        <p className="text-gray-600">You paid on delivery, so the shop refunds you directly once it has the items.</p>
      )}
      {create.isError && <p role="alert" className="text-red-600">{apiErrorMessage(create.error, "Your request could not be sent.")}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={!valid || create.isPending}
          className="rounded-lg bg-brand px-4 py-2 font-medium text-white hover:bg-brand-dark disabled:opacity-50">
          {create.isPending ? "Sending…" : "Send"}
        </button>
        <button type="button" onClick={onDone} className="text-gray-600 underline">Cancel</button>
      </div>
    </form>
  );
};

/** One request or dispute: status, the shop's answer, the refund and the conversation. */
const CaseCard = ({ item, orderId, currency }: { item: OrderCase; orderId: string; currency: string }) => {
  const queryClient = useQueryClient();
  const open = OPEN_CASE_STATUSES.includes(item.status);
  const [reply, setReply] = useState("");
  const thread = useQuery({ queryKey: caseKeys.thread(item.id), queryFn: () => fetchCaseThread(item.id), refetchInterval: open ? 30_000 : false });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: caseKeys.forOrder(orderId) });
    queryClient.invalidateQueries({ queryKey: caseKeys.thread(item.id) });
  };
  const send = useMutation({ mutationFn: () => sendCaseMessage(item.id, reply.trim()), onSuccess: () => setReply(""), onSettled: refresh });
  const withdraw = useMutation({ mutationFn: () => withdrawCase(item.id), onSettled: refresh });
  const money = (amount: number) => formatMoney(amount, currency);

  return (
    <article className="mt-3 rounded-lg border border-gray-200 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold">{KIND_TEXT[item.kind]}</h4>
        <span className={`rounded-full px-2 py-0.5 text-xs ${open ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-700"}`}>
          {STATUS_TEXT[item.status]}
        </span>
      </div>
      <p className="mt-1 text-gray-600">
        {REASON_TEXT[item.reason] ?? item.reason} · {formatOrderDate(item.createdAt)}
      </p>
      {item.items && (
        <p className="mt-1 text-gray-600">Items: {item.items.map((line) => `${line.title} × ${line.quantity}`).join(", ")}</p>
      )}
      <p className="mt-2 whitespace-pre-wrap text-gray-800">{item.details}</p>
      {item.sellerResponse && <p className="mt-2 text-gray-700"><span className="font-medium">The shop:</span> {item.sellerResponse}</p>}
      {item.outcomeNote && <p className="mt-2 text-gray-700"><span className="font-medium">Ebuy&apos;s decision:</span> {item.outcomeNote}</p>}
      {item.refund ? (
        <p className="mt-2 font-medium text-green-700">
          Refund of {money(item.refund.amount)} {item.refund.refundedAt ? `sent ${formatOrderDate(item.refund.refundedAt)}` : "is being processed"}
        </p>
      ) : (
        item.refundAmount !== null &&
        ["requested", "approved"].includes(item.status) && <p className="mt-2 text-gray-600">Refund if accepted: {money(item.refundAmount)}</p>
      )}

      {thread.data && thread.data.messages.length > 0 && (
        <ol aria-label="Messages" className="mt-3 space-y-2 border-t border-gray-100 pt-3">
          {thread.data.messages.map((message) => (
            <li key={message.id}>
              <span className="text-xs text-gray-500">
                {message.author === "buyer" ? "You" : message.author === "seller" ? "The shop" : "Ebuy"} · {formatOrderDate(message.createdAt)}
              </span>
              <p className="whitespace-pre-wrap">{message.body}</p>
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
            placeholder="Add a message" className="flex-1 rounded border border-gray-300 px-2 py-1.5 outline-none focus:border-brand" />
          <button type="submit" disabled={!reply.trim() || send.isPending} className="rounded bg-brand px-3 py-1.5 text-white disabled:opacity-50">
            Send
          </button>
        </form>
      )}
      {(send.isError || withdraw.isError) && (
        <p role="alert" className="mt-2 text-red-600">{apiErrorMessage(send.error ?? withdraw.error, "That did not work. Please try again.")}</p>
      )}
      {open && (
        <button
          type="button"
          disabled={withdraw.isPending}
          onClick={() => {
            if (window.confirm("Withdraw this request?")) withdraw.mutate();
          }}
          className="mt-3 text-gray-600 underline disabled:opacity-50"
        >
          Withdraw
        </button>
      )}
    </article>
  );
};

/** Cancellation, return and dispute help for one shop's part of an order. */
const OrderHelp = ({ order, shopOrder, cases, policy }: { order: Order; shopOrder: ShopOrder; cases: OrderCase[]; policy: CasePolicy }) => {
  const queryClient = useQueryClient();
  const [starting, setStarting] = useState(false);
  const mine = cases.filter((item) => item.shopOrderId === shopOrder.id);
  const hasOpen = mine.some((item) => OPEN_CASE_STATUSES.includes(item.status));
  const overdue = overdueRequest(mine, policy);
  // While a request is open, the only new step is taking an overdue one to Ebuy.
  const kinds: CaseKind[] = hasOpen ? (overdue ? ["dispute"] : []) : availableKinds(order, shopOrder, mine, policy);
  const returnable = returnableQuantities(shopOrder, mine);

  return (
    <div className="mt-5 border-t border-gray-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-700">Problem with this order?</h3>
        {!starting && kinds.length > 0 && (
          <button type="button" onClick={() => setStarting(true)} className="text-sm text-brand hover:underline">
            {overdue
              ? "The shop has not acted: ask Ebuy to step in"
              : kinds.includes("cancellation")
                ? "Cancel, return or get help"
                : kinds.includes("return")
                  ? "Return items or get help"
                  : "Get help from Ebuy"}
          </button>
        )}
      </div>
      {starting && (
        <NewCase
          order={order}
          shopOrder={shopOrder}
          kinds={kinds}
          returnable={returnable}
          onDone={() => {
            setStarting(false);
            queryClient.invalidateQueries({ queryKey: caseKeys.forOrder(order.id) });
          }}
        />
      )}
      {mine.map((item) => (
        <CaseCard key={item.id} item={item} orderId={order.id} currency={order.currency} />
      ))}
    </div>
  );
};

export const useOrderCases = (orderId: string, enabled: boolean) =>
  useQuery({ queryKey: caseKeys.forOrder(orderId), queryFn: () => fetchOrderCases(orderId), enabled });

export default OrderHelp;
