"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { FormEvent, KeyboardEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Flag, Loader2, MessageCircle, Send } from "lucide-react";
import { chatErrorMessage, useChatThread } from "packages/components/chat/use-chat-thread";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import {
  fetchSellerConversations,
  findConversationForOrder,
  messageBuyerAboutOrder,
  reportSellerConversation,
  SELLER_CHAT_BASE,
  sellerChatKeys,
} from "apps/seller-ui/src/shared/modules/chat/chat-api";

const LIST_POLL_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STOREFRONT = process.env.NEXT_PUBLIC_USER_UI_LINK;

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

/** The message box: Enter sends, Shift+Enter adds a line. */
const Composer = ({ onSend, placeholder, contextLabel }: { onSend: (body: string) => Promise<void>; placeholder: string; contextLabel?: string | null }) => {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(body);
      setText("");
    } catch (err) {
      setError(chatErrorMessage(err, "Your message could not be sent."));
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <form onSubmit={submit} className="border-t border-slate-800 p-3">
      {contextLabel && <p className="mb-2 text-xs text-slate-400">About: {contextLabel}</p>}
      {error && <p role="alert" className="mb-2 text-sm text-red-400">{error}</p>}
      <div className="flex items-end gap-2">
        <label htmlFor="chat-message" className="sr-only">Message</label>
        <textarea
          id="chat-message"
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
        />
        <button type="submit" disabled={sending || !text.trim()} aria-label="Send message"
          className="flex h-11 w-11 items-center justify-center rounded-lg bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50">
          {sending ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
        </button>
      </div>
    </form>
  );
};

