/**
 * The agent evaluation (specification §25): realistic scenarios against the
 * real model, in the disposable test database. Not part of `npm test` (it
 * costs money and needs OPENAI_API_KEY); run it with `npm run eval:agents`.
 */
const path = require("path");
const base = require("../../../jest.service.config.js")(__dirname, "agent-eval");
const db = path.join(__dirname, "../../db/test");

module.exports = {
  ...base,
  testMatch: ["<rootDir>/**/*.eval.ts"],
  globalSetup: path.join(db, "global-setup.cjs"),
  setupFiles: [path.join(db, "setup-env.cjs")],
  maxWorkers: 1,
  // Each scenario waits for the model.
  testTimeout: 180_000,
};
