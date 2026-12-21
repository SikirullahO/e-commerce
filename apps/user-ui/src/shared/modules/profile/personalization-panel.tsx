"use client";

import Link from "next/link";
import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import {
  clearBrowsingHistory,
  fetchPersonalization,
  Personalization,
  savePersonalization,
} from "apps/user-ui/src/api/recommendations";
import { formatDate } from "apps/user-ui/src/utils/dates";

const KEY = ["personalization"];

/**
 * What Ebuy uses to recommend products to this buyer, and their controls:
 * turn personalisation off (which also deletes the activity kept) or clear
 * their browsing history. Interests are shown as guesses, not facts.
 */
const PersonalizationPanel = () => {
  const queryClient = useQueryClient();
  const data = useQuery({ queryKey: KEY, queryFn: fetchPersonalization });
  const update = (next: Personalization) => {
    queryClient.setQueryData(KEY, next);
    queryClient.invalidateQueries({ queryKey: ["recommendations"] });
    queryClient.invalidateQueries({ queryKey: ["assistant", "memory"] });
  };
  const toggle = useMutation({ mutationFn: savePersonalization, onSuccess: update });
  const clear = useMutation({ mutationFn: clearBrowsingHistory, onSuccess: update });

  if (data.isError) return <p role="alert" className="text-red-600">Your personalisation settings could not be loaded.</p>;
  if (!data.data) return <Loader2 className="animate-spin text-gray-400" aria-label="Loading" />;
  const p = data.data;
  const busy = toggle.isPending || clear.isPending;
  const error = toggle.error ?? clear.error;

  return (
    <div className="space-y-6 text-sm">
      <div>
        <h2 className="font-Poppins text-xl font-semibold">Personalisation</h2>
        <p className="mt-1 text-gray-600">
          Ebuy suggests products from what you look at, add to your cart or wishlist, and buy. Only you see this, and
          other shoppers never see your activity.
        </p>
      </div>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={p.enabled}
          disabled={busy}
          onChange={(event) => {
            const enabled = event.target.checked;
            if (enabled || window.confirm("Turn off personalised suggestions? This also deletes your browsing history here and what the shopping assistant remembers.")) {
              toggle.mutate(enabled);
            }
          }}
          className="mt-1 h-4 w-4 accent-brand"
        />
        <span>
          <span className="block font-medium text-gray-900">Personalise my suggestions</span>
          <span className="block text-gray-600">
            When this is off, your activity is not kept and you see what is popular instead. Your orders are not affected.
          </span>
        </span>
      </label>

      {p.enabled && (
        <>
          <section aria-labelledby="interests-heading">
            <h3 id="interests-heading" className="font-semibold text-gray-900">What we think you like</h3>
            <p className="text-gray-600">Guessed from your activity. It is not something you told us.</p>
            {p.inferredInterests.length === 0 ? (
              <p className="mt-2 text-gray-500">Nothing yet.</p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-2">
                {p.inferredInterests.map((interest) => (
                  <li key={interest.category} className="rounded-full bg-gray-100 px-3 py-1">{interest.category}</li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="viewed-heading">
            <h3 id="viewed-heading" className="font-semibold text-gray-900">Recently viewed</h3>
            {p.recentlyViewed.length === 0 ? (
              <p className="mt-2 text-gray-500">No products viewed yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-gray-100">
                {p.recentlyViewed.map((item) => (
                  <li key={item.productId} className="flex justify-between gap-3 py-2">
                    <Link href={`/product/${item.slug}`} className="text-brand hover:underline">{item.title}</Link>
                    <span className="text-gray-500">{formatDate(item.viewedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div>
            <button
              type="button"
              disabled={busy || p.activityCount === 0}
              onClick={() => {
                if (window.confirm("Delete your browsing history? Suggestions will start again from scratch.")) clear.mutate();
              }}
              className="rounded-lg border border-gray-300 px-4 py-2 hover:bg-gray-50 disabled:opacity-50"
            >
              {clear.isPending ? "Deleting…" : `Delete my browsing history (${p.activityCount})`}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-red-600">{apiErrorMessage(error, "That could not be saved. Please try again.")}</p>}
    </div>
  );
};

export default PersonalizationPanel;
