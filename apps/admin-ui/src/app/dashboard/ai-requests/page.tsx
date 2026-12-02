"use client";

import React, { FormEvent, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Loader2, Lock, ShieldCheck } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin, { AdminPermission } from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, moneyFromMinor } from "apps/admin-ui/src/shared/format";

/**
 * The approval dashboard (specification §17). "To review" lists requests
 * this admin's permissions let them decide; "All requests" lets auditors
 * look at every assistant request, including customers' and sellers' own
 * confirmations, without being able to decide them; "Rules" shows who must
 * approve what. The server checks every permission again; the page only
 * hides what would be refused.
 */

type Status = "pending" | "approved" | "rejected" | "expired" | "cancelled" | "executing" | "completed" | "failed";

interface Person {
  type: string;
  id: string;
  name: string | null;
  email?: string | null;
}

interface ApprovalRequest {
  id: string;
  agent: "customer" | "seller" | "admin";
  action: string;
  resource: { type: string; id: string };
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  policyChecks: string[];
  risk: "low" | "medium" | "high";
  amountMinor: number | null;
  approver: "actor" | "admin";
  status: Status;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  error: string | null;
  params: Record<string, unknown>;
  expected: Record<string, unknown>;
  paramsHash: string;
  reviewPermission: string | null;
  requester: Person;
  decidedBy: Person | null;
  canDecide: boolean;
}

interface Detail {
  approval: ApprovalRequest & { result: unknown };
  events: { fromStatus: Status | null; toStatus: Status; by: { type: string; name: string | null }; details: Record<string, unknown>; createdAt: string }[];
}

interface Policy {
  action: string;
  description: string;
  mode: "confirm" | "review" | "forbidden";
  reviewPermission: string | null;
  reviewAboveMinor: number | null;
  expiresMinutes: number;
  updatedAt: string;
}

const STATUS_STYLE: Record<Status, string> = {
  pending: "bg-sky-500/15 text-sky-300",
  approved: "bg-sky-500/15 text-sky-300",
  executing: "bg-sky-500/15 text-sky-300",
  completed: "bg-emerald-500/15 text-emerald-300",
  rejected: "bg-slate-700 text-slate-300",
  cancelled: "bg-slate-700 text-slate-300",
  expired: "bg-slate-700 text-slate-300",
  failed: "bg-red-500/15 text-red-300",
};
const STATUS_TEXT: Record<Status, string> = {
  pending: "Waiting",
  approved: "Approved",
  executing: "Being done",
  completed: "Done",
  rejected: "Rejected",
  cancelled: "Withdrawn",
  expired: "Expired",
  failed: "Failed",
};
const RISK_STYLE = { low: "bg-slate-700 text-slate-200", medium: "bg-amber-500/15 text-amber-300", high: "bg-red-500/15 text-red-300" };
const AGENT_TEXT = { customer: "Shopping assistant", seller: "Business assistant", admin: "Operations assistant" };
/** Every action an assistant can propose today (the filter also adds any it sees in the list). */
const KNOWN_ACTIONS = [
  "add_to_cart",
  "update_product_stock",
  "change_product_price",
  "update_product_description",
  "publish_product",
  "suspend_seller",
  "take_down_product",
  "issue_refund",
];
/** Actions agents may never take, whatever the rules say (the database refuses them too). */
const NEVER_BY_AGENT = new Set(["initiate_payment", "change_payout_details", "modify_admin_permissions", "change_platform_settings"]);
const PERMISSIONS: AdminPermission[] = [
  "manage_sellers",
  "moderate_products",
  "manage_refunds",
  "manage_disputes",
  "manage_payouts",
  "moderate_chats",
  "manage_categories",
  "view_orders",
  "view_dashboard",
  "view_audit_log",
  "manage_admins",
];

