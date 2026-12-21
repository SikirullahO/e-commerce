"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { apiErrorMessage, assistantKeys, fetchMemory, forgetAllMemory, forgetMemoryNote } from "apps/seller-ui/src/api/assistant";

const TOPIC_LABEL: Record<string, string> = {
  reporting: "Reporting",
  pricing: "Pricing",
  inventory: "Stock",
  listing: "Listings",
  other: "Other",
};

/** What the business assistant remembers for this seller, with ways to forget it. */
const AssistantMemoryPanel = () => {
  const queryClient = useQueryClient();
  const memory = useQuery({ queryKey: assistantKeys.memory, queryFn: fetchMemory });
  const refresh = () => queryClient.invalidateQueries({ queryKey: assistantKeys.memory });
  const forget = useMutation({ mutationFn: forgetMemoryNote, onSuccess: refresh });
  const forgetAll = useMutation({ mutationFn: forgetAllMemory, onSuccess: refresh });
  const busy = forget.isPending || forgetAll.isPending;
  const error = forget.error ?? forgetAll.error;

  return (
    <section aria-labelledby="assistant-memory-heading" className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
      <h2 id="assistant-memory-heading" className="flex items-center gap-2 font-semibold">
        <Sparkles size={18} aria-hidden /> What the business assistant remembers
      </h2>
      <p className="mt-1 text-slate-400">
        Only preferences you told it, such as how you like reports or how you price. Your recently confirmed changes are also used as
        background. Nothing personal is kept.
      </p>
      {memory.isError ? (
        <p role="alert" className="mt-3 text-red-400">What the assistant remembers could not be loaded.</p>
      ) : !memory.data ? (
        <Loader2 className="mt-3 animate-spin" aria-label="Loading" />
      ) : memory.data.notes.length === 0 ? (
        <p className="mt-3 text-slate-500">Nothing yet.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-slate-800">
            {memory.data.notes.map((note) => (
              <li key={note.id} className="flex items-start justify-between gap-3 py-2">
                <span>
                  <span className="mr-2 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">{TOPIC_LABEL[note.topic] ?? note.topic}</span>
                  {note.note}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => forget.mutate(note.id)}
                  aria-label={`Forget "${note.note}"`}
                  className="shrink-0 text-sky-400 hover:underline disabled:opacity-50"
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy}
            onClick={() => window.confirm("Forget everything the assistant remembers?") && forgetAll.mutate()}
            className="mt-3 rounded-lg border border-slate-600 px-4 py-2 hover:bg-slate-800 disabled:opacity-50"
          >
            {forgetAll.isPending ? "Forgetting…" : "Forget everything"}
          </button>
        </>
      )}
      {error && <p role="alert" className="mt-2 text-red-400">{apiErrorMessage(error, "That could not be done. Please try again.")}</p>}
    </section>
  );
};

export default AssistantMemoryPanel;
