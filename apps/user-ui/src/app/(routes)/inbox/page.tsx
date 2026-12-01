"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, MessageCircle } from "lucide-react";
import useUser from "apps/user-ui/src/hooks/useUser";
import { chatKeys, fetchConversations, findConversationWithShop, messageShop } from "apps/user-ui/src/api/chat";
import { fetchShop } from "apps/user-ui/src/api/shops";
import ChatThread, { Composer } from "apps/user-ui/src/shared/modules/chat/chat-thread";

const LIST_POLL_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const formatWhen = (iso: string) => {
  const date = new Date(iso);
  const sameDay = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat("en-NG", {
    ...(sameDay ? { timeStyle: "short" } : { dateStyle: "medium" }),
    timeZone: "Africa/Lagos",
  }).format(date);
};

/** First message to a shop the buyer has not written to yet. */
const NewConversation = ({
  shopId,
  context,
  onStarted,
}: {
  shopId: string;
  context: { productId?: string; orderId?: string; label?: string } | null;
  onStarted: (conversationId: string) => void;
}) => {
  const shop = useQuery({ queryKey: ["shop", shopId], queryFn: () => fetchShop(shopId) });
  if (shop.isError) return <p role="alert" className="p-6 text-sm text-red-600">This shop cannot be messaged.</p>;
  if (!shop.data) return <div className="p-6"><Loader2 className="animate-spin text-gray-400" aria-label="Loading shop" /></div>;
  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-gray-100 px-4 py-3 font-semibold">{shop.data.name}</header>
      <p className="flex-1 px-4 py-6 text-sm text-gray-500">
        Ask {shop.data.name} about a product or your order. Keep payments on Ebuy: never pay a seller outside the site.
      </p>
      <Composer
        contextLabel={context?.label}
        placeholder={`Message ${shop.data.name}`}
        onSend={async (body) => {
          const id = await messageShop(shopId, {
            body,
            ...(context?.productId ? { productId: context.productId } : {}),
            ...(context?.orderId ? { orderId: context.orderId } : {}),
          });
          onStarted(id);
        }}
      />
    </div>
  );
};

const Inbox = () => {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isLoading: userLoading } = useUser();

  const conversationId = UUID.test(params.get("c") ?? "") ? params.get("c") : null;
  const shopId = UUID.test(params.get("shopId") ?? "") ? params.get("shopId") : null;
  const productId = params.get("productId") ?? undefined;
  const orderId = params.get("orderId") ?? undefined;
  const label = params.get("about") ?? undefined;
  const context = useMemo(
    () => (productId || orderId ? { productId, orderId, label } : null),
    [productId, orderId, label],
  );

  useEffect(() => {
    if (!userLoading && !user) router.replace(`/login`);
  }, [user, userLoading, router]);

  const conversations = useQuery({
    queryKey: chatKeys.list,
    queryFn: fetchConversations,
    enabled: Boolean(user),
    refetchInterval: LIST_POLL_MS,
  });

  // "Message seller" opens the existing conversation with that shop, if any.
  const existing = useQuery({
    queryKey: ["chat-with-shop", shopId],
    queryFn: () => findConversationWithShop(shopId!),
    enabled: Boolean(user && shopId && !conversationId),
  });
  useEffect(() => {
    if (!existing.data || conversationId) return;
    const next = new URLSearchParams(params.toString());
    next.delete("shopId");
    next.set("c", existing.data);
    router.replace(`/inbox?${next.toString()}`);
  }, [existing.data, conversationId, params, router]);

  const refreshLists = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: chatKeys.list });
    queryClient.invalidateQueries({ queryKey: chatKeys.unread });
  }, [queryClient]);

  if (userLoading || !user) {
    return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-gray-400" aria-label="Loading" /></div>;
  }

  const showing = conversationId || (shopId && existing.isFetched && !existing.data);

  return (
    <div className="mx-auto w-[95%] py-8 md:w-[80%]">
      <h1 className="font-Poppins text-2xl font-semibold">Messages</h1>
      <div className="mt-4 grid h-[70vh] min-h-[420px] overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm md:grid-cols-[320px_1fr]">
        <nav aria-label="Conversations" className={`overflow-y-auto border-r border-gray-100 ${showing ? "hidden md:block" : ""}`}>
          {conversations.isError ? (
            <p role="alert" className="p-4 text-sm text-red-600">Your conversations could not be loaded.</p>
          ) : !conversations.data ? (
            <div className="p-4"><Loader2 className="animate-spin text-gray-400" aria-label="Loading conversations" /></div>
          ) : conversations.data.length === 0 ? (
            <p className="p-4 text-sm text-gray-500">No messages yet. Use &quot;Message seller&quot; on a product or order.</p>
          ) : (
            <ul>
              {conversations.data.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/inbox?c=${c.id}`}
                    aria-current={c.id === conversationId ? "page" : undefined}
                    className={`block border-b border-gray-50 px-4 py-3 hover:bg-gray-50 ${c.id === conversationId ? "bg-gray-50" : ""}`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate ${c.unreadCount > 0 ? "font-semibold" : ""}`}>{c.shop.name}</span>
                      <span className="shrink-0 text-xs text-gray-500">{formatWhen(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-gray-500">
                        {c.lastMessage ? `${c.lastMessage.sender === "buyer" ? "You: " : ""}${c.lastMessage.body}` : ""}
                      </span>
                      {c.unreadCount > 0 && (
                        <span className="rounded-full bg-red-500 px-1.5 text-xs text-white">
                          {c.unreadCount}
                          <span className="sr-only"> unread</span>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <section aria-label="Conversation" className={`min-h-0 ${showing ? "" : "hidden md:block"}`}>
          {showing && (
            <Link href="/inbox" className="flex items-center gap-1 px-4 pt-3 text-sm text-gray-500 md:hidden">
              <ArrowLeft size={14} aria-hidden="true" /> All messages
            </Link>
          )}
          {conversationId ? (
            <ChatThread conversationId={conversationId} onChange={refreshLists} context={context} />
          ) : shopId ? (
            existing.isFetched && !existing.data ? (
              <NewConversation
                shopId={shopId}
                context={context}
                onStarted={(id) => {
                  refreshLists();
                  router.replace(`/inbox?c=${id}`);
                }}
              />
            ) : (
              <div className="p-6"><Loader2 className="animate-spin text-gray-400" aria-label="Loading" /></div>
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-gray-400">
              <MessageCircle size={40} aria-hidden="true" />
              <p className="text-sm">Choose a conversation</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

const InboxPage = () => (
  <Suspense fallback={null}>
    <Inbox />
  </Suspense>
);

export default InboxPage;
