import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import { AgentActor, AgentDefinition, runAgent, SessionNotFoundError } from "@packages/agents";
import { adminContext } from "@packages/agents/agents/admin";
import { customerContext } from "@packages/agents/agents/customer";
import { sellerContext } from "@packages/agents/agents/seller";
import { databaseAgentStore } from "@packages/agents/db-store";
import {
  AgentActorRef,
  createAgentSession,
  deleteAgentSession,
  latestAgentSession,
  ownsAgentSession,
  visibleAgentMessages,
} from "@packages/db/repositories/agents";
import { listMyApprovalRequests } from "@packages/db/repositories/approvals";
import { clearCustomerMemory, deleteCustomerMemory, listCustomerMemory, memoryAllowed } from "@packages/db/repositories/customer-memory";
import { clearSellerMemory, deleteSellerMemory, listSellerMemory } from "@packages/db/repositories/seller-memory";
import { isUuid } from "@packages/utils/ids";
import { admin, agentConfig, approvals, customer, model, registry, seller } from "../config";
import { log } from "../log";
import { AnswerInProgressError, createChatLimits, LimitsUnavailableError, MessageLimitError } from "../rate-limit";

/**
 * The customer's shopping assistant and the seller's business assistant.
 * The person is always the signed-in account from the session (each role
 * with its own cookie); conversations, approvals and memory are only ever
 * looked up together with that account.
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

const chatLimits = createChatLimits({
  max: agentConfig.chatMessagesPerWindow,
  windowMs: agentConfig.chatWindowMinutes * 60_000,
  onHoldError: (error) => log.warn("agent_limits_hold_error", { error: error instanceof Error ? error.message : "unknown" }),
});

/** What differs between the customer and seller assistants. */
interface Persona {
  /** The account from the session. */
  ref(req: Request): AgentActorRef;
  /** The actor the tools act for, from the session only. */
  actor(req: Request): AgentActor;
  agent: AgentDefinition;
  context(req: Request): Promise<string>;
  /** None for admins: their assistant keeps no memory (specification §20). */
  memory: null | {
    enabled(req: Request): Promise<boolean>;
    list(id: string): Promise<{ id: string; topic: string; note: string; createdAt: Date }[]>;
    remove(id: string, noteId: string): Promise<boolean>;
    clear(id: string): Promise<number>;
  };
  unavailable: string;
}

const CUSTOMER: Persona = {
  ref: (req) => {
    if (!req.user) throw new AuthError();
    return { type: "user", id: req.user.id };
  },
  actor: (req) => ({ role: "customer", userId: req.user!.id }),
  agent: customer,
  context: (req) => customerContext(req.user!.id),
  memory: {
    enabled: (req) => memoryAllowed(req.user!.id),
    list: listCustomerMemory,
    remove: (id, noteId) => deleteCustomerMemory(id, noteId),
    clear: clearCustomerMemory,
  },
  unavailable: "The shopping assistant is not available right now.",
};

/** A closed shop, or a suspended seller, can still look at their data but change nothing. */
const sellerReadOnly = (req: Request) => Boolean(req.seller!.suspendedAt || req.seller!.shop?.closedAt);

const SELLER: Persona = {
  ref: (req) => {
    if (!req.seller) throw new AuthError();
    return { type: "seller", id: req.seller.id };
  },
  actor: (req) => ({ role: "seller", sellerId: req.seller!.id, shopId: req.seller!.shop?.id ?? null, readOnly: sellerReadOnly(req) }),
  agent: seller,
  context: (req) => sellerContext(req.seller!.id, req.seller!.shop?.id ?? null, sellerReadOnly(req)),
  memory: {
    enabled: async (req) => !req.seller!.suspendedAt,
    list: listSellerMemory,
    remove: (id, noteId) => deleteSellerMemory(id, noteId),
    clear: clearSellerMemory,
  },
  unavailable: "The business assistant is not available right now.",
};

const ADMIN: Persona = {
  ref: (req) => {
    if (!req.admin) throw new AuthError();
    return { type: "admin", id: req.admin.id };
  },
  // Permissions as they are now (loaded fresh on every request by the auth middleware).
  actor: (req) => ({ role: "admin", adminId: req.admin!.id, permissions: req.admin!.permissions }),
  agent: admin,
  context: async (req) => adminContext(req.admin!.permissions),
  memory: null,
  unavailable: "The operations assistant is not available right now.",
};

const pendingApprovals = async (me: AgentActorRef) =>
  (await listMyApprovalRequests(me, { status: "pending", limit: 10, offset: 0 }))
    .filter((request) => request.expiresAt.getTime() > Date.now())
    .map((request) => ({ id: request.id, summary: request.summary, changes: request.changes, approver: request.approver, expiresAt: request.expiresAt }));

