"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { assistantKeys, fetchMemory, forgetAllMemory, forgetMemoryNote } from "apps/user-ui/src/api/assistant";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import { formatDate } from "apps/user-ui/src/utils/dates";

const TOPIC_LABEL: Record<string, string> = {
  category: "Category",
  budget: "Budget",
  size: "Size",
  brand: "Brand",
  style: "Style",
  other: "Other",
};

/**
 * What the shopping assistant remembers for this customer: only preferences
 * they told it. They can delete any note, or all of them.
 */
const AssistantMemoryPanel = () => {
  const queryClient = useQueryClient();
  const memory = useQuery({ queryKey: assistantKeys.memory, queryFn: fetchMemory });
  const refresh = () => queryClient.invalidateQueries({ queryKey: assistantKeys.memory });
  const forget = useMutation({ mutationFn: forgetMemoryNote, onSuccess: refresh });
  const forgetAll = useMutation({ mutationFn: forgetAllMemory, onSuccess: refresh });

  if (memory.isError) return <p role="alert" className="text-sm text-red-600">What the assistant remembers could not be loaded.</p>;
  if (!memory.data) return <Loader2 className="animate-spin text-gray-400" aria-label="Loading" />;
  const { notes, personalizationEnabled } = memory.data;
  const busy = forget.isPending || forgetAll.isPending;
  const error = forget.error ?? forgetAll.error;

  return (
    <section aria-labelledby="assistant-memory-heading" className="space-y-3 border-t border-gray-200 pt-6 text-sm">
      <div>
        <h3 id="assistant-memory-heading" className="font-semibold text-gray-900">What the shopping assistant remembers</h3>
        <p className="text-gray-600">
          Only preferences you told it, such as your size or budget, so it can help you next time. Nothing personal is kept.
          {!personalizationEnabled && " Personalisation is off, so it remembers nothing."}
        </p>
      </div>
      {notes.length === 0 ? (
        <p className="text-gray-500">Nothing yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100">
            {notes.map((note) => (
              <li key={note.id} className="flex items-start justify-between gap-3 py-2">
                <span>
                  <span className="mr-2 rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{TOPIC_LABEL[note.topic] ?? note.topic}</span>
                  {note.note}
                  <span className="block text-xs text-gray-500">Since {formatDate(note.createdAt)}</span>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => forget.mutate(note.id)}
                  aria-label={`Forget "${note.note}"`}
                  className="shrink-0 text-brand hover:underline disabled:opacity-50"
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
            className="rounded-lg border border-gray-300 px-4 py-2 hover:bg-gray-50 disabled:opacity-50"
          >
            {forgetAll.isPending ? "Forgetting…" : "Forget everything"}
          </button>
        </>
      )}
      {error && <p role="alert" className="text-red-600">{apiErrorMessage(error, "That could not be done. Please try again.")}</p>}
    </section>
  );
};

export default AssistantMemoryPanel;
