/**
 * Starts one built site the way production does (Next's standalone server,
 * see docker/ui.Dockerfile): the standalone folder needs the static files and
 * public folder copied in. Build first with `npm run build`.
 *
 *   node setup/start-site.mjs user-ui 3000
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [name, port] = process.argv.slice(2);
if (!["user-ui", "seller-ui", "admin-ui"].includes(name) || !/^\d+$/.test(port ?? "")) {
  console.error("Usage: node setup/start-site.mjs <user-ui|seller-ui|admin-ui> <port>");
  process.exit(1);
}

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..", name);
const standalone = path.join(app, ".next/standalone/apps", name);
if (!existsSync(path.join(standalone, "server.js"))) {
  console.error(`${name} is not built: run \`npm run build\` first.`);
  process.exit(1);
}
cpSync(path.join(app, ".next/static"), path.join(standalone, ".next/static"), { recursive: true });
if (existsSync(path.join(app, "public"))) cpSync(path.join(app, "public"), path.join(standalone, "public"), { recursive: true });

const server = spawn(process.execPath, [path.join(standalone, "server.js")], {
  env: { ...process.env, PORT: port, HOSTNAME: "localhost" },
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
