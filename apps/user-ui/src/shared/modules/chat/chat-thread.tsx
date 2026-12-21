"use client";

import Link from "next/link";
import React, { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { Flag, Loader2, Send } from "lucide-react";
import {
  ChatMessage,
  chatErrorMessage,
  useChatThread,
} from "packages/components/chat/use-chat-thread";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";
import { CHAT_BASE, reportConversation } from "apps/user-ui/src/api/chat";

const MAX_LENGTH = 2000;

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

/** What a message is about: a product or order, shown above its text. */
export const MessageContext = ({ message, orderHref }: { message: ChatMessage; orderHref?: (id: string) => string }) => (
  <>
    {message.product && (
      <Link href={`/product/${message.product.slug}`} className="mb-1 block text-xs underline opacity-80">
        About: {message.product.title}
      </Link>
    )}
    {message.order &&
      (orderHref ? (
        <Link href={orderHref(message.order.id)} className="mb-1 block text-xs underline opacity-80">
          About order {message.order.orderNumber}
        </Link>
      ) : (
        <span className="mb-1 block text-xs opacity-80">About order {message.order.orderNumber}</span>
      ))}
  </>
);

/** The message box: Enter sends, Shift+Enter adds a line. */
export const Composer = ({
  onSend,
  placeholder = "Write a message",
  contextLabel,
}: {
  onSend: (body: string) => Promise<void>;
  placeholder?: string;
  contextLabel?: string | null;
}) => {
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
    <form onSubmit={submit} className="border-t border-gray-100 p-3">
      {contextLabel && <p className="mb-2 text-xs text-gray-500">About: {contextLabel}</p>}
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex items-end gap-2">
        <label htmlFor="chat-message" className="sr-only">Message</label>
        <textarea
          id="chat-message"
          rows={2}
          maxLength={MAX_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="min-h-[44px] flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-brand"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          aria-label="Send message"
          className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand text-white hover:bg-brand-dark disabled:opacity-50"
        >
          {sending ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
        </button>
      </div>
    </form>
  );
};

/** Report the conversation to Ebuy. */
const ReportButton = ({ conversationId, reported, onReported }: { conversationId: string; reported: boolean; onReported: () => void }) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (reported) return <span className="text-xs text-gray-500">Reported to Ebuy</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600">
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
      await reportConversation(conversationId, reason.trim());
      setOpen(false);
      onReported();
    } catch (err) {
      setError(chatErrorMessage(err, "The report could not be sent."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="absolute right-3 top-12 z-10 w-72 space-y-2 rounded-lg border border-gray-200 bg-white p-3 text-sm shadow-lg">
      <label htmlFor="report-reason" className="block text-gray-700">What is wrong? Ebuy will read this conversation.</label>
      <textarea id="report-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
        className="w-full rounded border border-gray-300 px-2 py-1 outline-none focus:border-brand" />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={busy || reason.trim().length < 5} className="rounded bg-red-600 px-3 py-1 text-white disabled:opacity-50">
          {busy ? "Sending…" : "Report"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-gray-500 underline">Cancel</button>
      </div>
    </form>
  );
};

/** One conversation with a shop: messages, older pages, sending and reporting. */
const ChatThread = ({
  conversationId,
  onChange,
  context,
}: {
  conversationId: string;
  onChange: () => void;
  /** A product or order the next message is about (from "Message seller"). */
  context?: { productId?: string; orderId?: string; label?: string } | null;
}) => {
  const thread = useChatThread(axiosInstance, CHAT_BASE, conversationId, onChange);
  const [pendingContext, setPendingContext] = useState(context ?? null);
  const bottom = useRef<HTMLLIElement>(null);
  const newestId = thread.messages.at(-1)?.id;

  const { productId, orderId, label } = context ?? {};
  useEffect(() => {
    setPendingContext(productId || orderId ? { productId, orderId, label } : null);
  }, [conversationId, productId, orderId, label]);
  // Keep the newest message in view as messages arrive.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [newestId]);

  if (thread.loadError) return <p role="alert" className="p-6 text-sm text-red-600">{thread.loadError}</p>;
  if (thread.loading || !thread.conversation) {
    return <div className="p-6"><Loader2 className="animate-spin text-gray-400" aria-label="Loading conversation" /></div>;
  }
  const { conversation } = thread;

  return (
    <div className="relative flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
        <Link href={`/shop/${conversation.shop.id}`} className="font-semibold hover:underline">{conversation.shop.name}</Link>
        <ReportButton conversationId={conversation.id} reported={conversation.reported} onReported={() => void thread.refresh()} />
      </header>
      <ol aria-label={`Messages with ${conversation.shop.name}`} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {thread.hasOlder && (
          <li className="text-center">
            <button type="button" onClick={() => void thread.loadOlder()} disabled={thread.loadingOlder}
              className="text-xs text-brand underline disabled:opacity-50">
              {thread.loadingOlder ? "Loading…" : "Show earlier messages"}
            </button>
          </li>
        )}
        {thread.messages.map((message) => {
          const mine = message.sender === "buyer";
          const seen = mine && message.id <= conversation.otherLastReadId;
          return (
            <li key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-brand text-white" : "bg-gray-100 text-gray-900"}`}>
                <MessageContext message={message} orderHref={(id) => `/orders/${id}`} />
                {/* Plain text only: never rendered as HTML. */}
                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                <p className={`mt-1 text-[11px] ${mine ? "text-white/70" : "text-gray-500"}`}>
                  <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                  {seen && " · Seen"}
                </p>
              </div>
            </li>
          );
        })}
        {thread.messages.length === 0 && <li className="text-center text-sm text-gray-500">No messages yet.</li>}
        <li ref={bottom} aria-hidden="true" />
      </ol>
      <Composer
        contextLabel={pendingContext?.label}
        onSend={async (body) => {
          await thread.send(body, {
            ...(pendingContext?.productId ? { productId: pendingContext.productId } : {}),
            ...(pendingContext?.orderId ? { orderId: pendingContext.orderId } : {}),
          });
          setPendingContext(null);
        }}
      />
    </div>
  );
};

export default ChatThread;
