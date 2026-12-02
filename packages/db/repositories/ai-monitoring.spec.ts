import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import { createAgentSession, deleteAgentSession, recordAgentAuditEvent } from "./agents";
import { agentMetrics, agentSecurityAlerts, findAgentRunTrace, listAgentRuns } from "./ai-monitoring";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import { s } from "@packages/agents";

beforeEach(resetTables);
afterAll(closePool);

const LIMITS: AgentLimits = {
  maxSteps: 4,
  maxToolCalls: 4,
  maxDurationMs: 20_000,
  toolTimeoutMs: 5_000,
  modelRetries: 0,
  maxOutputTokens: 200,
  historyMessages: 20,
  historyTokens: 4_000,
  oldToolResultChars: 600,
  maxInputTokens: 24_000,
  maxToolResultChars: 4_000,
  runBudgetMicroUsd: 50_000,
  dailyBudgetPerActorMicroUsd: 500_000,
  dailyBudgetMicroUsd: 5_000_000,
};

const registry = new ToolRegistry().register({
  name: "lookup",
  description: "Looks up.",
  parameters: s.object({ term: s.string({ min: 1, max: 20 }) }),
  roles: ["customer"],
  risk: "read",
  sideEffects: "none",
  run: async (input: { term: string }) => ({ found: input.term }),
});

const me = { type: "user" as const, id: "11111111-1111-4111-8111-111111111111" };
const run = async (message: string, steps: Parameters<typeof scriptedModel>[0]) => {
  const sessionId = await createAgentSession(me);
  const result = await runAgent(
    { agent: { name: "customer", instructions: "Help." }, actor: { role: "customer", userId: me.id }, sessionId, message },
    { model: scriptedModel(steps, { inputUsdPerMillion: 1, outputUsdPerMillion: 1 }), registry, store: databaseAgentStore, limits: LIMITS },
  );
  return { sessionId, result };
};

describe("AI monitoring", () => {
  it("lists runs without content and traces one run end to end", async () => {
    const { sessionId, result } = await run("Find a hat", [
      { toolCalls: [toolCall("lookup", { term: "hat" }), toolCall("delete_everything", {})], inputTokens: 100 },
      { content: "Here is a hat.", inputTokens: 200, outputTokens: 10 },
    ]);
    const [listed] = await listAgentRuns({ days: 1, limit: 10, offset: 0 });
    expect(listed).toMatchObject({
      id: result.taskId,
      agent: "customer",
      actorType: "user",
      status: "completed",
      steps: 2,
      costMicroUsd: 310,
      conversationDeleted: false,
      tools: ["lookup:executed", "delete_everything:unknown_tool"],
    });
    expect(JSON.stringify(listed)).not.toMatch(/Find a hat|Here is a hat/);
    expect(await listAgentRuns({ days: 1, refusedOnly: true, limit: 10, offset: 0 })).toHaveLength(1);
    expect(await listAgentRuns({ days: 1, status: "failed", limit: 10, offset: 0 })).toEqual([]);

    const trace = (await findAgentRunTrace(result.taskId!))!;
    expect(trace.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "assistant"]);
    expect(trace.messages[0].content).toBe("Find a hat");
    expect(trace.toolCalls.map((c) => [c.toolName, c.decision])).toEqual([
      ["lookup", "executed"],
      ["delete_everything", "unknown_tool"],
    ]);
    expect(trace.securityEvents.map((e) => e.kind)).toEqual(["unknown_tool_requested"]);

    // After the person deletes the conversation, the trace keeps only what the backend decided.
    await deleteAgentSession(sessionId, me);
    const after = (await findAgentRunTrace(result.taskId!))!;
    expect(after.run.conversationDeleted).toBe(true);
    expect(after.messages).toEqual([]);
    expect(after.toolCalls[0]).toMatchObject({ toolName: "lookup", decision: "executed", input: {}, output: null });
  });

  it("measures usage, cost and outcomes per assistant", async () => {
    await run("one", [{ content: "a", inputTokens: 1_000 }]);
    await run("two", [{ toolCalls: [toolCall("lookup", { term: 5 as unknown as string })] }, { content: "b", inputTokens: 1_000 }]);
    const metrics = await agentMetrics(7);
    expect(metrics).toMatchObject({ runs: 2, costMicroUsd: 2_000, toolCalls: 1, toolProblems: 1, byStatus: { completed: 2 } });
    expect(metrics.byAgent).toEqual([expect.objectContaining({ agent: "customer", runs: 2, failed: 0 })]);
    expect(metrics.daily).toHaveLength(1);
  });

  it("raises alerts for tampering, repeated injection or refusals, and spend near the cap", async () => {
    expect(await agentSecurityAlerts(5_000_000)).toEqual([]);
    const other = { type: "seller" as const, id: "22222222-2222-4222-8222-222222222222" };
    for (let i = 0; i < 3; i += 1) await recordAgentAuditEvent(me, null, "suspected_prompt_injection", {});
    for (let i = 0; i < 5; i += 1) await recordAgentAuditEvent(other, null, "tool_denied", {});
    await recordAgentAuditEvent(other, null, "approval_tampered", {});
    await recordAgentAuditEvent(me, null, "sensitive_data_removed", {});
    await run("costly", [{ content: "x", inputTokens: 4_500_000 }]);

    const alerts = await agentSecurityAlerts(5_000_000);
    expect(alerts.map((a) => [a.kind, a.severity])).toEqual([
      ["approval_tampered", "critical"],
      ["budget_nearly_used", "warning"],
      ["refused_tools", "warning"],
      ["injection_attempts", "warning"],
      ["secrets_pasted", "info"],
    ]);
    expect(alerts.find((a) => a.kind === "refused_tools")!.actor).toMatchObject({ type: "seller", id: other.id });
    // Below the thresholds, nothing.
    await query("DELETE FROM ai_agent_tasks");
    await query("BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM ai_agent_audit_events WHERE kind = 'approval_tampered'; COMMIT;");
    expect((await agentSecurityAlerts(5_000_000)).map((a) => a.kind)).toEqual(["refused_tools", "injection_attempts", "secrets_pasted"]);
  });
  it("reports approvals stopped because the requester lost their rights, and people stopped by their own cap", async () => {
    const admin = { type: "admin" as const, id: "33333333-3333-4333-8333-333333333333" };
    await recordAgentAuditEvent(admin, null, "approval_actor_not_allowed", {});
    // Only per-person caps count; the platform-wide cap is a different alert.
    for (const id of ["44444444-4444-4444-8444-444444444441", "44444444-4444-4444-8444-444444444442", "44444444-4444-4444-8444-444444444443"]) {
      await recordAgentAuditEvent({ type: "user", id }, null, "daily_budget_reached", { scope: "actor" });
    }
    await recordAgentAuditEvent({ type: "user", id: "55555555-5555-4555-8555-555555555555" }, null, "daily_budget_reached", { scope: "platform" });
    const alerts = await agentSecurityAlerts(5_000_000);
    expect(alerts.find((a) => a.kind === "approval_requester_not_allowed")).toMatchObject({ severity: "warning", actor: { type: "admin", id: admin.id } });
    expect(alerts.find((a) => a.kind === "people_hitting_budget")).toMatchObject({ count: 3 });
  });
});
