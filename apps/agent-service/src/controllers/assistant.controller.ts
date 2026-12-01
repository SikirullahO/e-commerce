import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import { AgentActor, runAgent, SessionNotFoundError } from "@packages/agents";
import { customerContext } from "@packages/agents/agents/customer";
import { databaseAgentStore } from "@packages/agents/db-store";
import {
  createAgentSession,
  deleteAgentSession,
  latestAgentSession,
  ownsAgentSession,
  visibleAgentMessages,
} from "@packages/db/repositories/agents";
import { listMyApprovalRequests } from "@packages/db/repositories/approvals";
import { clearCustomerMemory, deleteCustomerMemory, listCustomerMemory, memoryAllowed } from "@packages/db/repositories/customer-memory";
import { isUuid } from "@packages/utils/ids";
import { agentConfig, approvals, customer, model, registry } from "../config";
import { createRateLimiter } from "../rate-limit";

/**
 * The customer's shopping assistant. The customer is always the signed-in
 * user from the session; sessions, messages, approvals and memory are only
 * ever looked up together with that user.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const MAX_MESSAGE = 1_000;
const SHOWN_MESSAGES = 50;

const limiter = createRateLimiter({
  max: agentConfig.chatMessagesPerWindow,
  windowMs: agentConfig.chatWindowMinutes * 60_000,
});
/** One answer at a time per customer (a double send would race on the same conversation). */
const answering = new Set<string>();

const userOf = (req: Request) => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const pendingApprovals = async (userId: string) =>
  (await listMyApprovalRequests({ type: "user", id: userId }, { status: "pending", limit: 10, offset: 0 }))
    .filter((request) => request.expiresAt.getTime() > Date.now())
    .map((request) => ({ id: request.id, summary: request.summary, approver: request.approver, expiresAt: request.expiresAt }));

/** POST /user/assistant/messages { message, sessionId? }: one question, one answer. */
export const postMessage = wrap(async (req, res) => {
  const userId = userOf(req);
  if (!model) throw new ServiceUnavailableError("The shopping assistant is not available right now.");
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE) throw new ValidationError(`Write a message of up to ${MAX_MESSAGE} characters.`);
  const requested = req.body?.sessionId;
  if (requested !== undefined && requested !== null && !isUuid(requested)) throw new NotFoundError("Conversation not found.");

  if (answering.has(userId)) throw new ConflictError("Please wait for the answer to your last message.");
  const allowed = limiter.take(userId);
  if (!allowed.allowed) {
    res.setHeader("Retry-After", String(allowed.retryAfterSeconds));
    throw new RateLimitError("You are sending messages too quickly. Please wait a little.");
  }

  answering.add(userId);
  try {
    const me = { type: "user" as const, id: userId };
    // A conversation that is gone (deleted elsewhere, or by retention) is
    // replaced by a new one; someone else's is never used.
    const sessionId = requested && (await ownsAgentSession(requested, me)) ? requested : await createAgentSession(me);
    // The actor comes from the session only.
    const actor: AgentActor = { role: "customer", userId };
    const result = await runAgent(
      { agent: customer, actor, sessionId, message, context: await customerContext(userId) },
      { model, registry, store: databaseAgentStore, limits: agentConfig.limits, approvals },
    );
    res.status(200).json({
      success: true,
      sessionId,
      reply: result.reply,
      status: result.status,
      approvals: result.approvals,
    });
  } catch (error) {
    if (error instanceof SessionNotFoundError) throw new NotFoundError("Conversation not found.");
    throw error;
  } finally {
    answering.delete(userId);
  }
});

/** GET /user/assistant: whether it is on, the latest conversation and pending confirmations. */
export const getAssistant = wrap(async (req, res) => {
  const userId = userOf(req);
  const me = { type: "user" as const, id: userId };
  const sessionId = await latestAgentSession(me);
  const [messages, pending] = await Promise.all([
    sessionId ? visibleAgentMessages(sessionId, me, SHOWN_MESSAGES) : Promise.resolve([]),
    pendingApprovals(userId),
  ]);
  res.status(200).json({
    success: true,
    enabled: agentConfig.enabled,
    sessionId,
    messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })),
    approvals: pending,
  });
});

/** DELETE /user/assistant/sessions/:id: deletes a conversation. */
export const deleteSession = wrap(async (req, res) => {
  const userId = userOf(req);
  if (!isUuid(req.params.id) || !(await deleteAgentSession(req.params.id, { type: "user", id: userId }))) {
    throw new NotFoundError("Conversation not found.");
  }
  res.status(200).json({ success: true });
});

/** GET /user/assistant/memory: what the assistant remembers for me. */
export const getMemory = wrap(async (req, res) => {
  const userId = userOf(req);
  const [enabled, notes] = await Promise.all([memoryAllowed(userId), listCustomerMemory(userId)]);
  res.status(200).json({
    success: true,
    personalizationEnabled: enabled,
    notes: notes.map((n) => ({ id: n.id, topic: n.topic, note: n.note, createdAt: n.createdAt })),
  });
});

/** DELETE /user/assistant/memory/:id */
export const deleteMemoryNote = wrap(async (req, res) => {
  const userId = userOf(req);
  if (!isUuid(req.params.id) || !(await deleteCustomerMemory(userId, req.params.id))) {
    throw new NotFoundError("That note was not found.");
  }
  res.status(200).json({ success: true });
});

/** DELETE /user/assistant/memory: forget everything. */
export const deleteAllMemory = wrap(async (req, res) => {
  const removed = await clearCustomerMemory(userOf(req));
  res.status(200).json({ success: true, removed });
});
