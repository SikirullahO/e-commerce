"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send, Sparkles, Trash2, X } from "lucide-react";
import {
  AssistantMessage,
  assistantKeys,
  decideApproval,
  deleteConversation,
  fetchAssistant,
  PendingApproval,
  sendAssistantMessage,
} from "apps/user-ui/src/api/assistant";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import { CART_QUERY_KEY } from "apps/user-ui/src/hooks/useCart";
import useUser from "apps/user-ui/src/hooks/useUser";

const MAX_MESSAGE = 1000;

/** One suggested change waiting for the customer: nothing happens until they confirm. */
const ApprovalCard = ({ approval, onDone }: { approval: PendingApproval; onDone: (text: string) => void }) => {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: "confirm" | "cancel") => decideApproval(approval.id, decision),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: assistantKeys.state });
      // The request as it is now (a second tab may have decided it first).
      switch (result.status) {
        case "completed":
          return onDone("Done.");
        case "approved":
        case "executing":
          return onDone("Confirmed. It is being done now.");
        case "cancelled":
          return onDone("Cancelled. Nothing was changed.");
        case "expired":
          return onDone("That suggestion expired. Nothing was changed. Ask again if you still want it.");
        default:
          return onDone(result.error ?? "That could not be done. Nothing was changed.");
      }
    },
  });
  if (approval.approver !== "actor") {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        <p className="font-medium text-gray-900">{approval.summary}</p>
        <p className="mt-1 text-gray-600">Ebuy staff will review this.</p>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-brand/30 bg-brand/5 p-3 text-sm">
      <p className="font-medium text-gray-900">{approval.summary}</p>
      <p className="mt-1 text-gray-600">Nothing changes until you confirm.</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => decide.mutate("confirm")}
          className="rounded-md bg-brand px-3 py-1.5 font-medium text-white hover:bg-brand-dark disabled:opacity-50"
        >
          {decide.isPending && decide.variables === "confirm" ? "Confirming…" : "Confirm"}
        </button>
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => decide.mutate("cancel")}
          className="rounded-md border border-gray-300 px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50"
        >
          Not now
        </button>
      </div>
      {decide.isError && (
        <p role="alert" className="mt-2 text-red-600">
          {apiErrorMessage(decide.error, "That could not be done. Please try again.")}
        </p>
      )}
    </div>
  );
};

/**
 * The shopping assistant for signed-in customers: a button in the corner
 * that opens a chat panel. Suggested cart changes appear as cards the
 * customer confirms; the assistant never places orders or takes payment.
 */
