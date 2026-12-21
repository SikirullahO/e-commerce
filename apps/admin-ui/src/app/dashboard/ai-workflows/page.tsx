"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, Loader2, Workflow, XCircle } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import { errorMessage, formatDateTime } from "apps/admin-ui/src/shared/format";

/**
 * Admin workflows: fixed sequences of steps (code, then an assistant limited
 * to named tools) that run in the background for the admin who starts them,
 * with that admin's permissions. They read and recommend; a moderation sweep
 * only prepares take-down requests, which another admin reviews.
 */

type Kind = "admin_daily_briefing" | "admin_moderation_sweep";

interface Run {
  id: string;
  kind: Kind;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  steps: { name: string; status: "running" | "completed" | "skipped" | "failed"; note?: string }[];
  result: string | null;
  error: string | null;
  costMicroUsd: number;
  createdAt: string;
  finishedAt: string | null;
}

const WORKFLOWS: Record<Kind, { title: string; description: string; permission: string }> = {
  admin_daily_briefing: {
    title: "Daily briefing",
    description: "What needs action today, most urgent first, with the figures behind it. Reads only.",
    permission: "view_dashboard",
  },
  admin_moderation_sweep: {
    title: "Moderation sweep",
    description:
      "Checks every listing from the last 7 days in code, then the assistant prepares take-down requests for clear policy breaches. Another admin reviews each one.",
    permission: "moderate_products",
  },
};

const STEP_ICON = { running: Loader2, completed: CheckCircle2, skipped: CircleDashed, failed: XCircle };
const STEP_TEXT: Record<string, string> = { scan: "Check recent listings", requests: "Prepare requests", briefing: "Write the briefing" };

const AiWorkflowsPage = () => {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["admin-ai-workflows"],
    queryFn: async () => (await axiosInstance.get<{ enabled: boolean; available: Kind[]; runs: Run[] }>("/agent/api/admin/ai-workflows")).data,
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.status === "queued" || r.status === "running") ? 3_000 : false),
  });
  const start = useMutation({
    mutationFn: (kind: Kind) => axiosInstance.post("/agent/api/admin/ai-workflows", { kind }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin-ai-workflows"] }),
  });
  const busy = (kind: Kind) => data.data?.runs.some((r) => r.kind === kind && (r.status === "queued" || r.status === "running"));

  return (
    <div className="max-w-4xl space-y-6 text-white">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Workflow aria-hidden /> AI workflows
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Longer tasks the operations assistant runs in the background, step by step, with your permissions. They never change
          anything on their own.
        </p>
      </div>
      {data.isError ? (
        <p role="alert" className="text-red-400">{errorMessage(data.error, "Workflows could not be loaded.")}</p>
      ) : !data.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading" />
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {(Object.keys(WORKFLOWS) as Kind[]).map((kind) => {
              const allowed = data.data!.available.includes(kind);
              return (
                <section key={kind} className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
                  <h2 className="font-semibold">{WORKFLOWS[kind].title}</h2>
                  <p className="mt-1 text-slate-400">{WORKFLOWS[kind].description}</p>
                  <button
                    type="button"
                    disabled={!data.data!.enabled || !allowed || busy(kind) || start.isPending}
                    onClick={() => start.mutate(kind)}
                    className="mt-3 rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
                  >
                    {busy(kind) ? "Running…" : "Run now"}
                  </button>
                  {!allowed && <p className="mt-2 text-xs text-slate-500">Needs the {WORKFLOWS[kind].permission} permission.</p>}
                </section>
              );
            })}
          </div>
          {!data.data.enabled && <p className="text-sm text-slate-400">The assistants are not available right now.</p>}
          {start.isError && <p role="alert" className="text-red-400">{errorMessage(start.error, "That could not be started.")}</p>}

          <section aria-labelledby="runs-heading" className="space-y-3">
            <h2 id="runs-heading" className="font-semibold">Your runs</h2>
            {data.data.runs.length === 0 ? (
              <p className="text-sm text-slate-400">None yet.</p>
            ) : (
              <ul className="space-y-3" aria-live="polite">
                {data.data.runs.map((run) => (
                  <li key={run.id} className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
                    <p className="font-medium">
                      {WORKFLOWS[run.kind].title}
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        {formatDateTime(run.createdAt)} · ${(run.costMicroUsd / 1e6).toFixed(4)}
                      </span>
                    </p>
                    <ol className="mt-2 flex flex-wrap gap-4 text-xs text-slate-300">
                      {run.steps.map((step) => {
                        const Icon = STEP_ICON[step.status];
                        return (
                          <li key={step.name} className="flex items-center gap-1">
                            <Icon size={14} className={step.status === "running" ? "animate-spin" : ""} aria-hidden />
                            {STEP_TEXT[step.name] ?? step.name}: {step.status}
                            {step.note ? ` (${step.note})` : ""}
                          </li>
                        );
                      })}
                      {run.status === "queued" && <li>Waiting to start…</li>}
                    </ol>
                    {run.result && <p className="mt-3 whitespace-pre-wrap text-slate-100">{run.result}</p>}
                    {run.error && <p className="mt-3 text-red-300">{run.error}</p>}
                    {run.kind === "admin_moderation_sweep" && (run.status === "completed" || (run.status === "failed" && run.result)) && (
                      <Link href="/dashboard/ai-requests" className="mt-2 inline-block text-sky-400 hover:underline">
                        Open AI requests
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default AiWorkflowsPage;
