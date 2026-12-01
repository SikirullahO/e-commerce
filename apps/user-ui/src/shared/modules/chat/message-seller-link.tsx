"use client";

import Link from "next/link";
import React from "react";
import { MessageCircle } from "lucide-react";
import useUser from "apps/user-ui/src/hooks/useUser";
import { inboxLink } from "apps/user-ui/src/api/chat";

/** Opens the chat with a shop, about a product or order; visitors are sent to sign in first. */
const MessageSellerLink = ({
  shopId,
  productId,
  orderId,
  about,
  className = "inline-flex items-center gap-2 rounded-lg border border-brand px-4 py-2 text-sm font-medium text-brand hover:bg-brand hover:text-white",
  children = "Message seller",
}: {
  shopId: string;
  productId?: string;
  orderId?: string;
  /** Shown above the message box, e.g. the product title or order number. */
  about?: string;
  className?: string;
  children?: React.ReactNode;
}) => {
  const { user } = useUser();
  const href = user ? inboxLink(shopId, { productId, orderId, label: about }) : "/login";
  return (
    <Link href={href} className={className}>
      <MessageCircle size={16} aria-hidden="true" />
      {children}
    </Link>
  );
};

export default MessageSellerLink;
