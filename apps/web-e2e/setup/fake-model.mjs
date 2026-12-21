/**
 * A stand-in for OpenAI's Chat Completions API, for the browser tests. It
 * answers from the conversation it is sent, like a well-behaved model:
 *
 *   "… sneaker …"                → search_products
 *   search results               → add_to_cart for the first product found
 *   add_to_cart awaiting approval → "Please confirm the card below."
 *   anything else                → a short greeting
 *
 * The agent service still does everything else for real: policy checks,
 * tools, approvals, limits and the database records.
 */
import http from "node:http";
import { FAKE_MODEL_PORT } from "./env.mjs";

let calls = 0;
const usage = { prompt_tokens: 50, completion_tokens: 10 };
const say = (content) => ({ choices: [{ message: { role: "assistant", content } }], usage });
const callTool = (name, args) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{ id: `call_${++calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } }],
      },
    },
  ],
  usage,
});

const answer = (messages) => {
  const last = messages.at(-1);
  if (last?.role === "user") {
    return /sneaker/i.test(last.content) ? callTool("search_products", { query: "sneaker" }) : say("Hello! I can help you find products.");
  }
  if (last?.role === "tool") {
    const asked = messages
      .filter((m) => m.role === "assistant" && m.tool_calls)
      .flatMap((m) => m.tool_calls)
      .find((c) => c.id === last.tool_call_id);
    const result = JSON.parse(last.content);
    if (asked?.function.name === "search_products") {
      const product = result.data?.products?.[0];
      return product ? callTool("add_to_cart", { productId: product.id, quantity: 1 }) : say("I could not find that.");
    }
    if (asked?.function.name === "add_to_cart") {
      return say(result.ok ? "I've prepared that for you. Please confirm the card below." : `I could not add it: ${result.error}`);
    }
  }
  return say("OK.");
};

http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") return res.end("ok");
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.statusCode = 404;
      return res.end();
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      try {
        res.end(JSON.stringify(answer(JSON.parse(body).messages)));
      } catch (error) {
        // Answer like the real API would, and stay up for the next request.
        console.error("Fake model could not answer:", error);
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { message: "The fake model could not read this request." } }));
      }
    });
  })
  .listen(FAKE_MODEL_PORT, () => console.log(`Fake model on ${FAKE_MODEL_PORT}`));
