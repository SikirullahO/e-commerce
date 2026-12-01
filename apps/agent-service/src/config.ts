import { createOpenAiModel, loadAgentLimits, loadOpenAiSettings, ModelClient, ToolRegistry } from "@packages/agents";
import { createApprovalService } from "@packages/agents/approvals";
import { getProductDetailsTool, searchProductsTool } from "@packages/agents/tools/catalog";
import { updateProductStockTool } from "@packages/agents/tools/inventory";

/** Agent settings, read once at startup (invalid values stop the service). */
const openAi = loadOpenAiSettings();

const retention = Number(process.env.AGENT_SESSION_RETENTION_DAYS || 90);
if (!Number.isInteger(retention) || retention < 1 || retention > 3650) {
  throw new Error("AGENT_SESSION_RETENTION_DAYS must be a whole number from 1 to 3650");
}

export const agentConfig = {
  limits: loadAgentLimits(),
  model: openAi.model,
  /** Agents only run once an OpenAI key is configured. */
  enabled: openAi.apiKey !== null,
  sessionRetentionDays: retention,
};

/** The model client, or null while no key is configured. */
export const model: ModelClient | null = openAi.apiKey ? createOpenAiModel(openAi) : null;

/** Every tool agents may use. Role-specific agents add theirs in later steps. */
export const registry = new ToolRegistry()
  .register(searchProductsTool)
  .register(getProductDetailsTool)
  .register(updateProductStockTool);

/** Approval requests for the write tools above. */
export const approvals = createApprovalService(registry);
