import {
  addAgentMessages,
  finishAgentTask,
  ownsAgentSession,
  recentAgentHistory,
  recordAgentAuditEvent,
  recordAgentToolCall,
  startAgentTaskWithinBudget,
} from "@packages/db/repositories/agents";
import type { AgentStore } from "./runtime";
import type { ChatMessage } from "./types";

/** The runtime's store, backed by the ai_agent_* tables. */
export const databaseAgentStore: AgentStore = {
  ownsSession: (sessionId, actor) => ownsAgentSession(sessionId, actor),

  history: async (sessionId, limit) => {
    const { messages: rows, earlierOmitted } = await recentAgentHistory(sessionId, limit);
    const messages = rows.map((message): ChatMessage => {
      if (message.role === "tool") return { role: "tool", toolCallId: message.toolCallId ?? "", content: message.content };
      if (message.role === "assistant") {
        return { role: "assistant", content: message.content, ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}) };
      }
      return { role: "user", content: message.content };
    });
    return { messages, earlierOmitted };
  },

  addMessages: (sessionId, messages, taskId) =>
    addAgentMessages(
      sessionId,
      messages.map((message) =>
        message.role === "tool"
          ? { role: "tool", content: message.content, toolCallId: message.toolCallId }
          : message.role === "assistant"
            ? { role: "assistant", content: message.content, toolCalls: message.toolCalls ?? null }
            : { role: "user", content: message.content },
      ),
      taskId ?? null,
    ),

  startTaskWithinBudget: (sessionId, model, actor, budget) => startAgentTaskWithinBudget(sessionId, model, actor, budget),
  recordToolCall: (taskId, call) => recordAgentToolCall(taskId, call),
  finishTask: (taskId, outcome) => finishAgentTask(taskId, outcome),
  recordAuditEvent: (actor, taskId, kind, details) => recordAgentAuditEvent(actor, taskId, kind, details ?? {}),
};
