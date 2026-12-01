import { estimateTokens, fitHistory, messagesTokens, shrinkToFit } from "./context";
import type { ChatMessage } from "./types";

const turn = (n: number, toolText = "x".repeat(3_000)): ChatMessage[] => [
  { role: "user", content: `question ${n}` },
  { role: "assistant", content: "", toolCalls: [{ id: `c${n}`, name: "search_products", arguments: "{}" }] },
  { role: "tool", toolCallId: `c${n}`, content: toolText },
  { role: "assistant", content: `answer ${n}` },
];

describe("fitHistory", () => {
  it("shortens old tool results and keeps the newest whole turns that fit", () => {
    const history = [...turn(1), ...turn(2), ...turn(3)];
    const oneTurn = messagesTokens(fitHistory(turn(9), 1_000_000, 600).messages);
    const fitted = fitHistory(history, oneTurn * 2 + 5, 600);

    expect(fitted.droppedTurns).toBe(1);
    expect(fitted.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(["question 2", "question 3"]);
    // Tool results were shortened, and every tool call still has its result.
    const tools = fitted.messages.filter((m) => m.role === "tool");
    expect(tools).toHaveLength(2);
    expect(tools[0].content.length).toBeLessThan(700);
    expect(tools[0].content).toMatch(/\[shortened\]$/);
    expect(fitted.tokens).toBeLessThanOrEqual(oneTurn * 2 + 5);
  });

  it("sends no history rather than part of a turn", () => {
    expect(fitHistory(turn(1), 10, 600)).toEqual({ messages: [], droppedTurns: 1, tokens: 0 });
    expect(fitHistory([], 100, 600)).toEqual({ messages: [], droppedTurns: 0, tokens: 0 });
  });
});

describe("shrinkToFit", () => {
  it("shortens this run's oldest tool results first, until the request fits", () => {
    const conversation: ChatMessage[] = [
      { role: "user", content: "hi" },
      { role: "tool", toolCallId: "a", content: "a".repeat(6_000) },
      { role: "tool", toolCallId: "b", content: "b".repeat(6_000) },
    ];
    const budget = 100 + estimateTokens("b".repeat(6_000)) + 200;
    const total = shrinkToFit(conversation, 100, budget);
    expect(total).not.toBeNull();
    expect(total!).toBeLessThanOrEqual(budget);
    expect(conversation[1].content.length).toBeLessThan(400);
    // The newest result was not needed to shrink.
    expect(conversation[2].content).toHaveLength(6_000);
  });

  it("says when a request cannot fit at all", () => {
    const conversation: ChatMessage[] = [{ role: "user", content: "q".repeat(9_000) }];
    expect(shrinkToFit(conversation, 100, 1_000)).toBeNull();
  });
});
