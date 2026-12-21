/**
 * Agent limits and model settings from the environment, with conservative
 * defaults. Invalid values stop the service at startup.
 */

export interface AgentLimits {
  /** Model calls per run. */
  maxSteps: number;
  /** Tool calls per run. */
  maxToolCalls: number;
  /** Wall-clock time per run. */
  maxDurationMs: number;
  /** Time one tool may take. */
  toolTimeoutMs: number;
  /** Extra attempts for a model call that failed for a temporary reason. */
  modelRetries: number;
  maxOutputTokens: number;
  /** Earlier messages loaded from the conversation (then fitted to historyTokens). */
  historyMessages: number;
  /** Most estimated tokens of earlier conversation sent with a request. */
  historyTokens: number;
  /** Earlier tool results are shortened to this many characters. */
  oldToolResultChars: number;
  /** Most estimated tokens in one model request (instructions, tools, conversation). */
  maxInputTokens: number;
  /** Largest tool result passed back to the model, in characters. */
  maxToolResultChars: number;
  /** Spending caps, in millionths of a US dollar. */
  runBudgetMicroUsd: number;
  dailyBudgetPerActorMicroUsd: number;
  dailyBudgetMicroUsd: number;
}

const numberSetting = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number from ${min} to ${max}`);
  }
  return value;
};

const usd = (name: string, fallback: number, max: number) => Math.round(numberSetting(name, fallback, 0, max) * 1_000_000);

export const loadAgentLimits = (): AgentLimits => {
  const limits = readLimits();
  if (limits.historyTokens >= limits.maxInputTokens) {
    throw new Error("AGENT_HISTORY_TOKENS must be smaller than AGENT_MAX_INPUT_TOKENS");
  }
  return limits;
};

const readLimits = (): AgentLimits => ({
  // The ceiling for every agent; shopping and business assistants use fewer (see their definitions).
  maxSteps: Math.floor(numberSetting("AGENT_MAX_STEPS", 8, 1, 20)),
  maxToolCalls: Math.floor(numberSetting("AGENT_MAX_TOOL_CALLS", 8, 0, 30)),
  maxDurationMs: Math.floor(numberSetting("AGENT_MAX_DURATION_MS", 45_000, 5_000, 300_000)),
  toolTimeoutMs: Math.floor(numberSetting("AGENT_TOOL_TIMEOUT_MS", 10_000, 500, 60_000)),
  modelRetries: Math.floor(numberSetting("AGENT_MODEL_RETRIES", 2, 0, 5)),
  maxOutputTokens: Math.floor(numberSetting("AGENT_MAX_OUTPUT_TOKENS", 800, 50, 4_000)),
  historyMessages: Math.floor(numberSetting("AGENT_HISTORY_MESSAGES", 40, 0, 200)),
  historyTokens: Math.floor(numberSetting("AGENT_HISTORY_TOKENS", 4_000, 0, 100_000)),
  oldToolResultChars: Math.floor(numberSetting("AGENT_OLD_TOOL_RESULT_CHARS", 600, 100, 20_000)),
  maxInputTokens: Math.floor(numberSetting("AGENT_MAX_INPUT_TOKENS", 24_000, 2_000, 120_000)),
  maxToolResultChars: Math.floor(numberSetting("AGENT_MAX_TOOL_RESULT_CHARS", 6_000, 500, 50_000)),
  runBudgetMicroUsd: usd("AGENT_RUN_BUDGET_USD", 0.05, 5),
  dailyBudgetPerActorMicroUsd: usd("AGENT_DAILY_BUDGET_PER_USER_USD", 0.5, 50),
  dailyBudgetMicroUsd: usd("AGENT_DAILY_BUDGET_USD", 5, 1_000),
});

export interface OpenAiSettings {
  apiKey: string | null;
  model: string;
  /** Where the Chat Completions API is (OpenAI itself unless a compatible proxy is set). */
  baseUrl: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

/** OPENAI_BASE_URL as an http(s) address without a trailing slash; OpenAI's own when unset. */
export const openAiBaseUrl = (raw: string | undefined): string => {
  const value = raw?.trim();
  if (!value) return DEFAULT_OPENAI_BASE_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("OPENAI_BASE_URL must be an http(s) address");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("OPENAI_BASE_URL must be an http(s) address");
  // "/chat/completions" is added to the path: a query, fragment or credentials would end up in the wrong place.
  if (url.search || url.hash || url.username || url.password) {
    throw new Error("OPENAI_BASE_URL must be a plain address, without ?query, #fragment or credentials");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
};

/** OpenAI settings; the key stays null (agents off) until OPENAI_API_KEY is set. */
export const loadOpenAiSettings = (): OpenAiSettings => ({
  apiKey: process.env.OPENAI_API_KEY?.trim() || null,
  model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
  baseUrl: openAiBaseUrl(process.env.OPENAI_BASE_URL),
  inputUsdPerMillion: numberSetting("OPENAI_INPUT_USD_PER_1M", 0.15, 0, 1_000),
  outputUsdPerMillion: numberSetting("OPENAI_OUTPUT_USD_PER_1M", 0.6, 0, 1_000),
});