const ReportButton = ({ conversationId, reported, onReported }: { conversationId: string; reported: boolean; onReported: () => void }) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (reported) return <span className="text-xs text-slate-500">Reported to Ebuy</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-300">
        <Flag size={13} aria-hidden="true" /> Report
      </button>
    );
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || reason.trim().length < 5) return;
    setBusy(true);
    setError(null);
    try {
      await reportSellerConversation(conversationId, reason.trim());
      setOpen(false);
      onReported();
    } catch (err) {
      setError(chatErrorMessage(err, "The report could not be sent."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="absolute right-3 top-12 z-10 w-72 space-y-2 rounded-lg border border-slate-700 bg-slate-900 p-3 text-sm shadow-lg">
      <label htmlFor="report-reason" className="block text-slate-300">What is wrong? Ebuy will read this conversation.</label>
      <textarea id="report-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
        className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white outline-none focus:border-sky-500" />
      {error && <p role="alert" className="text-red-400">{error}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={busy || reason.trim().length < 5} className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50">
          {busy ? "Sending…" : "Report"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-slate-400 underline">Cancel</button>
      </div>
    </form>
  );
};

/** One conversation with a buyer. */
const Thread = ({
  conversationId,
  onChange,
  context,
}: {
  conversationId: string;
  onChange: () => void;
  /** The order the next message is about (from "Message buyer"). */
  context: { orderId: string; label: string | null } | null;
}) => {
  const thread = useChatThread(axiosInstance, SELLER_CHAT_BASE, conversationId, onChange);
  const [pending, setPending] = useState(context);
  const contextOrderId = context?.orderId;
  const contextLabel = context?.label;
  useEffect(() => {
    setPending(contextOrderId ? { orderId: contextOrderId, label: contextLabel ?? null } : null);
  }, [conversationId, contextOrderId, contextLabel]);
  const bottom = useRef<HTMLLIElement>(null);
  const newestId = thread.messages.at(-1)?.id;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [newestId]);

  if (thread.loadError) return <p role="alert" className="p-6 text-sm text-red-400">{thread.loadError}</p>;
  if (thread.loading || !thread.conversation) {
    return <div className="p-6"><Loader2 className="animate-spin text-slate-400" aria-label="Loading conversation" /></div>;
  }
  const { conversation } = thread;
  return (
    <div className="relative flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <span className="font-semibold text-white">{conversation.buyer.name}</span>
        <ReportButton conversationId={conversation.id} reported={conversation.reported} onReported={() => void thread.refresh()} />
      </header>
      <ol aria-label={`Messages with ${conversation.buyer.name}`} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {thread.hasOlder && (
          <li className="text-center">
            <button type="button" onClick={() => void thread.loadOlder()} disabled={thread.loadingOlder}
              className="text-xs text-sky-400 underline disabled:opacity-50">
              {thread.loadingOlder ? "Loading…" : "Show earlier messages"}
            </button>
          </li>
        )}
        {thread.messages.map((message) => {
          const mine = message.sender === "seller";
          const seen = mine && message.id <= conversation.otherLastReadId;
          return (
            <li key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-100"}`}>
                {message.product &&
                  (STOREFRONT ? (
                    <a href={`${STOREFRONT}/product/${message.product.slug}`} target="_blank" rel="noreferrer"
                      className="mb-1 block text-xs underline opacity-80">About: {message.product.title}</a>
                  ) : (
                    <span className="mb-1 block text-xs opacity-80">About: {message.product.title}</span>
                  ))}
                {message.order && (
                  <Link href="/dashboard/orders" className="mb-1 block text-xs underline opacity-80">
                    About order {message.order.orderNumber}
                  </Link>
                )}
                {/* Plain text only: never rendered as HTML. */}
                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                <p className={`mt-1 text-[11px] ${mine ? "text-white/70" : "text-slate-400"}`}>
                  <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                  {seen && " · Seen"}
                </p>
              </div>
            </li>
          );
        })}
        {thread.messages.length === 0 && <li className="text-center text-sm text-slate-400">No messages yet.</li>}
        <li ref={bottom} aria-hidden="true" />
      </ol>
      <Composer
        placeholder={`Reply to ${conversation.buyer.name}`}
        contextLabel={pending?.label}
        onSend={async (body) => {
          await thread.send(body, pending ? { orderId: pending.orderId } : undefined);
          setPending(null);
        }}
      />
    </div>
  );
};

const Inbox = () => {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const conversationId = UUID.test(params.get("c") ?? "") ? params.get("c") : null;
  const orderId = UUID.test(params.get("orderId") ?? "") ? params.get("orderId") : null;
  const about = params.get("about");

  const conversations = useQuery({
    queryKey: sellerChatKeys.list,
    queryFn: fetchSellerConversations,
    refetchInterval: LIST_POLL_MS,
  });
  // "Message buyer" on an order opens the existing conversation with that buyer, if any.
  const existing = useQuery({
    queryKey: ["seller-chat-for-order", orderId],
    queryFn: () => findConversationForOrder(orderId!),
    enabled: Boolean(orderId && !conversationId),
  });
  useEffect(() => {
    if (!existing.data || conversationId) return;
    const next = new URLSearchParams({ c: existing.data, orderId: orderId! });
    if (about) next.set("about", about);
    router.replace(`/dashboard/inbox?${next.toString()}`);
  }, [existing.data, conversationId, orderId, about, router]);

  const refreshLists = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: sellerChatKeys.list });
    queryClient.invalidateQueries({ queryKey: sellerChatKeys.unread });
  }, [queryClient]);

  const showing = Boolean(conversationId || orderId);

  return (
    <div className="w-full p-8 text-white">
      <h1 className="text-2xl font-semibold">Inbox</h1>
      <p className="mt-1 text-sm text-slate-400">Messages from buyers. Reply here; buyers see your shop name.</p>
      <div className="mt-6 grid h-[70vh] min-h-[420px] overflow-hidden rounded-lg border border-slate-800 bg-slate-900 md:grid-cols-[300px_1fr]">
        <nav aria-label="Conversations" className={`overflow-y-auto border-r border-slate-800 ${showing ? "hidden md:block" : ""}`}>
          {conversations.isError ? (
            <p role="alert" className="p-4 text-sm text-red-400">Conversations could not be loaded.</p>
          ) : !conversations.data ? (
            <div className="p-4"><Loader2 className="animate-spin text-slate-400" aria-label="Loading conversations" /></div>
          ) : conversations.data.length === 0 ? (
            <p className="p-4 text-sm text-slate-400">No messages yet. Buyers can message you from your products and shop page.</p>
          ) : (
            <ul>
              {conversations.data.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/dashboard/inbox?c=${c.id}`}
                    aria-current={c.id === conversationId ? "page" : undefined}
                    className={`block border-b border-slate-800 px-4 py-3 hover:bg-slate-800/60 ${c.id === conversationId ? "bg-slate-800/60" : ""}`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate ${c.unreadCount > 0 ? "font-semibold text-white" : "text-slate-200"}`}>{c.buyer.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">{formatTime(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-slate-400">
                        {c.lastMessage ? `${c.lastMessage.sender === "seller" ? "You: " : ""}${c.lastMessage.body}` : ""}
                      </span>
                      {c.unreadCount > 0 && (
                        <span className="rounded-full bg-sky-500 px-1.5 text-xs text-white">
                          {c.unreadCount}
                          <span className="sr-only"> unread</span>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <section aria-label="Conversation" className={`min-h-0 ${showing ? "" : "hidden md:block"}`}>
          {showing && (
            <Link href="/dashboard/inbox" className="flex items-center gap-1 px-4 pt-3 text-sm text-slate-400 md:hidden">
              <ArrowLeft size={14} aria-hidden="true" /> All conversations
            </Link>
          )}
          {conversationId ? (
            <Thread
              conversationId={conversationId}
              onChange={refreshLists}
              context={orderId ? { orderId, label: about } : null}
            />
          ) : orderId ? (
            existing.isError ? (
              <p role="alert" className="p-6 text-sm text-red-400">This order&apos;s buyer cannot be messaged.</p>
            ) : existing.isFetched && !existing.data ? (
              <div className="flex h-full flex-col">
                <header className="border-b border-slate-800 px-4 py-3 font-semibold">New message to the buyer</header>
                <p className="flex-1 px-4 py-6 text-sm text-slate-400">
                  Write to the buyer about {about ?? "this order"}. Never ask buyers to pay outside Ebuy.
                </p>
                <Composer
                  placeholder="Message the buyer"
                  contextLabel={about}
                  onSend={async (body) => {
                    const id = await messageBuyerAboutOrder(orderId, body);
                    refreshLists();
                    router.replace(`/dashboard/inbox?c=${id}`);
                  }}
                />
              </div>
            ) : (
              <div className="p-6"><Loader2 className="animate-spin text-slate-400" aria-label="Loading" /></div>
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-500">
              <MessageCircle size={40} aria-hidden="true" />
              <p className="text-sm">Choose a conversation</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

const InboxPage = () => (
  <Suspense fallback={null}>
    <Inbox />
  </Suspense>
);

export default InboxPage;
