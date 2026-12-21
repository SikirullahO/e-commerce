"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileBarChart, Loader2 } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { apiErrorMessage } from "apps/seller-ui/src/api/assistant";

/**
 * The seller's AI business reports: written by the assistant from their own
 * shop's figures (read only; it changes nothing), on request or every
 * Monday morning if they turn that on.
 */

interface Run {
  id: string;
  trigger: "manual" | "schedule";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  steps: { name: string; status: string }[];
  result: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

interface Reports {
  enabled: boolean;
  canRun: boolean;
  weeklyReport: boolean;
  runs: Run[];
}

const KEY = ["seller-ai-reports"];
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(iso));

const AiReportsPage = () => {
  const queryClient = useQueryClient();
  const reports = useQuery({
    queryKey: KEY,
    queryFn: async () => (await axiosInstance.get<Reports>("/agent/api/seller/ai-reports")).data,
    // While a report is being written, check every few seconds.
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.status === "queued" || r.status === "running") ? 4_000 : false),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const start = useMutation({ mutationFn: () => axiosInstance.post("/agent/api/seller/ai-reports"), onSettled: refresh });
  const toggle = useMutation({
    mutationFn: (weeklyReport: boolean) => axiosInstance.put("/agent/api/seller/ai-reports/settings", { weeklyReport }),
    onSettled: refresh,
  });

  const data = reports.data;
  const active = data?.runs.some((r) => r.status === "queued" || r.status === "running");

  return (
    <div className="max-w-3xl space-y-6 p-8 text-white">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <FileBarChart aria-hidden /> AI reports
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          A short report on your sales, stock, listings and reviews, written by the business assistant from your own shop&apos;s
          figures. It only reads: it never changes anything.
        </p>
      </div>

      {reports.isError ? (
        <p role="alert" className="text-red-400">{apiErrorMessage(reports.error, "Your reports could not be loaded.")}</p>
      ) : !data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading reports" />
      ) : (
        <>
          <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={data.weeklyReport}
                disabled={toggle.isPending}
                onChange={(event) => toggle.mutate(event.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span>
                <span className="block font-medium">Send me a report every Monday morning</span>
                <span className="block text-slate-400">You get a notification when it is ready.</span>
              </span>
            </label>
            <div>
              <button
                type="button"
                disabled={!data.enabled || !data.canRun || active || start.isPending}
                onClick={() => start.mutate()}
                className="rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
              >
                {active ? "Writing your report…" : "Write a report now"}
              </button>
              {!data.enabled && <p className="mt-2 text-slate-400">The assistant is not available right now.</p>}
              {data.enabled && !data.canRun && <p className="mt-2 text-slate-400">Reports need an open shop and an active account.</p>}
            </div>
            {(start.isError || toggle.isError) && (
              <p role="alert" className="text-red-400">{apiErrorMessage(start.error ?? toggle.error, "That could not be done. Please try again.")}</p>
            )}
          </section>

          <section aria-labelledby="reports-heading" className="space-y-3">
            <h2 id="reports-heading" className="font-semibold">Your reports</h2>
            {data.runs.length === 0 ? (
              <p className="text-sm text-slate-400">No reports yet.</p>
            ) : (
              <ul className="space-y-3" aria-live="polite">
                {data.runs.map((run) => (
                  <li key={run.id} className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
                    <p className="text-xs text-slate-400">
                      {when(run.createdAt)} · {run.trigger === "schedule" ? "weekly" : "on request"}
                    </p>
                    {run.status === "completed" ? (
                      <p className="mt-2 whitespace-pre-wrap text-slate-100">{run.result || "The assistant finished without writing a report. Please try again."}</p>
                    ) : run.status === "failed" ? (
                      <p className="mt-2 text-red-300">This report could not be written: {run.error ?? "please try again."}</p>
                    ) : run.status === "cancelled" ? (
                      <p className="mt-2 text-slate-400">This report was cancelled.</p>
                    ) : (
                      <p className="mt-2 flex items-center gap-2 text-slate-300">
                        <Loader2 size={14} className="animate-spin" aria-hidden /> Writing your report…
                      </p>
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

export default AiReportsPage;
