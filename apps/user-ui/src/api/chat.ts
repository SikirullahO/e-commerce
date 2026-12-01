import axiosInstance from "../utils/axiosInstance";
import type { ChatSummary } from "packages/components/chat/use-chat-thread";

export const CHAT_BASE = "/api/chat";

export const chatKeys = {
  list: ["chat-conversations"] as const,
  unread: ["chat-unread"] as const,
};

export const fetchConversations = async () =>
  (await axiosInstance.get<{ conversations: ChatSummary[] }>(`${CHAT_BASE}/conversations`)).data.conversations;

export const fetchUnreadChatCount = async () =>
  (await axiosInstance.get<{ count: number }>(`${CHAT_BASE}/unread-count`)).data.count;

/** The buyer's conversation with a shop, or null if they have not written yet. */
export const findConversationWithShop = async (shopId: string) =>
  (await axiosInstance.get<{ conversationId: string | null }>(`${CHAT_BASE}/shops/${shopId}`)).data.conversationId;

/** Writes to a shop, starting the conversation if needed. */
export const messageShop = async (
  shopId: string,
  message: { body: string; productId?: string; orderId?: string },
) =>
  (await axiosInstance.post<{ conversationId: string }>(`${CHAT_BASE}/shops/${shopId}/messages`, message)).data
    .conversationId;

export const reportConversation = async (conversationId: string, reason: string) => {
  await axiosInstance.post(`${CHAT_BASE}/conversations/${conversationId}/report`, { reason });
};

/** Link to the inbox, opening a chat with a shop, optionally about a product or order. */
export const inboxLink = (shopId: string, about?: { productId?: string; orderId?: string; label?: string }) => {
  const params = new URLSearchParams({ shopId });
  if (about?.productId) params.set("productId", about.productId);
  if (about?.orderId) params.set("orderId", about.orderId);
  if (about?.label) params.set("about", about.label.slice(0, 120));
  return `/inbox?${params.toString()}`;
};
