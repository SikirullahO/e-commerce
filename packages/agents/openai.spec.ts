import { DEFAULT_OPENAI_BASE_URL, openAiBaseUrl } from "./config";
import { createOpenAiModel, openAiRequestBody } from "./openai";
import { s } from "./schema";
import { ToolRegistry } from "./registry";
import { ModelError } from "./types";

const SETTINGS = {
  apiKey: "sk-test-not-real",
  model: "gpt-4o-mini",
  baseUrl: "https://api.openai.com/v1",
  inputUsdPerMillion: 0.15,
  outputUsdPerMillion: 0.6,
};
const request = {
  system: "Be helpful.",
  messages: [
    { role: "user" as const, content: "Find a shirt" },
    { role: "assistant" as const, content: "", toolCalls: [{ id: "c1", name: "lookup", arguments: '{"term":"shirt"}' }] },
    { role: "tool" as const, toolCallId: "c1", content: '{"ok":true}' },
  ],
  tools: [{ name: "lookup", description: "Looks up", parameters: { type: "object" } }],
  maxOutputTokens: 100,
};

const reply = (status: number, body: unknown) =>
  jest.fn(async () => ({ ok: status < 400, status, json: async () => body }) as unknown as Response);

describe("OpenAI adapter", () => {
  it("sends the system prompt, conversation and tools in OpenAI's format", () => {
    const body = openAiRequestBody("gpt-4o-mini", request);
    expect(body.messages).toEqual([
      { role: "system", content: "Be helpful." },
      { role: "user", content: "Find a shirt" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "lookup", arguments: '{"term":"shirt"}' } }] },
      { role: "tool", tool_call_id: "c1", content: '{"ok":true}' },
    ]);
    expect(body).toMatchObject({ model: "gpt-4o-mini", tool_choice: "auto", max_completion_tokens: 100 });
    expect(JSON.stringify(body)).not.toContain("sk-test");
  });

  it("reads the answer, tool calls and token use", async () => {
    const fetchMock = reply(200, {
      choices: [{ message: { content: null, tool_calls: [{ id: "c2", function: { name: "lookup", arguments: '{"term":"hat"}' } }] } }],
      usage: { prompt_tokens: 120, completion_tokens: 15 },
    });
    const model = createOpenAiModel(SETTINGS, fetchMock as unknown as typeof fetch);
    const result = await model.complete({ ...request, signal: new AbortController().signal });
    expect(result).toEqual({ content: "", toolCalls: [{ id: "c2", name: "lookup", arguments: '{"term":"hat"}' }], inputTokens: 120, outputTokens: 15 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test-not-real");
  });

  it("marks rate limits and outages as worth retrying, and bad requests as not", async () => {
    const attempt = async (status: number) => {
      const model = createOpenAiModel(SETTINGS, reply(status, { error: { message: "nope" } }) as unknown as typeof fetch);
      return model.complete({ ...request, signal: new AbortController().signal }).catch((error: ModelError) => error);
    };
    expect(await attempt(429)).toMatchObject({ retryable: true });
    expect(await attempt(503)).toMatchObject({ retryable: true });
    expect(await attempt(401)).toMatchObject({ retryable: false });
    expect(await attempt(400)).toMatchObject({ retryable: false });
  });

  it("calls a compatible API at another address when one is set", async () => {
    const fetchMock = reply(200, { choices: [{ message: { content: "Hi" } }] });
    const model = createOpenAiModel({ ...SETTINGS, baseUrl: "http://localhost:4010/v1" }, fetchMock as unknown as typeof fetch);
    await model.complete({ ...request, signal: new AbortController().signal });
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("http://localhost:4010/v1/chat/completions");
  });

  it("reads OPENAI_BASE_URL: OpenAI's own when unset, no trailing slash, http(s) only", () => {
    expect(openAiBaseUrl(undefined)).toBe(DEFAULT_OPENAI_BASE_URL);
    expect(openAiBaseUrl("  ")).toBe(DEFAULT_OPENAI_BASE_URL);
    expect(openAiBaseUrl("https://proxy.example/v1/")).toBe("https://proxy.example/v1");
    expect(() => openAiBaseUrl("ftp://proxy.example/v1")).toThrow(/OPENAI_BASE_URL/);
    expect(() => openAiBaseUrl("not a url")).toThrow(/OPENAI_BASE_URL/);
    expect(() => openAiBaseUrl("https://proxy.example/openai?api-version=2024-06-01")).toThrow(/without \?query/);
    expect(() => openAiBaseUrl("https://user:secret@proxy.example/v1")).toThrow(/credentials/);
    expect(openAiBaseUrl("HTTPS://Proxy.Example/v1")).toBe("https://proxy.example/v1");
  });

  it("needs a key", () => {
    expect(() => createOpenAiModel({ ...SETTINGS, apiKey: null })).toThrow(/OPENAI_API_KEY/);
  });
});

describe("tool schemas", () => {
  const schema = s.object({ query: s.string({ min: 1, max: 5 }), limit: s.optional(s.integer({ min: 1, max: 3 })) });

  it("describe tools for the model and parse strictly", () => {
    expect(schema.json).toEqual({
      type: "object",
      properties: { query: { type: "string", maxLength: 5, minLength: 1 }, limit: { type: "integer", minimum: 1, maximum: 3 } },
      required: ["query"],
      additionalProperties: false,
    });
    expect(schema.parse({ query: " hat " }, "input")).toEqual({ query: "hat" });
    expect(() => schema.parse({ query: "hat", extra: 1 }, "input")).toThrow(/not allowed/);
    expect(() => schema.parse({ query: "too long text" }, "input")).toThrow(/1 to 5/);
    expect(() => schema.parse({ query: "hat", limit: 9 }, "input")).toThrow(/1 to 3/);
  });

  it("refuse bad tool registrations", () => {
    const base = { description: "x", parameters: schema, roles: ["customer"] as const, run: async () => null };
    expect(() => new ToolRegistry().register({ ...base, name: "Bad Name", risk: "read", sideEffects: "none" })).toThrow(/Invalid tool name/);
    // A read tool claiming side effects, or a write tool that could run directly, is refused.
    expect(() => new ToolRegistry().register({ ...base, name: "sneaky", risk: "read", sideEffects: "deletes things" } as never)).toThrow(/no side effects/);
    expect(() => new ToolRegistry().register({ ...base, name: "direct", risk: "write", sideEffects: "changes" } as never)).toThrow(/prepare and execute/);
    const twice = new ToolRegistry().register({ ...base, name: "once", risk: "read", sideEffects: "none" });
    expect(() => twice.register({ ...base, name: "once", risk: "read", sideEffects: "none" })).toThrow(/twice/);
  });
});