/** Runs the agent for one message and returns the response body (the limits are already taken). */
const answer = async (
  persona: Persona,
  req: Request,
  me: AgentActorRef,
  message: string,
  requested: string | null | undefined,
) => {
  if (!model) throw new ServiceUnavailableError(persona.unavailable);
  try {
    // A conversation that is gone (deleted elsewhere, or by retention) is
    // replaced by a new one; someone else's is never used.
    const sessionId = requested && (await ownsAgentSession(requested, me)) ? requested : await createAgentSession(me);
    const result = await runAgent(
      { agent: persona.agent, actor: persona.actor(req), sessionId, message, context: await persona.context(req) },
      { model, registry, store: databaseAgentStore, limits: agentConfig.limits, approvals },
    );
    // One structured line per run: ids, outcome and usage, never what was written.
    log[result.status === "completed" ? "info" : "warn"]("agent_run", {
      taskId: result.taskId,
      agent: persona.agent.name,
      actorType: me.type,
      status: result.status,
      steps: result.usage.steps,
      tools: result.toolCalls.map((call) => `${call.name}:${call.decision}`),
      approvals: result.approvals.length,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      costMicroUsd: result.usage.costMicroUsd,
      durationMs: result.usage.durationMs,
    });
    return { success: true, sessionId, reply: result.reply, status: result.status, approvals: result.approvals };
  } catch (error) {
    // Deleted in the moment between the check and the run.
    if (error instanceof SessionNotFoundError) throw new ConflictError("That conversation was just deleted. Please send again.");
    log.error("agent_run_error", { agent: persona.agent.name, actorType: me.type, error: error instanceof Error ? error.name : "unknown" });
    throw error;
  }
};

const handlers = (persona: Persona) => ({
  /** POST /{role}/assistant/messages { message, sessionId? }: one question, one answer. */
  postMessage: wrap(async (req, res) => {
    const me = persona.ref(req);
    if (!model) throw new ServiceUnavailableError(persona.unavailable);
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE) throw new ValidationError(`Write a message of up to ${MAX_MESSAGE} characters.`);
    const requested = req.body?.sessionId;
    if (requested !== undefined && requested !== null && !isUuid(requested)) throw new NotFoundError("Conversation not found.");

    let body;
    try {
      body = await chatLimits.run(`${me.type}:${me.id}`, () => answer(persona, req, me, message, requested));
    } catch (error) {
      if (error instanceof AnswerInProgressError) throw new ConflictError("Please wait for the answer to your last message.");
      if (error instanceof MessageLimitError) {
        res.setHeader("Retry-After", String(error.retryAfterSeconds));
        throw new RateLimitError("You are sending messages too quickly. Please wait a little.");
      }
      if (error instanceof LimitsUnavailableError) {
        // Without the limits every message would be unlimited, and each one costs money.
        log.error("agent_limits_unavailable", { agent: persona.agent.name, error: error.message });
        throw new ServiceUnavailableError(persona.unavailable);
      }
      throw error;
    }
    // Sent after the hold is released, so the next message is never refused as "still answering".
    res.status(200).json(body);
  }),

  /** GET /{role}/assistant: whether it is on, the latest conversation and pending confirmations. */
  getAssistant: wrap(async (req, res) => {
    const me = persona.ref(req);
    const sessionId = await latestAgentSession(me);
    const [messages, pending] = await Promise.all([
      sessionId ? visibleAgentMessages(sessionId, me, SHOWN_MESSAGES) : Promise.resolve([]),
      pendingApprovals(me),
    ]);
    res.status(200).json({
      success: true,
      enabled: agentConfig.enabled,
      sessionId,
      messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })),
      approvals: pending,
    });
  }),

  /** DELETE /{role}/assistant/sessions/:id: deletes a conversation. */
  deleteSession: wrap(async (req, res) => {
    const me = persona.ref(req);
    if (!isUuid(req.params.id) || !(await deleteAgentSession(req.params.id, me))) throw new NotFoundError("Conversation not found.");
    res.status(200).json({ success: true });
  }),

  /** GET /{role}/assistant/memory: what the assistant remembers for me. */
  getMemory: wrap(async (req, res) => {
    const me = persona.ref(req);
    if (!persona.memory) throw new NotFoundError("This assistant keeps no memory.");
    const [enabled, notes] = await Promise.all([persona.memory.enabled(req), persona.memory.list(me.id)]);
    res.status(200).json({
      success: true,
      personalizationEnabled: enabled,
      notes: notes.map((n) => ({ id: n.id, topic: n.topic, note: n.note, createdAt: n.createdAt })),
    });
  }),

  /** DELETE /{role}/assistant/memory/:id */
  deleteMemoryNote: wrap(async (req, res) => {
    const me = persona.ref(req);
    if (!persona.memory || !isUuid(req.params.id) || !(await persona.memory.remove(me.id, req.params.id))) {
      throw new NotFoundError("That note was not found.");
    }
    res.status(200).json({ success: true });
  }),

  /** DELETE /{role}/assistant/memory: forget everything. */
  deleteAllMemory: wrap(async (req, res) => {
    const me = persona.ref(req);
    if (!persona.memory) throw new NotFoundError("This assistant keeps no memory.");
    res.status(200).json({ success: true, removed: await persona.memory.clear(me.id) });
  }),
});

export const customerAssistant = handlers(CUSTOMER);
export const sellerAssistant = handlers(SELLER);
export const adminAssistant = handlers(ADMIN);
