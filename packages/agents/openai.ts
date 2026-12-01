import type { OpenAiSettings } from "./config";
import { ChatMessage, ModelClient, ModelError, ModelRequest, ModelResponse } from "./types";

/**
 * OpenAI behind the model interface, using the Chat Completions API with
 * function tools over plain HTTPS. Only what the runtime passes in is sent:
 * the agent's instructions, the conversation and tool results, and the tool
 * schemas. The API key never leaves this module.
 */

const ENDPOINT = "https://api.openai.com/v1/chat/completions";

type OpenAiMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

const toOpenAi = (message: ChatMessage): OpenAiMessage => {
  switch (message.role) {
    case "user":
      return { role: "user", content: message.content };
    case "tool":
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    case "assistant":
      return message.toolCalls && message.toolCalls.length > 0
        ? {
            role: "assistant",
            content: message.content || null,
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            })),
          }
        : { role: "assistant", content: message.content };
  }
};

/** Builds the OpenAI request body (exported for tests). */
export const openAiRequestBody = (model: string, request: Omit<ModelRequest, "signal">) => ({
  model,
  messages: [{ role: "system", content: request.system }, ...request.messages.map(toOpenAi)],
  ...(request.tools.length > 0
    ? {
        tools: request.tools.map((tool) => ({
          type: "function",
          function: { name: tool.name, description: tool.description, parameters: tool.parameters },
        })),
        tool_choice: "auto",
      }
    : {}),
  max_completion_tokens: request.maxOutputTokens,
});

export const createOpenAiModel = (settings: OpenAiSettings, fetchImpl: typeof fetch = fetch): ModelClient => {
  if (!settings.apiKey) throw new Error("OPENAI_API_KEY is not set");
  const apiKey = settings.apiKey;
  return {
    model: settings.model,
    inputUsdPerMillion: settings.inputUsdPerMillion,
    outputUsdPerMillion: settings.outputUsdPerMillion,

    async complete(request): Promise<ModelResponse> {
      let response: Response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(openAiRequestBody(settings.model, request)),
          signal: request.signal,
        });
      } catch (error) {
        // Network failure or our own timeout: worth another try while time remains.
        throw new ModelError(`OpenAI unreachable: ${error instanceof Error ? error.message : String(error)}`, true);
      }

      let body: {
        choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string };
      };
      try {
        body = (await response.json()) as typeof body;
      } catch {
        throw new ModelError(
          `OpenAI returned an unreadable response (${response.status})`,
          response.status === 429 || response.status >= 500,
        );
      }
      if (!response.ok) {
        // Rate limits and provider errors are temporary; bad requests and keys are not.
        const retryable = response.status === 429 || response.status >= 500;
        throw new ModelError(`OpenAI error ${response.status}: ${body.error?.message ?? "unknown"}`.slice(0, 300), retryable);
      }

      const message = body.choices?.[0]?.message;
      if (!message) throw new ModelError("OpenAI returned no message", true);
      return {
        content: message.content ?? "",
        toolCalls: (message.tool_calls ?? []).map((call) => ({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments ?? "",
        })),
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
      };
    },
  };
};
