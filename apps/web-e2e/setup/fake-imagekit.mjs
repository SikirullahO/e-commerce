/**
 * A stand-in for ImageKit in the browser tests, for the two calls Ebuy makes
 * (packages/libs/imagekit), and for serving what was stored:
 *
 *   POST   /api/v1/files/upload   stores the image (multipart, Basic auth)
 *   DELETE /v1/files/:fileId      deletes it (404 when unknown)
 *   GET    /images/:fileId/:name  serves it; ImageKit's ?tr= effects are ignored
 *   POST   /test/fail-next-upload the next upload fails, as when ImageKit is down
 *   GET    /test/files            the stored file ids, for the tests to check
 */
import http from "node:http";
import { E2E, FAKE_IMAGEKIT_PORT } from "./env.mjs";

const files = new Map();
let failNextUpload = false;
let counter = 0;

const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

const authorized = (req) =>
  req.headers.authorization === `Basic ${Buffer.from(`${E2E.IMAGEKIT_PRIVATE_KEY}:`).toString("base64")}`;

const typeOf = (name) =>
  ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" })[
    name.split(".").pop()?.toLowerCase() ?? ""
  ] ?? "application/octet-stream";

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${FAKE_IMAGEKIT_PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });

    if (req.method === "POST" && url.pathname === "/test/fail-next-upload") {
      failNextUpload = true;
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/test/files") return send(res, 200, { fileIds: [...files.keys()] });

    if (req.method === "POST" && url.pathname === "/api/v1/files/upload") {
      if (!authorized(req)) return send(res, 401, { message: "Your request does not contain private API key." });
      if (failNextUpload) {
        failNextUpload = false;
        return send(res, 500, { message: "Something went wrong (fake ImageKit failure)" });
      }
      const form = await new Request(url, { method: "POST", headers: req.headers, body: await readBody(req) }).formData();
      const file = String(form.get("file") ?? "");
      const fileName = String(form.get("fileName") ?? "image.png").replace(/[^\w.-]/g, "_");
      if (!file) return send(res, 400, { message: "Missing file parameter for upload" });
      const fileId = `fake-${Date.now()}-${++counter}`;
      files.set(fileId, { bytes: Buffer.from(file, "base64"), type: typeOf(fileName) });
      return send(res, 200, { fileId, name: fileName, url: `http://localhost:${FAKE_IMAGEKIT_PORT}/images/${fileId}/${fileName}` });
    }

    const deleting = req.method === "DELETE" && url.pathname.match(/^\/v1\/files\/([^/]+)$/);
    if (deleting) {
      if (!authorized(req)) return send(res, 401, { message: "Your request does not contain private API key." });
      const fileId = decodeURIComponent(deleting[1]);
      if (!files.delete(fileId)) return send(res, 404, { message: "The requested file does not exist." });
      res.writeHead(204).end();
      return;
    }

    const serving = req.method === "GET" && url.pathname.match(/^\/images\/([^/]+)\//);
    if (serving) {
      const stored = files.get(serving[1]);
      if (!stored) return send(res, 404, { message: "Not found" });
      res.writeHead(200, { "Content-Type": stored.type });
      res.end(stored.bytes);
      return;
    }

    send(res, 404, { message: "Not found" });
  } catch (error) {
    send(res, 500, { message: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(FAKE_IMAGEKIT_PORT, () => console.log(`fake ImageKit on ${FAKE_IMAGEKIT_PORT}`));
