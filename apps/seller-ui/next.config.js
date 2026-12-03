// @ts-check
const path = require("path");

const workspaceRoot = path.join(__dirname, "../..");

/** @type {import("next").NextConfig} */
const nextConfig = {
  // Imports resolve from the workspace root (tsconfig baseUrl), so let the
  // bundler and output tracing see files outside this app's folder.
  turbopack: { root: workspaceRoot },
  outputFileTracingRoot: workspaceRoot,
  // A self-contained server for the production image (docker/ui.Dockerfile); `next dev` ignores it.
  output: "standalone",
  images: {
    remotePatterns: [{ protocol: "https", hostname: "ik.imagekit.io" }],
  },
};

module.exports = nextConfig;
