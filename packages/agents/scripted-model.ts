import { ModelClient, ModelRequest, ModelResponse } from "./types";

/**
 * A model that answers from a script, for tests: each step returns the next
 * scripted response (or a function of the request so far). Throws if the
 * runtime asks for more steps than scripted.
 */
export type ScriptStep = Partial<ModelResponse> | ((request: ModelRequest) => Partial<ModelResponse> | Promise<Partial<ModelResponse>>) | Error;

export const scriptedModel = (
  steps: ScriptStep[],
  prices: { inputUsdPerMillion?: number; outputUsdPerMillion?: number } = {},
): ModelClient & { requests: ModelRequest[] } => {
  const requests: ModelRequest[] = [];
  let index = 0;
  return {
    model: "scripted",
    inputUsdPerMillion: prices.inputUsdPerMillion ?? 0,
    outputUsdPerMillion: prices.outputUsdPerMillion ?? 0,
    requests,
    async complete(request) {
      // Keep a copy: the runtime keeps adding to the same conversation array.
      requests.push({ ...request, messages: [...request.messages] });
      const step = steps[index];
      index += 1;
      if (step === undefined) throw new Error("scripted model: no more steps");
      if (step instanceof Error) throw step;
      const response = typeof step === "function" ? await step(request) : step;
      return { content: "", toolCalls: [], inputTokens: 0, outputTokens: 0, ...response };
    },
  };
};

/** A tool call as the model would request it. */
export const toolCall = (name: string, args: unknown, id = `call_${name}`) => ({
  id,
  name,
  arguments: typeof args === "string" ? args : JSON.stringify(args),
});
