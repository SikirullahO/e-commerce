"use client";

import React, { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime } from "apps/admin-ui/src/shared/format";

/**
 * Actions an assistant prepared that need an administrator's review. The
 * list holds only requests this admin's permissions cover; the server
 * re-checks everything when they approve, and an admin never sees an
 * Approve button work on their own request.
 */

interface ApprovalRequest {
  id: string;
  agent: string;
  action: string;
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  policyChecks: string[];
  risk: "low" | "medium" | "high";
  status: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  error: string | null;
  actor: { type: string; id: string };
  decidedBy: { type: string; id: string } | null;
}

const STATUSES = [
  { value: "pending", label: "Waiting" },
  { value: "completed", label: "Done" },
  { value: "rejected", label: "Rejected" },
  { value: "failed", label: "Failed" },
  { value: "expired", label: "Expired" },
] as const;

const RISK_STYLE: Record<ApprovalRequest["risk"], string> = {
  low: "bg-slate-700 text-slate-200",
  medium: "bg-amber-500/15 text-amber-300",
  high: "bg-red-500/15 text-red-300",
};

const ACTION_LABEL: Record<string, string> = {
  suspend_seller: "Suspend seller",
  take_down_product: "Take down product",
};

const show = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : String(value));

const RequestCard = ({ request, mine }: { request: ApprovalRequest; mine: boolean }) => {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      axiosInstance.post(`/agent/api/admin/approval-requests/${request.id}/${decision}`, note.trim() ? { note: note.trim() } : {}),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin-ai-requests"] }),
  });
  const pending = request.status === "pending";
  const noteId = `note-${request.id}`;

  return (
    <li className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-white">{ACTION_LABEL[request.action] ?? request.action}</span>
        <span className={`rounded px-2 py-0.5 text-xs ${RISK_STYLE[request.risk]}`}>{request.risk} risk</span>
        <span className="text-xs text-slate-400">
          Requested {formatDateTime(request.createdAt)} through the {request.agent} assistant
          {pending ? ` · expires ${formatDateTime(request.expiresAt)}` : ""}
        </span>
      </div>
      <p className="mt-2 text-white">{request.summary}</p>
      {request.changes.length > 0 && (
        <dl className="mt-2 space-y-1">
          {request.changes.map((change) => (
            <div key={change.field} className="text-slate-300">
              <dt className="inline text-slate-400">{change.field}: </dt>
              <dd className="inline">
                {show(change.from)} → {show(change.to)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {request.reason && (
        <p className="mt-3 rounded bg-slate-950 p-3 text-slate-300">
          <span className="block text-xs uppercase tracking-wide text-slate-500">Reason given (written by the assistant; check it)</span>
          {request.reason}
        </p>
      )}
      {request.policyChecks.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-slate-400">
          {request.policyChecks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
      )}

      {pending ? (
        mine ? (
          <p className="mt-4 text-amber-300">You asked for this, so another administrator must review it.</p>
        ) : (
          <div className="mt-4 space-y-2">
            <label htmlFor={noteId} className="block text-xs text-slate-400">
              Note (optional, kept with the decision)
            </label>
            <textarea
              id={noteId}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={decide.isPending}
                onClick={() => window.confirm(`${request.summary}\n\nApprove and carry this out now?`) && decide.mutate("approve")}
                className="rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {decide.isPending && decide.variables === "approve" ? "Approving…" : "Approve"}
              </button>
              <button
                type="button"
                disabled={decide.isPending}
                onClick={() => decide.mutate("reject")}
                className="rounded-lg border border-slate-600 px-4 py-2 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                {decide.isPending && decide.variables === "reject" ? "Rejecting…" : "Reject"}
              </button>
            </div>
          </div>
        )
      ) : (
        <p className="mt-4 text-slate-400">
          {request.status === "completed" ? "Done" : request.status[0].toUpperCase() + request.status.slice(1)}
          {request.decidedAt ? ` ${formatDateTime(request.decidedAt)}` : ""}
          {request.decisionNote ? ` · Note: ${request.decisionNote}` : ""}
          {request.error ? ` · ${request.error}` : ""}
        </p>
      )}
      {decide.isError && (
        <p role="alert" className="mt-2 text-red-400">{errorMessage(decide.error, "That could not be done. Please try again.")}</p>
      )}
    </li>
  );
};

const AiRequestsPage = () => {
  const { admin } = useAdmin();
  const [status, setStatus] = useState<(typeof STATUSES)[number]["value"]>("pending");
  const list = useQuery({
    queryKey: ["admin-ai-requests", status],
    queryFn: async () =>
      (await axiosInstance.get<{ approvals: ApprovalRequest[] }>("/agent/api/admin/approval-requests", { params: { status, limit: 50 } })).data
        .approvals,
    placeholderData: keepPreviousData,
  });

  return (
    <div className="max-w-4xl space-y-6 text-white">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ShieldCheck aria-hidden /> AI requests
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Actions an assistant prepared for review. Check the facts before approving: the reason is written by an AI. Only
          requests your permissions cover are shown, and nobody can approve their own request.
        </p>
      </div>
      <div role="tablist" aria-label="Request status" className="flex gap-4 border-b border-slate-800">
        {STATUSES.map((option) => (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={status === option.value}
            onClick={() => setStatus(option.value)}
            className={`-mb-px border-b-2 px-1 pb-3 text-sm font-semibold ${
              status === option.value ? "border-sky-500 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {list.isError ? (
        <p role="alert" className="text-red-400">{errorMessage(list.error, "The requests could not be loaded.")}</p>
      ) : !list.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading requests" />
      ) : list.data.length === 0 ? (
        <p className="text-slate-400">Nothing here.</p>
      ) : (
        <ul className="space-y-4" aria-busy={list.isFetching}>
          {list.data.map((request) => (
            <RequestCard key={request.id} request={request} mine={request.actor.type === "admin" && request.actor.id === admin?.id} />
          ))}
        </ul>
      )}
    </div>
  );
};

export default AiRequestsPage;
