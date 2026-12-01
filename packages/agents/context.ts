import type { ChatMessage } from "./types";

/**
 * Keeping each model request inside its context budget.
 *
 * Tokens are estimated, deliberately on the high side (about three
 * characters per token: English, JSON and Nigerian names all tokenise worse
 * than plain English prose), so a request that fits here fits the model.
 *
 *   earlier conversation ─► old tool results shortened (the answers that
 *   followed carry what mattered) ─► whole turns kept newest-first while they
 *   fit the history budget (a turn is never split, so every tool call keeps
 *   its result)
 *
 *   during a run ─► before each model call, if the request would pass the
 *   input budget, this run's oldest tool results are shortened; if it still
 *   does not fit, the run stops instead of sending an oversized request.
 */

export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/** A message's estimated tokens, including its tool calls and per-message overhead. */
export const messageTokens = (message: ChatMessage) => {
  let total = 4 + estimateTokens(message.content);
  if (message.role === "assistant" && message.toolCalls) {
    for (const call of message.toolCalls) total += 8 + estimateTokens(call.name) + estimateTokens(call.arguments);
  }
  return total;
};

export const messagesTokens = (messages: readonly ChatMessage[]) => messages.reduce((sum, m) => sum + messageTokens(m), 0);

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… [shortened]` : text);

/** Splits a conversation into turns, each starting at a person's message. */
const toTurns = (messages: readonly ChatMessage[]) => {
  const turns: ChatMessage[][] = [];
  for (const message of messages) {
    if (message.role === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(message);
  }
  return turns;
};

/**
 * The newest whole turns of earlier conversation that fit `budgetTokens`,
 * with old tool results shortened to `oldToolResultChars`.
 */
export const fitHistory = (history: readonly ChatMessage[], budgetTokens: number, oldToolResultChars: number) => {
  const compacted = history.map((message): ChatMessage =>
    message.role === "tool" ? { ...message, content: shorten(message.content, oldToolResultChars) } : message,
  );
  const turns = toTurns(compacted);
  const kept: ChatMessage[][] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const cost = messagesTokens(turns[i]);
    if (used + cost > budgetTokens) break;
    kept.unshift(turns[i]);
    used += cost;
  }
  return { messages: kept.flat(), droppedTurns: turns.length - kept.length, tokens: used };
};

/**
 * Makes `conversation` (changed in place) fit `budgetTokens` together with
 * `fixedTokens` (instructions and tool descriptions), by shortening tool
 * results oldest first. Returns the estimate, or null if it cannot fit.
 */
export const shrinkToFit = (conversation: ChatMessage[], fixedTokens: number, budgetTokens: number, minToolChars = 300) => {
  let total = fixedTokens + messagesTokens(conversation);
  for (let i = 0; i < conversation.length && total > budgetTokens; i += 1) {
    const message = conversation[i];
    if (message.role !== "tool" || message.content.length <= minToolChars) continue;
    const shorter: ChatMessage = { ...message, content: shorten(message.content, minToolChars) };
    total += messageTokens(shorter) - messageTokens(message);
    conversation[i] = shorter;
  }
  return total <= budgetTokens ? total : null;
};
