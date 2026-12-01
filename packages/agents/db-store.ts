import {
  addAgentMessages,
  agentSpendToday,
  finishAgentTask,
  ownsAgentSession,
  recentAgentMessages,
  recordAgentAuditEvent,
  recordAgentToolCall,
  startAgentTask,
} from "@packages/db/repositories/agents";
import type { AgentStore } from "./runtime";
import type { ChatMessage } from "./types";

/** The runtime's store, backed by the ai_agent_* tables. */
export const databaseAgentStore: AgentStore = {
  ownsSession: (sessionId, actor) => ownsAgentSession(sessionId, actor),

  history: async (sessionId, limit) =>
    (await recentAgentMessages(sessionId, limit)).map((message): ChatMessage => {
      if (message.role === "tool") return { role: "tool", toolCallId: message.toolCallId ?? "", content: message.content };
      if (message.role === "assistant") {
        return { role: "assistant", content: message.content, ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}) };
      }
      return { role: "user", content: message.content };
    }),

  addMessages: (sessionId, messages) =>
    addAgentMessages(
      sessionId,
      messages.map((message) =>
        message.role === "tool"
          ? { role: "tool", content: message.content, toolCallId: message.toolCallId }
          : message.role === "assistant"
            ? { role: "assistant", content: message.content, toolCalls: message.toolCalls ?? null }
            : { role: "user", content: message.content },
      ),
    ),

  startTask: (sessionId, model) => startAgentTask(sessionId, model),
  recordToolCall: (taskId, call) => recordAgentToolCall(taskId, call),
  finishTask: (taskId, outcome) => finishAgentTask(taskId, outcome),
  recordAuditEvent: (actor, taskId, kind, details) => recordAgentAuditEvent(actor, taskId, kind, details ?? {}),
  spendToday: (actor) => agentSpendToday(actor),
};
