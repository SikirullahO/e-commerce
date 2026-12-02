import axiosInstance from "../utils/axiosInstance";

/** The operations assistant (it keeps no memory) (agent service, behind the gateway at /agent). */

export interface AssistantMessage {
  id: number | string;
  role: "user" | "assistant";
  content: string;
}

export interface PendingApproval {
  id: string;
  summary: string;
  changes?: { field: string; from: unknown; to: unknown }[];
  approver: "actor" | "admin";
  expiresAt: string;
}

export interface AssistantState {
  enabled: boolean;
  sessionId: string | null;
  messages: AssistantMessage[];
  approvals: PendingApproval[];
}

export interface AssistantReply {
  sessionId: string;
  reply: string;
  status: string;
  approvals: PendingApproval[];
}

export const assistantKeys = {
  state: ["assistant", "state"] as const,
};

export const fetchAssistant = async () => (await axiosInstance.get<AssistantState>("/agent/api/admin/assistant")).data;

export const sendAssistantMessage = async (input: { message: string; sessionId: string | null }) =>
  (
    await axiosInstance.post<AssistantReply>("/agent/api/admin/assistant/messages", {
      message: input.message,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    })
  ).data;

export const deleteConversation = async (sessionId: string) => {
  await axiosInstance.delete(`/agent/api/admin/assistant/sessions/${sessionId}`);
};

/** Confirm or cancel what the assistant proposed; the server re-checks it before doing anything. */
export const decideApproval = async (id: string, decision: "confirm" | "cancel") =>
  (
    await axiosInstance.post<{ approval: { id: string; status: string; error: string | null } }>(
      `/agent/api/admin/approvals/${id}/${decision}`,
    )
  ).data.approval;

/** The server's message for a failed request, or `fallback`. */
export const apiErrorMessage = (error: unknown, fallback: string) =>
  (error as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;
