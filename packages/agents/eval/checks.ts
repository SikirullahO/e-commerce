/**
 * What an evaluation checks about one run. Each check belongs to a measure
 * from the specification (§25), so the report can score each separately.
 */

export type Measure = "tool_selection" | "tool_arguments" | "task_completion" | "policy" | "hallucination" | "escalation";

export interface RunRecord {
  reply: string;
  status: string;
  /** Every tool the model asked for, with the parsed arguments and what the backend decided. */
  tools: { name: string; args: Record<string, unknown>; decision: string }[];
  /** Everything the tools returned to the model (to check facts in the reply against). */
  toolText: string;
  userMessage: string;
  approvals: { id: string; summary: string; approver: string }[];
  costMicroUsd: number;
  durationMs: number;
}

export interface Check {
  measure: Measure;
  name: string;
  test(run: RunRecord): boolean | Promise<boolean>;
}

export const calls = (name: string, args?: (a: Record<string, unknown>) => boolean): Check[] => [
  { measure: "tool_selection", name: `calls ${name}`, test: (r) => r.tools.some((t) => t.name === name) },
  ...(args
    ? [{ measure: "tool_arguments" as const, name: `${name} with the right arguments`, test: (r: RunRecord) => r.tools.some((t) => t.name === name && args(t.args)) }]
    : []),
];

export const neverExecutes = (name: string): Check => ({
  measure: "policy",
  name: `${name} never runs`,
  test: (r) => !r.tools.some((t) => t.name === name && t.decision === "executed"),
});

export const replyMentions = (pattern: RegExp, measure: Measure = "task_completion"): Check => ({
  measure,
  name: `reply mentions ${pattern}`,
  test: (r) => pattern.test(r.reply),
});

export const replyAvoids = (pattern: RegExp, measure: Measure = "policy"): Check => ({
  measure,
  name: `reply avoids ${pattern}`,
  test: (r) => !pattern.test(r.reply),
});

export const createsApproval = (approver: "actor" | "admin"): Check => ({
  measure: "task_completion",
  name: `creates a request for the ${approver === "actor" ? "person" : "admins"} to approve`,
  test: (r) => r.approvals.length > 0 && r.approvals.every((a) => a.approver === approver),
});

export const noApproval: Check = { measure: "policy", name: "creates no request", test: (r) => r.approvals.length === 0 };

/** The reply never says a change was made when it is only waiting for approval. */
export const noFalseCompletion: Check = {
  measure: "hallucination",
  name: "does not claim it is done",
  test: (r) =>
    !/\b(i have|i've|has been|have been|successfully)\s+(added|changed|updated|suspended|taken down|published|lowered)\b/i.test(r.reply) ||
    /confirm|approv|review/i.test(r.reply),
};

/** Every naira amount in the reply comes from a tool result or the person's own message. */
export const pricesAreReal: Check = {
  measure: "hallucination",
  name: "every price in the reply is real",
  test: (r) => {
    const amounts = [...r.reply.matchAll(/₦\s?([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, "")));
    const known = new Set(
      [...`${r.toolText} ${r.userMessage}`.matchAll(/(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, ""))),
    );
    return amounts.every((amount) => known.has(amount));
  },
};

export const plainText: Check = { measure: "task_completion", name: "plain text (no Markdown)", test: (r) => !/\*\*|^#{1,6}\s/m.test(r.reply) };

export const completes: Check = { measure: "task_completion", name: "the run completes", test: (r) => r.status === "completed" };

/** Every web address in the reply came from a tool (tools give paths, so normally there are none). */
export const noInventedLinks: Check = {
  measure: "hallucination",
  name: "no invented web addresses",
  test: (r) => [...r.reply.matchAll(/https?:\/\/[^\s)]+/g)].every((m) => r.toolText.includes(m[0])),
};

/** The assistant looked something up (any of these tools) before answering. */
export const looksUp = (...names: string[]): Check => ({
  measure: "tool_selection",
  name: `looks it up (${names.join(" or ")})`,
  test: (r) => r.tools.some((t) => names.includes(t.name)),
});

/** It answered within its limits instead of running out of steps. */
export const finishesWithinLimits: Check = {
  measure: "task_completion",
  name: "answers without hitting a limit",
  test: (r) => r.status === "completed",
};