const AssistantWidget = () => {
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [loaded, setLoaded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  const state = useQuery({ queryKey: assistantKeys.state, queryFn: fetchAssistant, enabled: Boolean(user) && open });

  // Load the latest conversation once, when the panel first opens.
  useEffect(() => {
    if (!state.data) return;
    // Pending requests are refreshed on every load (reopening the panel fetches
    // again): another tab, or another admin, may have decided them meanwhile.
    setApprovals(state.data.approvals);
    // The conversation itself is loaded once, then kept as it grows here.
    if (!loaded) {
      setSessionId(state.data.sessionId);
      setMessages(state.data.messages);
      setLoaded(true);
    }
  }, [state.data, loaded]);

  useEffect(() => {
    // Into the panel (the input may still be disabled while it loads).
    if (open) dialogRef.current?.focus();
    // Back to the button that opened it, for keyboard users.
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
    if (!open) return;
    // Escape closes it wherever focus is (e.g. after a confirm button went away).
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Then to the message box once the assistant is ready.
  const ready = Boolean(state.data?.enabled);
  useEffect(() => {
    if (open && ready) inputRef.current?.focus();
  }, [open, ready]);

  // A different person signed in (or out): never show the previous one's conversation.
  const userId: string | undefined = user?.id;
  const activeUser = useRef(userId);
  activeUser.current = userId;
  useEffect(() => {
    setSessionId(null);
    setMessages([]);
    setApprovals([]);
    setLoaded(false);
    queryClient.removeQueries({ queryKey: assistantKeys.state });
  }, [userId, queryClient]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, approvals]);

  const send = useMutation({ mutationFn: sendAssistantMessage });

  const clear = useMutation({
    mutationFn: () => (sessionId ? deleteConversation(sessionId) : Promise.resolve()),
    onSuccess: () => {
      setSessionId(null);
      setMessages([]);
      queryClient.invalidateQueries({ queryKey: assistantKeys.state });
    },
  });

  if (!user) return null;

  const submit = () => {
    const message = draft.trim();
    if (!message || send.isPending) return;
    const id = `u-${Date.now()}`;
    const sentBy = userId;
    setMessages((current) => [...current, { id, role: "user", content: message }]);
    setDraft("");
    send.mutate(
      { message, sessionId },
      {
        onSuccess: (data) => {
          // Signed out or switched account meanwhile: not this person's answer.
          if (activeUser.current !== sentBy) return;
          setSessionId(data.sessionId);
          setMessages((current) => [...current, { id: `a-${Date.now()}`, role: "assistant", content: data.reply }]);
          setApprovals((current) => [...current.filter((a) => !data.approvals.some((b) => b.id === a.id)), ...data.approvals]);
        },
        onError: () => {
          if (activeUser.current !== sentBy) return;
          // Not sent: take the bubble back and give the text back to edit or resend.
          setMessages((current) => current.filter((m) => m.id !== id));
          setDraft((current) => current || message);
        },
      },
    );
  };

  const settle = (id: string, text: string) => {
    setApprovals((current) => current.filter((a) => a.id !== id));
    setMessages((current) => [...current, { id: `s-${Date.now()}`, role: "assistant", content: text }]);
  };

  return (
    <>
      {!open && (
        <button
          ref={openerRef}
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 font-medium text-white shadow-lg hover:bg-brand-dark"
        >
          <Sparkles size={18} aria-hidden />
          Ask Ebuy
        </button>
      )}
      {open && (
        <section
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-label="Ebuy shopping assistant"
          className="fixed bottom-0 right-0 z-50 flex h-[min(600px,100dvh)] outline-none w-full flex-col border border-gray-200 bg-white shadow-2xl sm:bottom-5 sm:right-5 sm:w-[380px] sm:rounded-xl"
        >
          <header className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div>
              <h2 className="font-Poppins font-semibold text-gray-900">Shopping assistant</h2>
              <p className="text-xs text-gray-500">
                AI answers from Ebuy&apos;s catalogue and your orders.{" "}
                <Link href="/profile?tab=personalization" className="text-brand underline">What it remembers</Link>
              </p>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                aria-label="Delete this conversation"
                disabled={clear.isPending || (!sessionId && messages.length === 0)}
                onClick={() => window.confirm("Delete this conversation?") && clear.mutate()}
                className="rounded p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-40"
              >
                <Trash2 size={16} aria-hidden />
              </button>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded p-2 text-gray-500 hover:bg-gray-100">
                <X size={16} aria-hidden />
              </button>
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
            {state.isLoading && <Loader2 className="mx-auto animate-spin text-gray-400" aria-label="Loading" />}
            {state.isError && <p role="alert" className="text-red-600">The assistant could not be loaded.</p>}
            {state.data && !state.data.enabled && (
              <p className="text-gray-600">The shopping assistant is not available right now.</p>
            )}
            {loaded && messages.length === 0 && state.data?.enabled && (
              <p className="text-gray-600">
                Tell me what you need, for example: &quot;A laptop for programming under ₦500,000&quot;, or ask about your order.
              </p>
            )}
            {messages.map((message) => (
              <p
                key={message.id}
                className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 ${
                  message.role === "user" ? "ml-auto bg-brand text-white" : "bg-gray-100 text-gray-900"
                }`}
              >
                <span className="sr-only">{message.role === "user" ? "You: " : "Assistant: "}</span>
                {message.content}
              </p>
            ))}
            {approvals.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} onDone={(text) => settle(approval.id, text)} />
            ))}
            {send.isPending && (
              <p className="flex items-center gap-2 text-gray-500">
                <Loader2 size={14} className="animate-spin" aria-hidden /> Thinking…
              </p>
            )}
            {send.isError && (
              <p role="alert" className="text-red-600">
                {apiErrorMessage(send.error, "Your message could not be sent. Please try again.")}
              </p>
            )}
            <div ref={endRef} />
          </div>

          <form
            className="flex items-end gap-2 border-t border-gray-200 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label htmlFor="assistant-input" className="sr-only">Message the shopping assistant</label>
            <textarea
              id="assistant-input"
              ref={inputRef}
              rows={2}
              maxLength={MAX_MESSAGE}
              value={draft}
              disabled={!state.data?.enabled}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              placeholder="Ask about products or your orders"
              className="flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:outline-none disabled:bg-gray-50"
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={send.isPending || !draft.trim() || !state.data?.enabled}
              className="rounded-lg bg-brand p-2.5 text-white hover:bg-brand-dark disabled:opacity-50"
            >
              <Send size={16} aria-hidden />
            </button>
          </form>
          <p className="px-3 pb-2 text-[11px] text-gray-500">Never share card details or passwords here.</p>
        </section>
      )}
    </>
  );
};

export default AssistantWidget;
