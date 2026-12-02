"use client";

import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity, AlertOctagon, AlertTriangle, Info, Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import { errorMessage, formatDateTime } from "apps/admin-ui/src/shared/format";

/**
 * AI monitoring (specification §26) for admins who can view the audit log:
 * security alerts, usage, cost and latency, and every run with its trace.
 * Lists and figures hold no message text; a run's trace does, so it is only
 * loaded when asked for, and opening it is recorded in the audit log.
 */

interface Metrics {
  days: number;
  runs: number;
  costMicroUsd: number;
  byAgent: { agent: string; runs: number; costMicroUsd: number; failed: number; p50Ms: number | null; p95Ms: number | null }[];
  daily: { day: string; agent: string; runs: number; costMicroUsd: number }[];
  byStatus: Record<string, number>;
  toolCalls: number;
  toolProblems: number;
  approvalsByStatus: Record<string, number>;
}

interface Alert {
  key: string;
  kind: string;
  severity: "critical" | "warning" | "info";
  message: string;
  actor: { type: string; id: string; name: string | null } | null;
  count: number;
}

interface Run {
  id: string;
  agent: string;
  actorType: string;
  actorName: string | null;
  status: string;
  model: string;
  steps: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  error: string | null;
  startedAt: string;
  durationMs: number | null;
  conversationDeleted: boolean;
  tools: string[];
  approvals: number;
}

interface Trace {
  run: Run;
  messages: { role: string; content: string; toolCalls: { name: string; arguments: string }[] | null; toolCallId: string | null; createdAt: string }[];
  toolCalls: { toolName: string; decision: string; input: unknown; output: unknown; durationMs: number | null; createdAt: string }[];
  approvals: { id: string; action: string; summary: string; status: string }[];
  securityEvents: { kind: string; details: unknown; createdAt: string }[];
}

const AGENT_TEXT: Record<string, string> = { customer: "Shopping", seller: "Business", admin: "Operations" };
const usd = (micro: number) => `$${(micro / 1e6).toFixed(micro >= 1e6 ? 2 : 4)}`;
const seconds = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const percent = (part: number, whole: number) => (whole === 0 ? "—" : `${Math.round((part / whole) * 100)}%`);
const BAR = "#0ea5e9"; // sky-500: passes the lightness and contrast checks on the dark surface

const SEVERITY = {
  critical: { icon: AlertOctagon, label: "Critical", style: "border-red-800 bg-red-950/40 text-red-200" },
  warning: { icon: AlertTriangle, label: "Warning", style: "border-amber-800 bg-amber-950/30 text-amber-200" },
  info: { icon: Info, label: "Note", style: "border-slate-700 bg-slate-900 text-slate-300" },
};

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
    <dt className="text-sm text-slate-400">{label}</dt>
    <dd className="mt-1 text-2xl font-semibold">{value}</dd>
    {hint && <dd className="text-xs text-slate-500">{hint}</dd>}
  </div>
);

