"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { fetchUnreadNotificationCount, notificationKeys } from "apps/user-ui/src/api/notifications";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";

const POLL_MS = 60_000;

/** Header bell with the signed-in buyer's unread notification count. */
const NotificationBell = () => {
  const hydrated = useHydrated();
  const unread = useQuery({
    queryKey: notificationKeys.unread,
    queryFn: fetchUnreadNotificationCount,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
  const count = hydrated ? unread.data ?? 0 : 0;
  const label = count > 0 ? `Notifications, ${count} unread` : "Notifications";

  return (
    <Link href="/profile?tab=notifications" className="relative" aria-label={label}>
      <Bell aria-hidden="true" />
      {count > 0 && (
        <span
          aria-hidden="true"
          className="absolute -right-2.5 -top-2.5 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white bg-red-500 px-1 text-xs font-medium text-white"
        >
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
};

export default NotificationBell;
