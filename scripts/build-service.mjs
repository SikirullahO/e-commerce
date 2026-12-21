#!/usr/bin/env node
/**
 * Builds a Node service from apps/<service>/src/main.ts into
 * apps/<service>/dist/main.js.
 *
 * Usage:
 *   node scripts/build-service.mjs <service>          production build
 *   node scripts/build-service.mjs <service> --watch  rebuild on change and
 *                                                     restart the service
 *
 * npm dependencies stay external (installed in node_modules); workspace code
 * imported through @packages/* is bundled.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [service, ...flags] = process.argv.slice(2);
const watch = flags.includes("--watch");

if (!service) {
  console.error("Usage: node scripts/build-service.mjs <service> [--watch]");
  process.exit(1);
}

const serviceDir = path.join(repoRoot, "apps", service);
const entryPoint = path.join(serviceDir, "src", "main.ts");
const outfile = path.join(serviceDir, "dist", "main.js");

if (!existsSync(entryPoint)) {
  console.error(`No entry point found at ${path.relative(repoRoot, entryPoint)}`);
  process.exit(1);
}

/** @type {import("esbuild").BuildOptions} */
const options = {
  entryPoints: [entryPoint],
  outfile,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  packages: "external",
  sourcemap: true,
  tsconfig: path.join(serviceDir, "tsconfig.app.json"),
  logLevel: "info",
};

if (!watch) {
  await esbuild.build(options);
  process.exit(0);
}

let child = null;

const startService = () => {
  child = spawn(process.execPath, ["--enable-source-maps", outfile], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  child.on("exit", (code, signal) => {
    if (signal === null && code !== 0) {
      console.error(`[${service}] exited with code ${code}; waiting for changes...`);
    }
  });
};

const restartService = () => {
  if (!child || child.exitCode !== null) {
    startService();
    return;
  }
  child.once("exit", startService);
  child.kill("SIGTERM");
};

const ctx = await esbuild.context({
  ...options,
  plugins: [
    {
      name: "restart-on-rebuild",
      setup(build) {
        build.onEnd((result) => {
          if (result.errors.length === 0) restartService();
        });
      },
    },
  ],
});

await ctx.watch();

const shutdown = async () => {
  await ctx.dispose();
  child?.kill("SIGTERM");
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
