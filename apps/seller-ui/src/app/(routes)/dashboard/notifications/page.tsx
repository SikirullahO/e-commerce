"use client";

import Link from "next/link";
import React, { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { BellOff, Loader2 } from "lucide-react";
import {
  fetchSellerNotifications,
  markAllSellerNotificationsRead,
  markSellerNotificationRead,
  safeInternalLink,
  SellerNotification,
  sellerNotificationKeys,
} from "apps/seller-ui/src/shared/modules/notifications/notifications-api";

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(new Date(iso));

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

/** New orders, cancellations, reviews and stock warnings for the seller. */
const NotificationsPage = () => {
  const queryClient = useQueryClient();
  const notifications = useInfiniteQuery({
    queryKey: sellerNotificationKeys.list,
    queryFn: ({ pageParam }) => fetchSellerNotifications(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  // A notification arriving between pages shifts the next page; drop the repeat.
  const items = notifications.data?.pages
    .flatMap((page) => page.notifications)
    .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: sellerNotificationKeys.list });
    queryClient.invalidateQueries({ queryKey: sellerNotificationKeys.unread });
  };
  // Only the latest attempt's error is shown; a new attempt clears it.
  const [actionError, setActionError] = useState<unknown>(null);
  const handlers = {
    onMutate: () => setActionError(null),
    onSuccess: refresh,
    onError: (error: unknown) => setActionError(error),
  };
  const markOne = useMutation({ mutationFn: markSellerNotificationRead, ...handlers });
  const markAll = useMutation({ mutationFn: markAllSellerNotificationsRead, ...handlers });
  const open = (item: SellerNotification) => {
    if (!item.read) markOne.mutate(item.id);
  };
  const hasUnread = items?.some((item) => !item.read) ?? false;

  return (
    <div className="p-8 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Notifications</h1>
          <p className="mt-1 text-sm text-slate-400">New orders, cancellations, reviews and stock warnings.</p>
        </div>
        {hasUnread && (
          <button
            type="button"
            disabled={markAll.isPending}
            onClick={() => markAll.mutate()}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800 disabled:opacity-50"
          >
            {markAll.isPending ? "Marking…" : "Mark all as read"}
          </button>
        )}
      </div>

      {actionError !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {errorMessage(actionError, "That could not be saved. Please try again.")}
        </p>
      )}

      <section aria-label="Notifications" className="mt-6 overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
        {notifications.isError ? (
          <p role="alert" className="p-4 text-sm text-red-400">Your notifications could not be loaded.</p>
        ) : !items ? (
          <div className="p-4"><Loader2 className="animate-spin" aria-label="Loading notifications" /></div>
        ) : items.length === 0 ? (
          <p className="flex items-center gap-2 p-6 text-sm text-slate-400">
            <BellOff size={16} aria-hidden="true" /> No notifications yet.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {items.map((item) => {
              const link = safeInternalLink(item.link);
              const content = (
                <>
                  <span className="flex items-start justify-between gap-3">
                    <span className={`text-sm ${item.read ? "text-slate-300" : "font-semibold text-white"}`}>
                      {!item.read && (
                        <span aria-hidden="true" className="mr-2 inline-block h-2 w-2 rounded-full bg-sky-400" />
                      )}
                      {!item.read && <span className="sr-only">Unread: </span>}
                      {item.title}
                    </span>
                    <time dateTime={item.createdAt} className="shrink-0 text-xs text-slate-500">
                      {formatTime(item.createdAt)}
                    </time>
                  </span>
                  <span className="mt-0.5 block text-sm text-slate-400">{item.body}</span>
                </>
              );
              return (
                <li key={item.id} className={item.read ? "" : "bg-sky-500/5"}>
                  {link ? (
                    <Link href={link} onClick={() => open(item)} className="block p-4 hover:bg-slate-800/60">
                      {content}
                    </Link>
                  ) : (
                    <button type="button" onClick={() => open(item)} className="block w-full p-4 text-left hover:bg-slate-800/60">
                      {content}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {notifications.hasNextPage && (
        <button
          type="button"
          disabled={notifications.isFetchingNextPage}
          onClick={() => notifications.fetchNextPage()}
          className="mt-3 rounded-md border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50"
        >
          {notifications.isFetchingNextPage ? "Loading…" : "Show older notifications"}
        </button>
      )}
    </div>
  );
};

export default NotificationsPage;
