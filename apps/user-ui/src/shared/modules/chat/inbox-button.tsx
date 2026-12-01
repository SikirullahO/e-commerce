"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { chatKeys, fetchUnreadChatCount } from "apps/user-ui/src/api/chat";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";

const POLL_MS = 30_000;

/** Header link to the buyer's messages, with how many conversations have unread messages. */
const InboxButton = () => {
  const hydrated = useHydrated();
  const unread = useQuery({
    queryKey: chatKeys.unread,
    queryFn: fetchUnreadChatCount,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
  const count = hydrated ? unread.data ?? 0 : 0;
  const label = count > 0 ? `Messages, ${count} unread` : "Messages";

  return (
    <Link href="/inbox" className="relative" aria-label={label}>
      <MessageCircle aria-hidden="true" />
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

export default InboxButton;
