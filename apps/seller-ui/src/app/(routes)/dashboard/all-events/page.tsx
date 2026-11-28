"use client";

import Link from "next/link";
import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import toast from "react-hot-toast";
import { ImageOff, Loader2, Plus } from "lucide-react";
import {
  endEvent,
  EventStatus,
  EVENTS_QUERY_KEY,
  fetchEvents,
  formatLagos,
  money,
} from "apps/seller-ui/src/shared/modules/events/events-api";

const STATUS_STYLE: Record<EventStatus, string> = {
  running: "bg-emerald-500/15 text-emerald-300",
  upcoming: "bg-sky-500/15 text-sky-300",
  ended: "bg-slate-500/20 text-slate-400",
};

const STATUS_TEXT: Record<EventStatus, string> = {
  running: "Running",
  upcoming: "Upcoming",
  ended: "Ended",
};

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

/** All Events: the shop's limited-time offers, with ending them early. */
const AllEventsPage = () => {
  const queryClient = useQueryClient();
  const events = useQuery({ queryKey: EVENTS_QUERY_KEY, queryFn: fetchEvents });
  const end = useMutation({
    mutationFn: endEvent,
    onSuccess: () => {
      toast.success("Event ended. The normal price applies again.");
      queryClient.invalidateQueries({ queryKey: EVENTS_QUERY_KEY });
      // Product lists show the current price, which changes when an event ends.
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      queryClient.invalidateQueries({ queryKey: ["seller-shop-products"] });
    },
    onError: (error) => toast.error(errorMessage(error, "The event could not be ended.")),
  });

  return (
    <div className="p-8 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Events</h1>
          <p className="mt-1 text-sm text-slate-400">Limited-time offers on your products, in Lagos time.</p>
        </div>
        <Link href="/dashboard/create-event" className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500">
          <Plus size={16} aria-hidden="true" /> Create event
        </Link>
      </div>

      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        {events.isError ? (
          <p role="alert" className="p-4 text-sm text-red-400">Your events could not be loaded.</p>
        ) : !events.data ? (
          <div className="p-4"><Loader2 className="animate-spin" aria-label="Loading events" /></div>
        ) : events.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">
            No events yet. <Link href="/dashboard/create-event" className="text-sky-400 hover:underline">Create your first one.</Link>
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">Product</th>
                <th scope="col" className="p-4 font-medium">Offer price</th>
                <th scope="col" className="p-4 font-medium">Starts</th>
                <th scope="col" className="p-4 font-medium">Ends</th>
                <th scope="col" className="p-4 font-medium">Status</th>
                <th scope="col" className="p-4 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {events.data.map((event) => (
                <tr key={event.productId} className="border-t border-slate-800">
                  <td className="p-4">
                    <span className="flex items-center gap-3">
                      {event.image ? (
                        <img src={event.image} alt="" className="h-10 w-10 rounded object-cover" />
                      ) : (
                        <span className="flex h-10 w-10 items-center justify-center rounded bg-slate-800 text-slate-500">
                          <ImageOff size={16} aria-hidden="true" />
                        </span>
                      )}
                      {event.title}
                    </span>
                  </td>
                  <td className="p-4">
                    {event.offerPrice !== null ? money(event.offerPrice, event.currency) : "—"}
                    <span className="block text-xs text-slate-500">
                      Normally {money(event.salePrice, event.currency)}
                    </span>
                  </td>
                  <td className="p-4"><time dateTime={event.startsAt}>{formatLagos(event.startsAt)}</time></td>
                  <td className="p-4"><time dateTime={event.endsAt}>{formatLagos(event.endsAt)}</time></td>
                  <td className="p-4">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[event.status]}`}>
                      {STATUS_TEXT[event.status]}
                    </span>
                  </td>
                  <td className="p-4 text-right">
                    {event.status !== "ended" && (
                      <button
                        type="button"
                        disabled={end.isPending}
                        onClick={() => {
                          if (window.confirm(`End the event on ${event.title} now?`)) end.mutate(event.productId);
                        }}
                        className="rounded-md border border-slate-700 px-3 py-1 text-xs hover:bg-slate-800 disabled:opacity-50"
                      >
                        {end.isPending && end.variables === event.productId ? "Ending…" : "End now"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default AllEventsPage;
