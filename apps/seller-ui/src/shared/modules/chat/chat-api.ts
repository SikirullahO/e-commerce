import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import type { ChatSummary } from "packages/components/chat/use-chat-thread";

export const SELLER_CHAT_BASE = "/api/seller/chat";

export const sellerChatKeys = {
  list: ["seller-chat-conversations"] as const,
  unread: ["seller-chat-unread"] as const,
};

export const fetchSellerConversations = async () =>
  (await axiosInstance.get<{ conversations: ChatSummary[] }>(`${SELLER_CHAT_BASE}/conversations`)).data.conversations;

export const fetchSellerUnreadChats = async () =>
  (await axiosInstance.get<{ count: number }>(`${SELLER_CHAT_BASE}/unread-count`)).data.count;

/** The conversation with the buyer of one of the shop's orders, or null. */
export const findConversationForOrder = async (orderId: string) =>
  (await axiosInstance.get<{ conversationId: string | null }>(`${SELLER_CHAT_BASE}/orders/${orderId}`)).data
    .conversationId;

/** Writes to the buyer of one of the shop's orders, starting the conversation if needed. */
export const messageBuyerAboutOrder = async (orderId: string, body: string) =>
  (await axiosInstance.post<{ conversationId: string }>(`${SELLER_CHAT_BASE}/orders/${orderId}/messages`, { body }))
    .data.conversationId;

export const reportSellerConversation = async (conversationId: string, reason: string) => {
  await axiosInstance.post(`${SELLER_CHAT_BASE}/conversations/${conversationId}/report`, { reason });
};
