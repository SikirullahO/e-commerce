"use client";

import Link from "next/link";
import React, { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { BellOff, Loader2 } from "lucide-react";
import {
  AppNotification,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationKeys,
  safeInternalLink,
} from "apps/user-ui/src/api/notifications";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import { formatOrderDate } from "apps/user-ui/src/shared/modules/orders/order-status";

/** The buyer's notifications, newest first, with marking read. */
const NotificationsPanel = () => {
  const queryClient = useQueryClient();
  const notifications = useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam }) => fetchNotifications(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  // A notification arriving between pages shifts the next page; drop the repeat.
  const items = notifications.data?.pages
    .flatMap((page) => page.notifications)
    .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: notificationKeys.list });
    queryClient.invalidateQueries({ queryKey: notificationKeys.unread });
  };
  // Only the latest attempt's error is shown; a new attempt clears it.
  const [actionError, setActionError] = useState<unknown>(null);
  const handlers = {
    onMutate: () => setActionError(null),
    onSuccess: refresh,
    onError: (error: unknown) => setActionError(error),
  };
  const markOne = useMutation({ mutationFn: markNotificationRead, ...handlers });
  const markAll = useMutation({ mutationFn: markAllNotificationsRead, ...handlers });

  const open = (notification: AppNotification) => {
    if (!notification.read) markOne.mutate(notification.id);
  };

  const hasUnread = items?.some((item) => !item.read) ?? false;

  return (
    <section aria-labelledby="notifications-heading">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="notifications-heading" className="text-lg font-semibold">
          Notifications
        </h2>
        {hasUnread && (
          <button
            type="button"
            disabled={markAll.isPending}
            onClick={() => markAll.mutate()}
            className="text-sm text-brand underline disabled:opacity-50"
          >
            {markAll.isPending ? "Marking…" : "Mark all as read"}
          </button>
        )}
      </div>

      {actionError !== null && (
        <p role="alert" className="mb-3 text-sm text-red-600">
          {apiErrorMessage(actionError, "That could not be saved. Please try again.")}
        </p>
      )}

      {notifications.isError ? (
        <p role="alert" className="text-sm text-red-600">Your notifications could not be loaded.</p>
      ) : !items ? (
        <Loader2 className="animate-spin" aria-label="Loading notifications" />
      ) : items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-gray-600">
          <BellOff size={16} aria-hidden="true" /> No notifications yet. Order updates will appear here.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
          {items.map((item) => {
            const link = safeInternalLink(item.link);
            const content = (
              <>
                <span className="flex items-start justify-between gap-3">
                  <span className={`text-sm ${item.read ? "text-gray-700" : "font-semibold text-gray-900"}`}>
                    {!item.read && <span className="sr-only">Unread: </span>}
                    {item.title}
                  </span>
                  <time dateTime={item.createdAt} className="shrink-0 text-xs text-gray-500">
                    {formatOrderDate(item.createdAt)}
                  </time>
                </span>
                <span className="mt-0.5 block text-sm text-gray-600">{item.body}</span>
              </>
            );
            return (
              <li key={item.id} className={item.read ? "" : "bg-brand/5"}>
                {link ? (
                  <Link href={link} onClick={() => open(item)} className="block p-4 hover:bg-gray-50">
                    {content}
                  </Link>
                ) : (
                  <button type="button" onClick={() => open(item)} className="block w-full p-4 text-left hover:bg-gray-50">
                    {content}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {notifications.hasNextPage && (
        <button
          type="button"
          disabled={notifications.isFetchingNextPage}
          onClick={() => notifications.fetchNextPage()}
          className="mt-3 rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
        >
          {notifications.isFetchingNextPage ? "Loading…" : "Show older notifications"}
        </button>
      )}
    </section>
  );
};

export default NotificationsPanel;