const show = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value));
const actionText = (action: string) => action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const personText = (person: Person | null) => (person ? `${person.name ?? "Unknown"} (${person.type})` : "—");
const Badge = ({ className, children }: { className: string; children: React.ReactNode }) => (
  <span className={`rounded px-2 py-0.5 text-xs ${className}`}>{children}</span>
);

// ----------------------------------------------------------------- detail

const RequestDetail = ({ id }: { id: string }) => {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const detail = useQuery({
    queryKey: ["admin-ai-request", id],
    queryFn: async () => (await axiosInstance.get<Detail>(`/agent/api/admin/approval-requests/${id}`)).data,
  });
  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      axiosInstance.post(`/agent/api/admin/approval-requests/${id}/${decision}`, note.trim() ? { note: note.trim() } : {}),
    // Only what the server reports counts: reload the request and the list.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-ai-request", id] });
      queryClient.invalidateQueries({ queryKey: ["admin-ai-requests"] });
    },
  });

  if (detail.isError) return <p role="alert" className="text-red-400">{errorMessage(detail.error, "The request could not be loaded.")}</p>;
  if (!detail.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading request" />;
  const { approval: a, events } = detail.data;
  const noteId = `note-${a.id}`;

  return (
    <div className="space-y-4 text-sm">
      {a.changes.length > 0 && (
        <section aria-label="What changes">
          <h3 className="text-xs uppercase tracking-wide text-slate-500">What changes</h3>
          <dl className="mt-1 space-y-1">
            {a.changes.map((change) => (
              <div key={change.field}>
                <dt className="inline text-slate-400">{change.field}: </dt>
                <dd className="inline whitespace-pre-wrap text-slate-200">
                  <span className="text-slate-400 line-through">{show(change.from)}</span> → {show(change.to)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {a.reason && (
        <section className="rounded bg-slate-950 p-3">
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Reason given (written by the assistant or the requester; check it)</h3>
          <p className="mt-1 whitespace-pre-wrap text-slate-200">{a.reason}</p>
        </section>
      )}
      <section>
        <h3 className="text-xs uppercase tracking-wide text-slate-500">Checks when it was requested</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-300">
          {a.policyChecks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
      </section>
      <section className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Exact request (bound by its fingerprint)</h3>
          <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-3 text-xs text-slate-300">{JSON.stringify(a.params, null, 2)}</pre>
        </div>
        <div>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">State the reviewer saw (re-checked before it runs)</h3>
          <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-3 text-xs text-slate-300">{JSON.stringify(a.expected, null, 2)}</pre>
        </div>
      </section>
      <p className="text-xs text-slate-500">
        Fingerprint {a.paramsHash.slice(0, 16)}… · {a.resource.type} {a.resource.id} ·{" "}
        {a.approver === "admin" ? `reviewed by an admin with ${a.reviewPermission}` : "confirmed by the person themself"}
        {a.amountMinor !== null ? ` · amount ${moneyFromMinor(a.amountMinor, "NGN")}` : ""}
      </p>

      <section>
        <h3 className="text-xs uppercase tracking-wide text-slate-500">History</h3>
        <ol className="mt-1 space-y-1 border-l border-slate-700 pl-4">
          {events.map((event, index) => (
            <li key={index} className="text-slate-300">
              <span className="text-slate-500">{formatDateTime(event.createdAt)}</span> ·{" "}
              {event.fromStatus ? `${STATUS_TEXT[event.fromStatus]} → ` : ""}
              <strong className="text-slate-100">{STATUS_TEXT[event.toStatus]}</strong> by {event.by.name ?? event.by.type}
              {typeof event.details.note === "string" ? ` · "${event.details.note}"` : ""}
              {typeof event.details.error === "string" ? ` · ${event.details.error}` : ""}
            </li>
          ))}
        </ol>
      </section>

      {(a.result !== null || a.error) && (
        <section>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Result</h3>
          {a.error ? (
            <p className="mt-1 text-red-300">{a.error}</p>
          ) : (
            <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-3 text-xs text-emerald-300">{JSON.stringify(a.result, null, 2)}</pre>
          )}
        </section>
      )}

      {a.canDecide ? (
        <div className="space-y-2 border-t border-slate-800 pt-4">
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
              onClick={() => window.confirm(`${a.summary}\n\nApprove and carry this out now?`) && decide.mutate("approve")}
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
      ) : a.status === "pending" ? (
        <p className="border-t border-slate-800 pt-4 text-amber-300">
          {a.approver === "actor"
            ? "Waiting for the person who asked to confirm it in their own assistant."
            : "You cannot decide this one: it is your own request, or it needs a permission you do not have."}
        </p>
      ) : null}
      {decide.isError && <p role="alert" className="text-red-400">{errorMessage(decide.error, "That could not be done. Please try again.")}</p>}
    </div>
  );
};

// ------------------------------------------------------------------- list

interface Filters {
  status: string;
  agent: string;
  action: string;
  risk: string;
  actorType: string;
  requester: string;
}
const NO_FILTERS: Filters = { status: "pending", agent: "", action: "", risk: "", actorType: "", requester: "" };
const PAGE = 20;

const Select = ({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) => (
  <label className="text-xs text-slate-400">
    {label}
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  </label>
);

const RequestList = ({ scope, actions }: { scope: "review" | "all"; actions: string[] }) => {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const set = (key: keyof Filters) => (value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(0);
  };
  const list = useQuery({
    queryKey: ["admin-ai-requests", scope, filters, page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ approvals: ApprovalRequest[]; hasMore: boolean }>("/agent/api/admin/approval-requests", {
          params: {
            scope,
            ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
            limit: PAGE,
            offset: page * PAGE,
          },
        })
      ).data,
    placeholderData: keepPreviousData,
  });
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    set("requester")(search.trim());
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Status"
          value={filters.status}
          onChange={set("status")}
          options={[["", "Any"], ...(Object.entries(STATUS_TEXT) as [string, string][])]}
        />
        <Select label="Assistant" value={filters.agent} onChange={set("agent")} options={[["", "Any"], ...(Object.entries(AGENT_TEXT) as [string, string][])]} />
        <Select label="Action" value={filters.action} onChange={set("action")} options={[["", "Any"], ...actions.map((a): [string, string] => [a, actionText(a)])]} />
        <Select label="Risk" value={filters.risk} onChange={set("risk")} options={[["", "Any"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]]} />
        <Select
          label="Requested by"
          value={filters.actorType}
          onChange={set("actorType")}
          options={[["", "Anyone"], ["user", "Customers"], ["seller", "Sellers"], ["admin", "Admins"]]}
        />
        <form onSubmit={submitSearch} className="text-xs text-slate-400">
          <label htmlFor={`requester-${scope}`}>Requester name or email</label>
          <div className="mt-1 flex gap-1">
            <input
              id={`requester-${scope}`}
              value={search}
              maxLength={60}
              onChange={(event) => setSearch(event.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
            <button type="submit" className="rounded-lg border border-slate-600 px-3 text-sm text-slate-200 hover:bg-slate-800">
              Search
            </button>
          </div>
        </form>
        <button
          type="button"
          onClick={() => {
            setFilters(NO_FILTERS);
            setSearch("");
            setPage(0);
          }}
          className="text-sm text-sky-400 hover:underline"
        >
          Reset
        </button>
      </div>

      {list.isError ? (
        <p role="alert" className="text-red-400">{errorMessage(list.error, "The requests could not be loaded.")}</p>
      ) : !list.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading requests" />
      ) : list.data.approvals.length === 0 ? (
        <p className="text-slate-400">No requests match.</p>
      ) : (
        <ul className="space-y-2" aria-busy={list.isFetching}>
          {list.data.approvals.map((request) => {
            const expanded = open === request.id;
            return (
              <li key={request.id} className="rounded-lg border border-slate-800 bg-slate-900">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : request.id)}
                  className="flex w-full items-start gap-3 p-4 text-left text-sm hover:bg-slate-800/50"
                >
                  {expanded ? <ChevronDown size={16} className="mt-0.5 shrink-0" aria-hidden /> : <ChevronRight size={16} className="mt-0.5 shrink-0" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge className={STATUS_STYLE[request.status]}>{STATUS_TEXT[request.status]}</Badge>
                      <Badge className={RISK_STYLE[request.risk]}>{request.risk} risk</Badge>
                      <span className="text-slate-400">{actionText(request.action)}</span>
                      {request.canDecide && <Badge className="bg-sky-600 text-white">Needs your review</Badge>}
                    </span>
                    <span className="mt-1 block text-white">{request.summary}</span>
                    <span className="mt-1 block text-xs text-slate-500">
                      {AGENT_TEXT[request.agent]} · asked by {personText(request.requester)} · {formatDateTime(request.createdAt)}
                      {request.status === "pending" ? ` · expires ${formatDateTime(request.expiresAt)}` : ""}
                      {request.decidedBy ? ` · decided by ${personText(request.decidedBy)}` : ""}
                    </span>
                  </span>
                </button>
                {expanded && (
                  <div className="border-t border-slate-800 p-4">
                    <RequestDetail id={request.id} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.data && (page > 0 || list.data.hasMore) && (
        <div className="flex items-center gap-3 text-sm">
          <button
            type="button"
            disabled={page === 0 || list.isPlaceholderData}
            onClick={() => setPage((p) => p - 1)}
            className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-slate-400">Page {page + 1}</span>
          <button
            type="button"
            disabled={!list.data.hasMore || list.isPlaceholderData}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ rules

const PolicyRow = ({ policy, editable }: { policy: Policy; editable: boolean }) => {
  const queryClient = useQueryClient();
  const locked = NEVER_BY_AGENT.has(policy.action);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState(policy.mode);
  const [permission, setPermission] = useState(policy.reviewPermission ?? "");
  const [above, setAbove] = useState("");
  const [minutes, setMinutes] = useState(String(policy.expiresMinutes));
  /** Opens the editor with the rule as it is saved now (another admin may have changed it). */
  const startEditing = () => {
    setMode(policy.mode);
    setPermission(policy.reviewPermission ?? "");
    setAbove(policy.reviewAboveMinor === null ? "" : String(policy.reviewAboveMinor / 100));
    setMinutes(String(policy.expiresMinutes));
    setEditing(true);
  };
  const save = useMutation({
    mutationFn: () => {
      const limited = mode === "confirm" && above !== "";
      return axiosInstance.put(`/agent/api/admin/approval-policies/${policy.action}`, {
        mode,
        // Only what the chosen mode uses: a reviewer for review, or for confirm above a limit.
        reviewPermission: mode === "review" || limited ? permission || null : null,
        reviewAboveMinor: limited ? Math.round(Number(above) * 100) : null,
        expiresMinutes: Number(minutes),
      });
    },
    onSuccess: () => {
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ["admin-ai-policies"] });
    },
  });
  const modeText =
    policy.mode === "forbidden"
      ? "Assistants may not do this"
      : policy.mode === "review"
        ? `Another admin with ${policy.reviewPermission} reviews it`
        : `The person confirms it${policy.reviewAboveMinor !== null ? `; above ${moneyFromMinor(policy.reviewAboveMinor, "NGN")} an admin with ${policy.reviewPermission} reviews it` : ""}`;

  return (
    <li className="rounded-lg border border-slate-800 bg-slate-900 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium text-white">
            {actionText(policy.action)} {locked && <Lock size={14} className="inline text-slate-400" aria-label="Locked" />}
          </p>
          <p className="text-slate-400">{policy.description}</p>
          <p className="mt-1 text-slate-300">
            {modeText} · requests expire after {policy.expiresMinutes} minutes
          </p>
          {locked && <p className="mt-1 text-xs text-slate-500">Never an assistant action: payments, payout details, admin rights and platform settings stay with people.</p>}
        </div>
        {editable && !locked && !editing && (
          <button type="button" onClick={startEditing} className="rounded-lg border border-slate-600 px-3 py-1.5 hover:bg-slate-800">
            Change
          </button>
        )}
      </div>
      {editing && (
        <form
          className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-800 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!save.isPending) save.mutate();
          }}
        >
          <Select
            label="Who approves"
            value={mode}
            onChange={(v) => setMode(v as Policy["mode"])}
            options={[["confirm", "The person confirms"], ["review", "Another admin reviews"], ["forbidden", "Not allowed"]]}
          />
          {(mode === "review" || (mode === "confirm" && above)) && (
            <Select label="Reviewer permission" value={permission} onChange={setPermission} options={[["", "Choose"], ...PERMISSIONS.map((p): [string, string] => [p, p])]} />
          )}
          {mode === "confirm" && (
            <label className="text-xs text-slate-400">
              Admin review above (₦, optional)
              <input
                type="number"
                min={0}
                step="0.01"
                value={above}
                onChange={(event) => setAbove(event.target.value)}
                className="mt-1 block w-36 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </label>
          )}
          <label className="text-xs text-slate-400">
            Expires after (minutes)
            <input
              type="number"
              min={1}
              max={10080}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              className="mt-1 block w-28 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            />
          </label>
          <button type="submit" disabled={save.isPending} className="rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50">
            {save.isPending ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-slate-600 px-4 py-2">
            Cancel
          </button>
          {save.isError && <p role="alert" className="w-full text-red-400">{errorMessage(save.error, "The rule could not be saved.")}</p>}
        </form>
      )}
    </li>
  );
};

// ------------------------------------------------------------------- page

const AiRequestsPage = () => {
  const { can } = useAdmin();
  const auditor = can("view_audit_log");
  const tabs = [
    { key: "review" as const, label: "To review", shown: true },
    { key: "all" as const, label: "All requests", shown: auditor },
    { key: "rules" as const, label: "Rules", shown: auditor },
  ].filter((t) => t.shown);
  const [tab, setTab] = useState<"review" | "all" | "rules">("review");
  const policies = useQuery({
    queryKey: ["admin-ai-policies"],
    queryFn: async () => (await axiosInstance.get<{ policies: Policy[] }>("/agent/api/admin/approval-policies")).data.policies,
    enabled: auditor,
  });
  const actions = [...new Set([...KNOWN_ACTIONS, ...(policies.data?.map((p) => p.action) ?? [])])].sort();

  return (
    <div className="max-w-5xl space-y-6 text-white">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ShieldCheck aria-hidden /> AI requests
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Every change an assistant prepares waits here or with the person it acts for. Check the facts before approving: reasons are
          written by an AI. Nobody can approve their own request, and everything is checked again before it runs.
        </p>
      </div>
      <div role="tablist" aria-label="AI requests views" className="flex gap-4 border-b border-slate-800">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-1 pb-3 text-sm font-semibold ${
              tab === t.key ? "border-sky-500 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "rules" ? (
        policies.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(policies.error, "The rules could not be loaded.")}</p>
        ) : !policies.data ? (
          <Loader2 className="animate-spin text-slate-400" aria-label="Loading rules" />
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-slate-400">
              {can("manage_admins") ? "Changes are recorded in the audit log." : "Only admins who manage admins can change these."} Assistants can never
              change their own rules.
            </p>
            <ul className="space-y-2">
              {policies.data.map((policy) => (
                <PolicyRow key={policy.action} policy={policy} editable={can("manage_admins")} />
              ))}
            </ul>
          </div>
        )
      ) : (
        <RequestList key={tab} scope={tab} actions={actions} />
      )}
    </div>
  );
};

export default AiRequestsPage;
