import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError, ServiceUnavailableError, ValidationError } from "@packages/error-handler";
import { AgentActor, runAgent } from "@packages/agents";
import { databaseAgentStore } from "@packages/agents/db-store";
import { createAgentSession } from "@packages/db/repositories/agents";
import { agentConfig, approvals, model, registry } from "../config";

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** GET /agent/status: whether agents can run (never the key). */
export const getStatus = wrap(async (_req, res) => {
  res.status(200).json({ success: true, enabled: agentConfig.enabled, model: agentConfig.model });
});

/**
 * POST /agent/admin/smoke-test { message }: runs the infrastructure end to
 * end (OpenAI, the read-only catalogue tools, limits and records) for a
 * signed-in admin. Off in production; role-specific agents come later.
 */
export const postSmokeTest = wrap(async (req, res) => {
  if (process.env.NODE_ENV === "production") throw new NotFoundError("Not found.");
  if (!req.admin) throw new AuthError();
  if (!model) throw new ServiceUnavailableError("Set OPENAI_API_KEY to use the agents.");
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 500) throw new ValidationError("Send a message of up to 500 characters.");

  // The actor comes from the session only.
  const actor: AgentActor = { role: "admin", adminId: req.admin.id, permissions: req.admin.permissions };
  const sessionId = await createAgentSession({ type: "admin", id: req.admin.id });
  const result = await runAgent(
    {
      agent: {
        name: "admin",
        instructions: "You are testing Ebuy's agent infrastructure. Answer questions about the product catalogue using the tools.",
      },
      actor,
      sessionId,
      message,
    },
    { model, registry, store: databaseAgentStore, limits: agentConfig.limits, approvals },
  );
  res.status(200).json({ success: true, sessionId, ...result });
});