/** One series (total cost per day): no legend needed; each bar has a hover value, and a table follows. */
const DailyCost = ({ daily, days }: { daily: Metrics["daily"]; days: number }) => {
  const [showTable, setShowTable] = useState(false);
  const totals = new Map<string, { cost: number; runs: number }>();
  for (const row of daily) {
    const current = totals.get(row.day) ?? { cost: 0, runs: 0 };
    totals.set(row.day, { cost: current.cost + row.costMicroUsd, runs: current.runs + row.runs });
  }
  // "Last N days" reaches back into an (N+1)th UTC date: show it too, so the bars add up to the total.
  const dayList = Array.from({ length: days + 1 }, (_, i) => {
    const date = new Date(Date.now() - (days - i) * 86_400_000).toISOString().slice(0, 10);
    return { day: date, ...(totals.get(date) ?? { cost: 0, runs: 0 }) };
  });
  const max = Math.max(...dayList.map((d) => d.cost), 1);
  return (
    <section aria-labelledby="daily-cost" className="rounded-lg border border-slate-800 bg-slate-900 p-5">
      <div className="flex items-center justify-between">
        <h2 id="daily-cost" className="font-semibold">Cost per day (UTC)</h2>
        <button type="button" onClick={() => setShowTable((v) => !v)} className="text-sm text-sky-400 hover:underline">
          {showTable ? "Show chart" : "Show as table"}
        </button>
      </div>
      {showTable ? (
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-slate-400">
            <tr>
              <th className="py-1 font-normal">Day</th>
              <th className="py-1 font-normal">Runs</th>
              <th className="py-1 font-normal">Cost</th>
            </tr>
          </thead>
          <tbody>
            {dayList.map((d) => (
              <tr key={d.day} className="border-t border-slate-800">
                <td className="py-1">{d.day}</td>
                <td className="py-1">{d.runs}</td>
                <td className="py-1">{usd(d.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="mt-4 flex h-40 items-end gap-[2px] border-b border-slate-700" role="img" aria-label={`Cost per day over the last ${days} days; use "Show as table" for the values`}>
          {dayList.map((d) => (
            // The whole column is the hover target, wider than the bar.
            <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${d.day}: ${usd(d.cost)} · ${d.runs} runs`}>
              <div
                className="w-full rounded-t-[4px]"
                style={{ height: `${d.cost === 0 ? 0 : Math.max(2, (d.cost / max) * 100)}%`, background: BAR }}
              />
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-800 px-2 py-1 text-xs text-slate-100 group-hover:block">
                {d.day}: {usd(d.cost)} · {d.runs} runs
              </div>
            </div>
          ))}
        </div>
      )}
      {!showTable && (
        <div className="mt-1 flex justify-between text-xs text-slate-500">
          <span>{dayList[0]?.day}</span>
          <span>highest {usd(max)}</span>
          <span>{dayList.at(-1)?.day}</span>
        </div>
      )}
    </section>
  );
};

const RunTrace = ({ id }: { id: string }) => {
  const trace = useQuery({
    queryKey: ["admin-ai-trace", id],
    queryFn: async () => (await axiosInstance.get<Trace>(`/agent/api/admin/ai-runs/${id}`)).data,
    // Each load is an audited read of what a person wrote: never refetch silently.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (trace.isError) return <p role="alert" className="text-red-400">{errorMessage(trace.error, "The trace could not be loaded.")}</p>;
  if (!trace.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading trace" />;
  const { messages, toolCalls, approvals, securityEvents, run } = trace.data;
  return (
    <div className="space-y-4 text-sm">
      {messages.length === 0 && (
        <p className="text-slate-400">
          {run.conversationDeleted
            ? "The conversation was deleted, so its messages and tool contents are gone. What the backend decided is still below."
            : run.status === "running"
              ? "This run is still going; its messages are saved when it ends."
              : run.error?.includes("saving the conversation failed")
                ? "Saving this run's messages failed (see the error above). What the backend decided is below."
                : "This run's messages were saved before traces linked them to runs. What the backend decided is below."}
        </p>
      )}
      {messages.length > 0 && (
        <section>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Conversation in this run</h3>
          <ol className="mt-1 space-y-2">
            {messages.map((m, i) => (
              <li key={i} className="rounded bg-slate-950 p-3">
                <span className="text-xs uppercase text-slate-500">
                  {m.role === "user" ? "Person" : m.role === "tool" ? "Tool result (to the model)" : m.toolCalls ? "Model asked for tools" : "Answer"}
                </span>
                {m.toolCalls ? (
                  <ul className="mt-1 space-y-1 text-slate-300">
                    {m.toolCalls.map((call, j) => (
                      <li key={j}>
                        <code className="text-sky-300">{call.name}</code> <code className="text-slate-400">{call.arguments}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 whitespace-pre-wrap break-words text-slate-200">{m.role === "tool" ? m.content.slice(0, 1500) : m.content}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      <section>
        <h3 className="text-xs uppercase tracking-wide text-slate-500">What the backend did</h3>
        {toolCalls.length === 0 ? (
          <p className="mt-1 text-slate-400">No tools were used.</p>
        ) : (
          <table className="mt-1 w-full text-left">
            <thead className="text-slate-400">
              <tr>
                <th className="py-1 font-normal">Tool</th>
                <th className="py-1 font-normal">Decision</th>
                <th className="py-1 font-normal">Input</th>
                <th className="py-1 font-normal">Result</th>
                <th className="py-1 font-normal">Time</th>
              </tr>
            </thead>
            <tbody>
              {toolCalls.map((call, i) => (
                <tr key={i} className="border-t border-slate-800 align-top">
                  <td className="py-1 pr-2 text-sky-300">{call.toolName}</td>
                  <td className="py-1 pr-2">{call.decision}</td>
                  <td className="max-w-xs break-words py-1 pr-2 font-mono text-xs text-slate-400">{JSON.stringify(call.input)}</td>
                  <td className="max-w-xs break-words py-1 pr-2 font-mono text-xs text-slate-400">{JSON.stringify(call.output)}</td>
                  <td className="py-1">{call.durationMs === null ? "—" : `${call.durationMs} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {approvals.length > 0 && (
        <section>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Requests it created</h3>
          <ul className="mt-1 list-disc pl-5 text-slate-300">
            {approvals.map((a) => (
              <li key={a.id}>
                {a.summary} — {a.status}
              </li>
            ))}
          </ul>
        </section>
      )}
      {securityEvents.length > 0 && (
        <section>
          <h3 className="text-xs uppercase tracking-wide text-slate-500">Security events</h3>
          <ul className="mt-1 list-disc pl-5 text-slate-300">
            {securityEvents.map((e, i) => (
              <li key={i}>
                {e.kind} {JSON.stringify(e.details)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

const RunsList = ({ days }: { days: number }) => {
  const [agent, setAgent] = useState("");
  const [status, setStatus] = useState("");
  const [refused, setRefused] = useState(false);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const runs = useQuery({
    queryKey: ["admin-ai-runs", days, agent, status, refused, page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ runs: Run[]; hasMore: boolean }>("/agent/api/admin/ai-runs", {
          params: { days, limit: 20, offset: page * 20, ...(agent ? { agent } : {}), ...(status ? { status } : {}), ...(refused ? { refused: "true" } : {}) },
        })
      ).data,
    placeholderData: keepPreviousData,
  });
  const select = (label: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <label className="text-xs text-slate-400">
      {label}
      <select
        value={value}
        onChange={(event) => {
          set(event.target.value);
          setPage(0);
        }}
        className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white"
      >
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section aria-labelledby="runs-heading" className="space-y-3">
      <h2 id="runs-heading" className="font-semibold">Runs</h2>
      <div className="flex flex-wrap items-end gap-3">
        {select("Assistant", agent, setAgent, [["", "Any"], ["customer", "Shopping"], ["seller", "Business"], ["admin", "Operations"]])}
        {select("Outcome", status, setStatus, [
          ["", "Any"],
          ["completed", "Completed"],
          ["failed", "Failed"],
          ["time_limit", "Too slow"],
          ["step_limit", "Step or context limit"],
          ["budget_exceeded", "Budget"],
        ])}
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={refused} onChange={(event) => { setRefused(event.target.checked); setPage(0); }} className="h-4 w-4" />
          Only runs with refused or failed tools
        </label>
      </div>
      {runs.isError ? (
        <p role="alert" className="text-red-400">{errorMessage(runs.error, "Runs could not be loaded.")}</p>
      ) : !runs.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading runs" />
      ) : runs.data.runs.length === 0 ? (
        <p className="text-slate-400">No runs match.</p>
      ) : (
        <ul className="space-y-2" aria-busy={runs.isFetching}>
          {runs.data.runs.map((run) => {
            const expanded = open === run.id;
            return (
              <li key={run.id} className="rounded-lg border border-slate-800 bg-slate-900">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : run.id)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left text-sm hover:bg-slate-800/50"
                >
                  <span className="font-medium">{AGENT_TEXT[run.agent] ?? run.agent}</span>
                  <span className={run.status === "completed" ? "text-emerald-300" : "text-amber-300"}>{run.status.replace(/_/g, " ")}</span>
                  <span className="text-slate-400">{run.actorName ?? run.actorType}</span>
                  <span className="text-slate-400">{formatDateTime(run.startedAt)}</span>
                  <span className="text-slate-400">
                    {seconds(run.durationMs)} · {usd(run.costMicroUsd)} · {run.inputTokens + run.outputTokens} tokens
                  </span>
                  <span className="w-full truncate font-mono text-xs text-slate-500">{run.tools.join("  ") || "no tools"}</span>
                </button>
                {expanded && (
                  <div className="border-t border-slate-800 p-4">
                    {run.error && <p className="mb-3 text-red-300">Error: {run.error}</p>}
                    {shown.has(run.id) ? (
                      <RunTrace id={run.id} />
                    ) : (
                      <div className="space-y-2 text-sm">
                        <p className="text-slate-400">The trace shows what the person wrote. Opening it is recorded in the audit log.</p>
                        <button
                          type="button"
                          onClick={() => setShown((current) => new Set(current).add(run.id))}
                          className="rounded-lg border border-slate-600 px-3 py-1.5 hover:bg-slate-800"
                        >
                          Show trace
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {runs.data && (page > 0 || runs.data.hasMore) && (
        <div className="flex items-center gap-3 text-sm">
          <button type="button" disabled={page === 0 || runs.isPlaceholderData} onClick={() => setPage((p) => p - 1)} className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40">
            Previous
          </button>
          <span className="text-slate-400">Page {page + 1}</span>
          <button type="button" disabled={!runs.data.hasMore || runs.isPlaceholderData} onClick={() => setPage((p) => p + 1)} className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40">
            Next
          </button>
        </div>
      )}
    </section>
  );
};

const AiMonitoringPage = () => {
  const [days, setDays] = useState(7);
  const data = useQuery({
    queryKey: ["admin-ai-monitoring", days],
    queryFn: async () =>
      (
        await axiosInstance.get<{ metrics: Metrics; alerts: Alert[]; limits: { dailyBudgetUsd: number; dailyBudgetPerPersonUsd: number }; model: string }>(
          "/agent/api/admin/ai-monitoring",
          { params: { days } },
        )
      ).data,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  return (
    <div className="max-w-6xl space-y-6 text-white">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Activity aria-hidden /> AI monitoring
          </h1>
          <p className="mt-1 text-sm text-slate-400">How the assistants are used, what they cost, how fast they answer, and anything that needs a look.</p>
        </div>
        <label className="text-xs text-slate-400">
          Period
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white">
            <option value={1}>Last day</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        </label>
      </div>

      {data.isError ? (
        <p role="alert" className="text-red-400">{errorMessage(data.error, "Monitoring could not be loaded.")}</p>
      ) : !data.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading" />
      ) : (
        <>
          <section aria-labelledby="alerts-heading">
            <h2 id="alerts-heading" className="font-semibold">Alerts</h2>
            {data.data.alerts.length === 0 ? (
              <p className="mt-1 text-sm text-slate-400">Nothing needs a look right now.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {data.data.alerts.map((alert) => {
                  const s = SEVERITY[alert.severity];
                  return (
                    <li key={alert.key} className={`flex gap-3 rounded-lg border p-3 text-sm ${s.style}`}>
                      <s.icon size={18} className="mt-0.5 shrink-0" aria-hidden />
                      <span>
                        <strong>{s.label}:</strong> {alert.message}
                        {alert.actor && (
                          <span className="block text-xs opacity-80">
                            {alert.actor.name ?? "Unknown"} ({alert.actor.type})
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Runs" value={String(data.data.metrics.runs)} hint={`model ${data.data.model}`} />
            <Stat label="Cost" value={usd(data.data.metrics.costMicroUsd)} hint={`cap $${data.data.limits.dailyBudgetUsd.toFixed(2)} a day, $${data.data.limits.dailyBudgetPerPersonUsd.toFixed(2)} a person`} />
            <Stat
              label="Did not complete"
              value={percent(data.data.metrics.runs - (data.data.metrics.byStatus.completed ?? 0) - (data.data.metrics.byStatus.running ?? 0), data.data.metrics.runs)}
              hint="failed, too slow, limits or budget"
            />
            <Stat label="Tool calls refused or failed" value={percent(data.data.metrics.toolProblems, data.data.metrics.toolCalls)} hint={`${data.data.metrics.toolCalls} tool calls`} />
          </dl>

          <section aria-labelledby="by-agent" className="rounded-lg border border-slate-800 bg-slate-900 p-5">
            <h2 id="by-agent" className="font-semibold">By assistant</h2>
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-slate-400">
                <tr>
                  <th className="py-1 font-normal">Assistant</th>
                  <th className="py-1 font-normal">Runs</th>
                  <th className="py-1 font-normal">Cost</th>
                  <th className="py-1 font-normal">Did not complete</th>
                  <th className="py-1 font-normal">Typical answer time</th>
                  <th className="py-1 font-normal">Slowest 5%</th>
                </tr>
              </thead>
              <tbody>
                {data.data.metrics.byAgent.map((row) => (
                  <tr key={row.agent} className="border-t border-slate-800">
                    <td className="py-1">{AGENT_TEXT[row.agent] ?? row.agent}</td>
                    <td className="py-1">{row.runs}</td>
                    <td className="py-1">{usd(row.costMicroUsd)}</td>
                    <td className="py-1">{percent(row.failed, row.runs)}</td>
                    <td className="py-1">{seconds(row.p50Ms)}</td>
                    <td className="py-1">{seconds(row.p95Ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* The period of the data shown (the previous one stays on screen while a new one loads). */}
          <DailyCost daily={data.data.metrics.daily} days={data.data.metrics.days} />
        </>
      )}

      <RunsList days={days} />
    </div>
  );
};

export default AiMonitoringPage;
