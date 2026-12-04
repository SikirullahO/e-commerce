/**
 * Starts the built storefront the way production does (Next's standalone
 * server, see docker/ui.Dockerfile): the standalone folder needs the static
 * files and public folder copied in. Build first with `npm run build`.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../user-ui");
const standalone = path.join(app, ".next/standalone/apps/user-ui");
if (!existsSync(path.join(standalone, "server.js"))) {
  console.error("The storefront is not built: run `npm run build` first.");
  process.exit(1);
}
cpSync(path.join(app, ".next/static"), path.join(standalone, ".next/static"), { recursive: true });
cpSync(path.join(app, "public"), path.join(standalone, "public"), { recursive: true });

const server = spawn(process.execPath, [path.join(standalone, "server.js")], {
  env: { ...process.env, PORT: "3000", HOSTNAME: "localhost" },
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
