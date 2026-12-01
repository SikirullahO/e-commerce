"use client";

import React, { FormEvent, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime } from "apps/admin-ui/src/shared/format";

interface Report {
  id: string;
  conversationId: string;
  reportedBy: "buyer" | "seller";
  reason: string;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  buyerName: string;
  buyerEmail: string;
  shopName: string;
  messageCount: number;
}

interface Message {
  id: number;
  sender: "buyer" | "seller";
  body: string;
  createdAt: string;
  product: { title: string } | null;
  order: { orderNumber: string } | null;
}

const LIST_KEY = ["admin-chat-reports"];

/** One report: the conversation (opening it is recorded in the audit log) and resolving it. */
const ReportDetail = ({ report, onClose }: { report: Report; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const detail = useQuery({
    queryKey: ["admin-chat-report", report.id],
    queryFn: async () =>
      (await axiosInstance.get<{ report: Report & { upToMessageId: number }; messages: Message[] }>(`/api/admin/chat-reports/${report.id}`)).data,
    // Each open is an audited read of a private conversation: do not refetch silently.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const resolve = useMutation({
    mutationFn: () => axiosInstance.post(`/api/admin/chat-reports/${report.id}/resolve`, { note: note.trim() }),
    onSuccess: onClose,
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIST_KEY }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (resolve.isPending || note.trim().length < 5) return;
    resolve.mutate();
  };

  if (detail.isError) return <p role="alert" className="mt-3 text-sm text-red-400">{errorMessage(detail.error, "The conversation could not be loaded.")}</p>;
  if (!detail.data) return <Loader2 className="mt-3 animate-spin text-slate-400" aria-label="Loading conversation" />;
  const { messages } = detail.data;
  const upTo = detail.data.report.upToMessageId;

  return (
    <div className="mt-4 space-y-4">
      <ol aria-label="Conversation" className="max-h-[50vh] space-y-2 overflow-y-auto rounded-md border border-slate-700 bg-slate-950 p-3 text-sm">
        {messages.map((message) => (
          <li key={message.id} className={message.id > upTo ? "opacity-60" : ""}>
            <p className="text-xs text-slate-400">
              {message.sender === "buyer" ? `${report.buyerName} (buyer)` : `${report.shopName} (seller)`} ·{" "}
              {formatDateTime(message.createdAt)}
              {message.id > upTo && " · after the report"}
            </p>
            {(message.product || message.order) && (
              <p className="text-xs text-slate-500">
                About {message.product ? message.product.title : `order ${message.order?.orderNumber}`}
              </p>
            )}
            {/* Plain text only: never rendered as HTML. */}
            <p className="whitespace-pre-wrap break-words">{message.body}</p>
          </li>
        ))}
      </ol>
      {report.resolvedAt && (
        <button type="button" onClick={onClose} className="text-sm text-slate-400 underline">Close</button>
      )}
      {!report.resolvedAt && (
        <form onSubmit={submit} className="space-y-2">
          <label htmlFor={`note-${report.id}`} className="block text-sm text-slate-300">
            What did you do? (kept with the report and in the audit log)
          </label>
          <textarea id={`note-${report.id}`} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)}
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500" />
          {resolve.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(resolve.error, "The report could not be resolved.")}</p>}
          <div className="flex gap-3">
            <button type="submit" disabled={resolve.isPending || note.trim().length < 5}
              className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
              {resolve.isPending ? "Saving…" : "Resolve report"}
            </button>
            <button type="button" onClick={onClose} className="text-sm text-slate-400 underline">Close</button>
          </div>
        </form>
      )}
    </div>
  );
};

/**
 * Conversations a buyer or seller reported to Ebuy. Admins only read chats
 * that were reported, and every read is recorded in the audit log.
 */
const ChatReportsPage = () => {
  const { can } = useAdmin();
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<string | null>(null);
  const reports = useQuery({
    queryKey: [...LIST_KEY, status, page],
    queryFn: async () =>
      (await axiosInstance.get<{ reports: Report[]; hasMore: boolean }>("/api/admin/chat-reports", { params: { status, page } })).data,
    placeholderData: keepPreviousData,
    enabled: can("moderate_chats"),
  });

  if (!can("moderate_chats")) return <p className="text-slate-300">Your role does not include reported chats.</p>;

  return (
    <div>
      <h1 className="text-2xl font-semibold">Reported chats</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Buyer–seller conversations reported to Ebuy. Opening one lets you read it and is recorded in the audit log;
        other conversations stay private.
      </p>
      <div role="tablist" aria-label="Report status" className="mt-6 inline-flex gap-1 rounded-lg bg-slate-900 p-1">
        {(["open", "resolved"] as const).map((value) => (
          <button key={value} type="button" role="tab" aria-selected={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
              setOpened(null);
            }}
            className={`rounded-md px-3 py-1.5 text-sm ${status === value ? "bg-sky-600 text-white" : "text-slate-300 hover:bg-slate-800"}`}>
            {value === "open" ? "Open" : "Resolved"}
          </button>
        ))}
      </div>

      <section aria-label="Reports" className="mt-4 space-y-3">
        {reports.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(reports.error, "Reports could not be loaded.")}</p>
        ) : !reports.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading reports" />
        ) : reports.data.reports.length === 0 ? (
          <p className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
            <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" />
            {status === "open" ? "No open reports." : "No resolved reports yet."}
          </p>
        ) : (
          reports.data.reports.map((report) => (
            <article key={report.id} className="rounded-lg border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {report.buyerName} <span className="font-normal text-slate-400">and</span> {report.shopName}
                  </p>
                  <p className="text-xs text-slate-400">
                    Reported by the {report.reportedBy} · {formatDateTime(report.createdAt)} · {report.messageCount} messages · {report.buyerEmail}
                  </p>
                  <p className="mt-2 text-sm text-slate-200">&ldquo;{report.reason}&rdquo;</p>
                  {report.resolvedAt && (
                    <p className="mt-1 text-xs text-emerald-300">
                      Resolved {formatDateTime(report.resolvedAt)}: {report.resolutionNote}
                    </p>
                  )}
                </div>
                {opened !== report.id && (
                  <button type="button" onClick={() => setOpened(report.id)}
                    className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800">
                    Read conversation
                  </button>
                )}
              </div>
              {opened === report.id && <ReportDetail report={report} onClose={() => setOpened(null)} />}
            </article>
          ))
        )}
      </section>
      {reports.data && (page > 1 || reports.data.hasMore) && (
        <nav aria-label="Report pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || reports.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!reports.data.hasMore || reports.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </nav>
      )}
    </div>
  );
};

export default ChatReportsPage;
