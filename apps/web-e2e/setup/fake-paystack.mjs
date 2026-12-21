/**
 * A stand-in for Paystack in the browser tests, behaving like the real one
 * where Ebuy depends on it:
 *
 *   POST /transaction/initialize      remembers the transaction, returns a pay page
 *   GET  /pay/:reference              the pay page: "Pay" or "Cancel payment"
 *   POST /pay/:reference              Pay: the transaction succeeds, a signed
 *                                     charge.success webhook is sent to the
 *                                     gateway, and the buyer is sent back to
 *                                     Ebuy's callback page
 *   GET  /transaction/verify/:ref     the transaction's real state
 *
 * Ebuy still decides only from verify and the signed webhook, as in
 * production: nothing here can mark an order paid by itself.
 */
import { createHmac } from "node:crypto";
import http from "node:http";
import { E2E, FAKE_PAYSTACK_PORT } from "./env.mjs";

const WEBHOOK_URL = "http://localhost:8081/order/api/webhooks/paystack";
const transactions = new Map();

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const send = (res, status, body, type = "application/json") => {
  res.writeHead(status, { "Content-Type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });

const authorized = (req) => req.headers.authorization === `Bearer ${E2E.PAYSTACK_SECRET_KEY}`;

const verifyData = (tx) => ({
  reference: tx.reference,
  status: tx.status,
  amount: tx.amount,
  currency: tx.currency,
  paid_at: tx.paidAt,
});

const sendWebhook = async (tx) => {
  const body = JSON.stringify({ event: "charge.success", data: verifyData(tx) });
  const signature = createHmac("sha512", E2E.PAYSTACK_SECRET_KEY).update(body).digest("hex");
  const response = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
    body,
  });
  if (!response.ok) throw new Error(`webhook answered ${response.status}`);
};

const payPage = (tx) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Fake Paystack</title></head>
<body>
  <h1>Fake Paystack (browser tests)</h1>
  <p>Pay NGN ${escapeHtml((tx.amount / 100).toLocaleString("en-NG"))} to Ebuy</p>
  <form method="post" action="/pay/${encodeURIComponent(tx.reference)}">
    <button type="submit" name="choice" value="pay">Pay</button>
    <button type="submit" name="choice" value="cancel">Cancel payment</button>
  </form>
</body></html>`;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${FAKE_PAYSTACK_PORT}`);
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });

    if (req.method === "POST" && url.pathname === "/transaction/initialize") {
      if (!authorized(req)) return send(res, 401, { status: false, message: "Invalid key" });
      let input;
      try {
        input = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, { status: false, message: "Body is not JSON" });
      }
      if (!input?.reference || !Number.isInteger(input.amount) || !input.callback_url) {
        return send(res, 400, { status: false, message: "reference, amount and callback_url are required" });
      }
      transactions.set(input.reference, {
        reference: input.reference,
        amount: input.amount,
        currency: input.currency ?? "NGN",
        callbackUrl: input.callback_url,
        status: "ongoing",
        paidAt: null,
      });
      return send(res, 200, {
        status: true,
        data: { authorization_url: `http://localhost:${FAKE_PAYSTACK_PORT}/pay/${encodeURIComponent(input.reference)}`, reference: input.reference },
      });
    }

    const verify = url.pathname.match(/^\/transaction\/verify\/([^/]+)$/);
    if (req.method === "GET" && verify) {
      if (!authorized(req)) return send(res, 401, { status: false, message: "Invalid key" });
      const tx = transactions.get(decodeURIComponent(verify[1]));
      if (!tx) return send(res, 404, { status: false, message: "Transaction reference not found" });
      return send(res, 200, { status: true, data: verifyData(tx) });
    }

    const pay = url.pathname.match(/^\/pay\/([^/]+)$/);
    if (pay) {
      const tx = transactions.get(decodeURIComponent(pay[1]));
      if (!tx) return send(res, 404, "Unknown payment", "text/plain");
      if (req.method === "GET") return send(res, 200, payPage(tx), "text/html; charset=utf-8");
      if (req.method === "POST") {
        const choice = new URLSearchParams(await readBody(req)).get("choice");
        if (choice === "pay") {
          // Ebuy's webhook handler asks verify for the real state, so the
          // payment is successful while the webhook is sent. If Ebuy refuses
          // it, the payment is undone and the page says why (a failing test
          // then points at the cause).
          const before = { status: tx.status, paidAt: tx.paidAt };
          Object.assign(tx, { status: "success", paidAt: new Date().toISOString() });
          try {
            await sendWebhook(tx);
          } catch (error) {
            Object.assign(tx, before);
            return send(res, 502, `<h1>Webhook to Ebuy failed</h1><p>${escapeHtml(error.message)}</p>`, "text/html; charset=utf-8");
          }
        } else {
          tx.status = "abandoned";
        }
        const back = new URL(tx.callbackUrl);
        back.searchParams.set("trxref", tx.reference);
        back.searchParams.set("reference", tx.reference);
        res.writeHead(303, { Location: back.toString() });
        return res.end();
      }
    }
    return send(res, 404, { status: false, message: "Not found" });
  } catch (error) {
    console.error("fake Paystack:", error);
    return send(res, 500, { status: false, message: "Fake Paystack failed" });
  }
});

server.listen(FAKE_PAYSTACK_PORT, () => console.log(`Fake Paystack on http://localhost:${FAKE_PAYSTACK_PORT}`));
