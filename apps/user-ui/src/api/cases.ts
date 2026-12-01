import axiosInstance from "../utils/axiosInstance";

export type CaseKind = "cancellation" | "return" | "dispute";
export type CaseStatus =
  | "requested"
  | "approved"
  | "open"
  | "accepted"
  | "declined"
  | "completed"
  | "withdrawn"
  | "resolved"
  | "escalated";

export interface OrderCase {
  id: string;
  shopOrderId: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: string;
  details: string;
  items: { orderItemId: string; quantity: number; title: string; unitPrice: number }[] | null;
  refundAmount: number | null;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  sellerResponse: string | null;
  outcome: "refund_buyer" | "release_to_seller" | null;
  outcomeNote: string | null;
  refund: { amount: number; refundedAt: string | null } | null;
  createdAt: string;
  /** Last change (for an approved return: when it was approved). */
  updatedAt: string;
  closedAt: string | null;
}

export interface CaseMessage {
  id: number;
  author: "buyer" | "seller" | "admin";
  body: string;
  createdAt: string;
}

export interface CasePolicy {
  returnWindowDays: number;
  answerDays: number;
  escalationDays: number;
}

export const OPEN_CASE_STATUSES: CaseStatus[] = ["requested", "approved", "open"];

export const caseKeys = {
  forOrder: (orderId: string) => ["order-cases", orderId] as const,
  thread: (caseId: string) => ["case", caseId] as const,
};

export const fetchOrderCases = async (orderId: string) =>
  (await axiosInstance.get<{ cases: OrderCase[]; policy: CasePolicy }>(`/order/api/orders/${orderId}/cases`)).data;

export const fetchCaseThread = async (caseId: string) =>
  (await axiosInstance.get<{ case: OrderCase; messages: CaseMessage[] }>(`/order/api/cases/${caseId}`)).data;

export const openCase = async (
  shopOrderId: string,
  input: { kind: CaseKind; reason: string; details: string; items?: { orderItemId: string; quantity: number }[] },
) => (await axiosInstance.post<{ caseId: string }>(`/order/api/shop-orders/${shopOrderId}/cases`, input)).data.caseId;

export const sendCaseMessage = async (caseId: string, body: string) => {
  await axiosInstance.post(`/order/api/cases/${caseId}/messages`, { body });
};

export const withdrawCase = async (caseId: string) => {
  await axiosInstance.post(`/order/api/cases/${caseId}/withdraw`);
};

export const REASON_TEXT: Record<string, string> = {
  changed_mind: "I changed my mind",
  ordered_by_mistake: "I ordered by mistake",
  found_better_price: "I found a better price",
  delivery_too_slow: "Delivery is taking too long",
  damaged: "It arrived damaged",
  wrong_item: "I received the wrong item",
  not_as_described: "It is not as described",
  missing_parts: "Parts are missing",
  not_received: "I have not received it",
  request_declined: "The shop declined my request",
  seller_not_responding: "The shop is not responding",
  other: "Something else",
};

export const REASONS: Record<CaseKind, string[]> = {
  cancellation: ["changed_mind", "ordered_by_mistake", "found_better_price", "delivery_too_slow", "other"],
  return: ["damaged", "wrong_item", "not_as_described", "missing_parts", "other"],
  dispute: ["not_received", "request_declined", "seller_not_responding", "not_as_described", "other"],
};

export const KIND_TEXT: Record<CaseKind, string> = {
  cancellation: "Cancellation request",
  return: "Return request",
  dispute: "Dispute with Ebuy",
};

export const STATUS_TEXT: Record<CaseStatus, string> = {
  requested: "Waiting for the shop",
  approved: "Approved: send the items back",
  open: "Ebuy is reviewing",
  accepted: "Accepted",
  declined: "Declined by the shop",
  completed: "Completed",
  withdrawn: "Withdrawn",
  resolved: "Decided by Ebuy",
  escalated: "Taken to Ebuy",
};
