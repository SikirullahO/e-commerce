import { createOpenAiModel, loadAgentLimits, loadOpenAiSettings, ModelClient, ToolRegistry } from "@packages/agents";
import { createApprovalService } from "@packages/agents/approvals";
import { adminAgent } from "@packages/agents/agents/admin";
import { customerAgent } from "@packages/agents/agents/customer";
import { sellerAgent } from "@packages/agents/agents/seller";
import {
  checkListingTool,
  findProductsForReviewTool,
  findSellersTool,
  getAiActivityTool,
  getChatReportsTool,
  getMarketplaceOverviewTool,
  getOpenDisputesTool,
  getOperationalAlertsTool,
  getRefundQueueTool,
  getSellerPerformanceTool,
} from "@packages/agents/tools/admin";
import { addToCartTool } from "@packages/agents/tools/cart";
import { askShopTool, getCustomerQuestionsTool } from "@packages/agents/tools/handoff";
import { workflowDefinitions } from "@packages/agents/workflows/definitions";
import { suspendSellerTool, takeDownProductTool } from "@packages/agents/tools/moderation";
import { getProductDetailsTool, searchProductsTool } from "@packages/agents/tools/catalog";
import {
  getMyCartTool,
  getMyOrdersTool,
  getOrderDetailsTool,
  getRecommendationsTool,
} from "@packages/agents/tools/customer";
import { updateProductStockTool } from "@packages/agents/tools/inventory";
import { changeProductPriceTool, publishProductTool, updateProductDescriptionTool } from "@packages/agents/tools/listing";
import {
  forgetBusinessPreferenceTool,
  forgetPreferenceTool,
  rememberBusinessPreferenceTool,
  rememberPreferenceTool,
} from "@packages/agents/tools/memory";
import {
  getCustomerFeedbackTool,
  getMyProductTool,
  getMyProductsTool,
  getRecentOrdersTool,
  getSalesSummaryTool,
  getStockSuggestionsTool,
} from "@packages/agents/tools/seller";
import { DEFAULT_CURRENCY, fromMinorUnits, toMinorUnits } from "@packages/utils/money";

/** Agent settings, read once at startup (invalid values stop the service). */
const openAi = loadOpenAiSettings();

const wholeNumber = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
};

export const agentConfig = {
  limits: loadAgentLimits(),
  model: openAi.model,
  /** Agents only run once an OpenAI key is configured. */
  enabled: openAi.apiKey !== null,
  sessionRetentionDays: wholeNumber("AGENT_SESSION_RETENTION_DAYS", 90, 1, 3650),
  /** Remembered preferences not used for this long are deleted. */
  memoryRetentionDays: wholeNumber("AGENT_MEMORY_RETENTION_DAYS", 365, 1, 3650),
  /** Messages one person may send to an assistant per window (requests cost money). */
  chatMessagesPerWindow: wholeNumber("AGENT_CHAT_MESSAGES_PER_WINDOW", 20, 1, 1000),
  chatWindowMinutes: wholeNumber("AGENT_CHAT_WINDOW_MINUTES", 10, 1, 1440),
};

/** The model client, or null while no key is configured. */
export const model: ModelClient | null = openAi.apiKey ? createOpenAiModel(openAi) : null;

/** Every tool agents may use; each agent is offered only the ones for its role. */
export const registry = new ToolRegistry()
  .register(searchProductsTool)
  .register(getProductDetailsTool)
  .register(getRecommendationsTool)
  .register(getMyOrdersTool)
  .register(getOrderDetailsTool)
  .register(getMyCartTool)
  .register(rememberPreferenceTool)
  .register(forgetPreferenceTool)
  .register(addToCartTool)
  .register(askShopTool)
  .register(getCustomerQuestionsTool)
  // Seller tools: their own shop only.
  .register(getSalesSummaryTool)
  .register(getMyProductsTool)
  .register(getMyProductTool)
  .register(getStockSuggestionsTool)
  .register(getCustomerFeedbackTool)
  .register(getRecentOrdersTool)
  .register(rememberBusinessPreferenceTool)
  .register(forgetBusinessPreferenceTool)
  .register(updateProductStockTool)
  .register(changeProductPriceTool)
  .register(updateProductDescriptionTool)
  .register(publishProductTool)
  // Admin tools: each needs the matching admin permission.
  .register(getMarketplaceOverviewTool)
  .register(getOperationalAlertsTool)
  .register(findSellersTool)
  .register(getSellerPerformanceTool)
  .register(findProductsForReviewTool)
  .register(checkListingTool)
  .register(getOpenDisputesTool)
  .register(getRefundQueueTool)
  .register(getChatReportsTool)
  .register(getAiActivityTool)
  .register(suspendSellerTool)
  .register(takeDownProductTool);

/** Approval requests for the write tools above. */
export const approvals = createApprovalService(registry);

/** The delivery fee per shop, read exactly as the order service reads it (unset means none). */
const shippingPerShopMinor = (() => {
  const raw = process.env.SHIPPING_FLAT_FEE_PER_SHOP;
  if (raw === undefined || raw === "") return 0;
  try {
    return toMinorUnits(raw, DEFAULT_CURRENCY);
  } catch {
    throw new Error(`SHIPPING_FLAT_FEE_PER_SHOP must be an amount in ${DEFAULT_CURRENCY}, e.g. 1500 or 1500.50`);
  }
})();

/** The customer agent, with the same delivery and return rules the order service uses. */
export const customer = customerAgent({
  shippingPerShopNaira: fromMinorUnits(shippingPerShopMinor, DEFAULT_CURRENCY),
  returnWindowDays: wholeNumber("RETURN_WINDOW_DAYS", 7, 0, 60),
});

const commissionPercent = wholeNumber("PLATFORM_COMMISSION_BPS", 0, 0, 10_000) / 100;

/** The seller agent, quoting the commission the order service charges. */
export const seller = sellerAgent({ commissionPercent });

/** The administrator agent: no memory of its own (specification §20). */
export const admin = adminAgent();

/** The workflows (fixed steps; agent steps limited to named tools), with the same settings. */
export const workflows = workflowDefinitions({ commissionPercent });
