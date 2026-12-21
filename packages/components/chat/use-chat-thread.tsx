"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AxiosInstance } from "axios";

/**
 * One chat conversation for the storefront or the seller dashboard: loads the
 * latest messages, polls for new ones while the tab is visible, loads older
 * pages on request, sends, and marks what has been shown as read. Message
 * text is plain text: render it as text, never as HTML.
 */

export type ChatSide = "buyer" | "seller";

export interface ChatMessage {
  id: number;
  sender: ChatSide;
  body: string;
  createdAt: string;
  product: { id: string; title: string; slug: string } | null;
  order: { id: string; orderNumber: string } | null;
}

export interface ChatConversation {
  id: string;
  shop: { id: string; name: string; avatarUrl: string | null };
  buyer: { name: string };
  createdAt: string;
  otherLastReadId: number;
  reported: boolean;
}

export interface ChatSummary {
  id: string;
  shop: { id: string; name: string; avatarUrl: string | null };
  buyer: { name: string };
  lastMessage: { body: string; sender: ChatSide; createdAt: string } | null;
  unreadCount: number;
  lastMessageAt: string;
}

const POLL_MS = 5000;

/** Error text from the API, or a fallback. */
export const chatErrorMessage = (error: unknown, fallback: string) =>
  (error as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

/** Adds messages in id order, without duplicates. */
const merge = (current: ChatMessage[], incoming: ChatMessage[]) => {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
};

export const useChatThread = (
  client: AxiosInstance,
  /** "/api/chat" for buyers, "/api/seller/chat" for sellers. */
  basePath: string,
  conversationId: string | null,
  onChange?: () => void,
) => {
  const [conversation, setConversation] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const lastId = useRef(0);
  const lastMarked = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const url = conversationId ? `${basePath}/conversations/${conversationId}` : null;
  // The conversation now shown: late answers for another one are dropped.
  const currentUrl = useRef(url);
  currentUrl.current = url;

  // Load the conversation and its latest page whenever it changes.
  useEffect(() => {
    setConversation(null);
    setMessages([]);
    setHasOlder(false);
    setLoadError(null);
    lastId.current = 0;
    lastMarked.current = 0;
    if (!url) return;
    let active = true;
    setLoading(true);
    Promise.all([
      client.get<{ conversation: ChatConversation }>(url),
      client.get<{ messages: ChatMessage[]; hasMore: boolean }>(`${url}/messages`),
    ])
      .then(([header, page]) => {
        if (!active) return;
        setConversation(header.data.conversation);
        setMessages(page.data.messages);
        setHasOlder(page.data.hasMore);
        lastId.current = page.data.messages.at(-1)?.id ?? 0;
      })
      .catch((error) => active && setLoadError(chatErrorMessage(error, "This conversation could not be loaded.")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [client, url]);

  /** Fetches messages newer than the last one shown. */
  const poll = useCallback(async () => {
    if (!url) return;
    const { data } = await client.get<{ messages: ChatMessage[]; otherLastReadId: number; reported: boolean }>(
      `${url}/messages`,
      { params: { after: lastId.current } },
    );
    if (currentUrl.current !== url) return;
    if (data.messages.length > 0) {
      lastId.current = Math.max(lastId.current, data.messages.at(-1)!.id);
      setMessages((current) => merge(current, data.messages));
      onChangeRef.current?.();
    }
    // The other side's "seen" position and the report state come with each poll.
    setConversation((current) =>
      current ? { ...current, otherLastReadId: data.otherLastReadId, reported: data.reported } : current,
    );
  }, [client, url]);

  // Poll while the conversation is open and the tab is visible.
  useEffect(() => {
    if (!url || loading || loadError) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") poll().catch(() => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [url, loading, loadError, poll]);

  // Mark what is shown as read, only while the person can see it. A failed
  // attempt is retried on the next poll or when the tab becomes visible.
  const newestId = messages.at(-1)?.id ?? 0;
  const markRead = useCallback(() => {
    if (!url || newestId <= lastMarked.current || document.visibilityState !== "visible") return;
    const upToId = newestId;
    lastMarked.current = upToId;
    client
      .post(`${url}/read`, { upToId })
      .then(() => onChangeRef.current?.())
      .catch(() => {
        if (lastMarked.current === upToId) lastMarked.current = 0;
      });
  }, [client, url, newestId]);
  useEffect(() => {
    markRead();
    document.addEventListener("visibilitychange", markRead);
    const retry = window.setInterval(markRead, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", markRead);
      window.clearInterval(retry);
    };
  }, [markRead]);

  const loadOlder = useCallback(async () => {
    if (!url || loadingOlder || messages.length === 0) return;
    setLoadingOlder(true);
    try {
      const { data } = await client.get<{ messages: ChatMessage[]; hasMore: boolean }>(`${url}/messages`, {
        params: { before: messages[0].id },
      });
      if (currentUrl.current !== url) return;
      setMessages((current) => merge(current, data.messages));
      setHasOlder(data.hasMore);
    } finally {
      setLoadingOlder(false);
    }
  }, [client, url, loadingOlder, messages]);

  /**
   * Sends a message in this conversation. Success is the server saving it;
   * the refresh that shows it afterwards may fail without the message being
   * reported as unsent (which would invite sending it twice).
   */
  const send = useCallback(
    async (body: string, context?: { productId?: string; orderId?: string }) => {
      if (!url) return;
      await client.post(`${url}/messages`, { body, ...context });
      poll().catch(() => undefined);
    },
    [client, url, poll],
  );

  return { conversation, messages, hasOlder, loading, loadError, loadingOlder, loadOlder, send, refresh: poll };
};
