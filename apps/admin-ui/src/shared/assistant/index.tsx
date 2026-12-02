"use client";

import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send, Sparkles, Trash2, X } from "lucide-react";
import {
  apiErrorMessage,
  AssistantMessage,
  assistantKeys,
  decideApproval,
  deleteConversation,
  fetchAssistant,
  PendingApproval,
  sendAssistantMessage,
} from "apps/admin-ui/src/api/assistant";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";

const MAX_MESSAGE = 1000;

const show = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : String(value));

/** An action the assistant prepared: the exact before and after; nothing happens until someone approves it. */
const ApprovalCard = ({ approval, onDone }: { approval: PendingApproval; onDone: (text: string) => void }) => {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: "confirm" | "cancel") => decideApproval(approval.id, decision),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: assistantKeys.state });
      switch (result.status) {
        case "completed":
          return onDone("Done.");
        case "approved":
        case "executing":
          return onDone("Confirmed. It is being done now.");
        case "cancelled":
          return onDone("Withdrawn. Nothing was changed.");
        case "expired":
          return onDone("That request expired. Nothing was changed. Ask again if you still want it.");
        default:
          return onDone(result.error ?? "That could not be done. Nothing was changed.");
      }
    },
  });
  return (
    <div className="rounded-lg border border-sky-800 bg-sky-950/40 p-3 text-sm">
      <p className="font-medium text-white">{approval.summary}</p>
      {approval.changes && approval.changes.length > 0 && (
        <dl className="mt-2 space-y-1 text-slate-300">
          {approval.changes.map((change) => (
            <div key={change.field}>
              <dt className="text-xs uppercase tracking-wide text-slate-400">{change.field}</dt>
              <dd className="whitespace-pre-wrap">
                <span className="text-slate-400 line-through">{show(change.from)}</span>
                <span aria-hidden> → </span>
                <span className="sr-only"> changes to </span>
                <span className="text-white">{show(change.to)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {approval.approver === "actor" ? (
        <>
          <p className="mt-2 text-slate-400">Nothing changes until you confirm.</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={decide.isPending}
              onClick={() => decide.mutate("confirm")}
              className="rounded-md bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {decide.isPending && decide.variables === "confirm" ? "Confirming…" : "Confirm"}
            </button>
            <button
              type="button"
              disabled={decide.isPending}
              onClick={() => decide.mutate("cancel")}
              className="rounded-md border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              Not now
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-slate-400">Waiting for another administrator to review it. You cannot approve your own request.</p>
          <button
            type="button"
            disabled={decide.isPending}
            onClick={() => decide.mutate("cancel")}
            className="mt-2 rounded-md border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            {decide.isPending ? "Withdrawing…" : "Withdraw request"}
          </button>
        </>
      )}
      {decide.isError && (
        <p role="alert" className="mt-2 text-red-400">
          {apiErrorMessage(decide.error, "That could not be done. Please try again.")}
        </p>
      )}
    </div>
  );
};

/**
 * The administrator's operations assistant: analytics, alerts, seller and
 * listing checks, disputes and AI activity, within the admin's permissions.
 * Moderation actions it prepares wait for another administrator's review.
 */
const AdminAssistant = () => {
  const { admin } = useAdmin();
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

  const state = useQuery({ queryKey: assistantKeys.state, queryFn: fetchAssistant, enabled: Boolean(admin) && open });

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
    if (open) dialogRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const ready = Boolean(state.data?.enabled);
  useEffect(() => {
    if (open && ready) inputRef.current?.focus();
  }, [open, ready]);

  // A different account signed in (or out): never show the previous one's conversation.
  const adminId: string | undefined = admin?.id;
  const activeAdmin = useRef(adminId);
  activeAdmin.current = adminId;
  useEffect(() => {
    setSessionId(null);
    setMessages([]);
    setApprovals([]);
    setLoaded(false);
    queryClient.removeQueries({ queryKey: assistantKeys.state });
  }, [adminId, queryClient]);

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

  if (!admin) return null;

  const submit = () => {
    const message = draft.trim();
    if (!message || send.isPending) return;
    const id = `u-${Date.now()}`;
    const sentBy = adminId;
    setMessages((current) => [...current, { id, role: "user", content: message }]);
    setDraft("");
    send.mutate(
      { message, sessionId },
      {
        onSuccess: (data) => {
          if (activeAdmin.current !== sentBy) return;
          setSessionId(data.sessionId);
          setMessages((current) => [...current, { id: `a-${Date.now()}`, role: "assistant", content: data.reply }]);
          setApprovals((current) => [...current.filter((a) => !data.approvals.some((b) => b.id === a.id)), ...data.approvals]);
        },
        onError: () => {
          if (activeAdmin.current !== sentBy) return;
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
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-sky-600 px-4 py-3 font-medium text-white shadow-lg hover:bg-sky-500"
        >
          <Sparkles size={18} aria-hidden />
          Operations assistant
        </button>
      )}
      {open && (
        <section
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-label="Ebuy operations assistant"
          className="fixed bottom-0 right-0 z-50 flex h-[min(640px,100dvh)] w-full flex-col border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl outline-none sm:bottom-5 sm:right-5 sm:w-[420px] sm:rounded-xl"
        >
          <header className="flex items-center justify-between border-b border-slate-700 px-4 py-3">
            <div>
              <h2 className="font-semibold text-white">Operations assistant</h2>
              <p className="text-xs text-slate-400">AI analysis within your permissions. Actions need another admin&apos;s approval.</p>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                aria-label="Delete this conversation"
                disabled={clear.isPending || (!sessionId && messages.length === 0)}
                onClick={() => window.confirm("Delete this conversation?") && clear.mutate()}
                className="rounded p-2 text-slate-400 hover:bg-slate-800 disabled:opacity-40"
              >
                <Trash2 size={16} aria-hidden />
              </button>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded p-2 text-slate-400 hover:bg-slate-800">
                <X size={16} aria-hidden />
              </button>
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
            {state.isLoading && <Loader2 className="mx-auto animate-spin text-slate-500" aria-label="Loading" />}
            {state.isError && <p role="alert" className="text-red-400">The assistant could not be loaded.</p>}
            {state.data && !state.data.enabled && <p className="text-slate-400">The operations assistant is not available right now.</p>}
            {loaded && messages.length === 0 && state.data?.enabled && (
              <p className="text-slate-400">
                Try: &quot;What needs attention today?&quot;, &quot;How is the marketplace doing this month?&quot; or &quot;How are the assistants being used?&quot;
              </p>
            )}
            {messages.map((message) => (
              <p
                key={message.id}
                className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 ${
                  message.role === "user" ? "ml-auto bg-sky-700 text-white" : "bg-slate-800 text-slate-100"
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
              <p className="flex items-center gap-2 text-slate-400">
                <Loader2 size={14} className="animate-spin" aria-hidden /> Thinking…
              </p>
            )}
            {send.isError && (
              <p role="alert" className="text-red-400">{apiErrorMessage(send.error, "Your message could not be sent. Please try again.")}</p>
            )}
            <div ref={endRef} />
          </div>

          <form
            className="flex items-end gap-2 border-t border-slate-700 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label htmlFor="admin-assistant-input" className="sr-only">Message the operations assistant</label>
            <textarea
              id="admin-assistant-input"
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
              placeholder="Ask about orders, sellers, listings or alerts"
              className="flex-1 resize-none rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={send.isPending || !draft.trim() || !state.data?.enabled}
              className="rounded-lg bg-sky-600 p-2.5 text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Send size={16} aria-hidden />
            </button>
          </form>
        </section>
      )}
    </>
  );
};

export default AdminAssistant;
