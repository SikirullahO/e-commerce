#!/usr/bin/env node
/**
 * Creates a platform administrator.
 *
 *   npm run admin:create -- --email admin@example.com --name "Ada Admin"
 *
 * The password is prompted for without echoing it, so it never appears in
 * shell history or process listings. For non-interactive setups (e.g. a
 * deployment job) it can be provided through ADMIN_PASSWORD instead.
 */
import readline from "node:readline";
import "dotenv/config";
import bcrypt from "bcryptjs";
import pg from "pg";

const MIN_PASSWORD_LENGTH = 12;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const argument = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const promptHidden = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.stdoutMuted = false;
    rl._writeToOutput = (text) => {
      if (!rl.stdoutMuted) rl.output.write(text);
    };
    rl.question(question, (answer) => {
      rl.output.write("\n");
      rl.close();
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });

const email = argument("email")?.trim().toLowerCase();
const name = argument("name")?.trim();
if (!email || !EMAIL_PATTERN.test(email)) fail("Provide a valid --email.");
if (!name) fail("Provide --name.");
if (!process.env.POSTGRES_URL) fail("POSTGRES_URL is not configured.");

let password = process.env.ADMIN_PASSWORD;
if (!password) {
  if (!process.stdin.isTTY) fail("Set ADMIN_PASSWORD when not running interactively.");
  password = await promptHidden("Password: ");
  const confirmation = await promptHidden("Confirm password: ");
  if (password !== confirmation) fail("Passwords do not match.");
}
if (password.length < MIN_PASSWORD_LENGTH) {
  fail(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
}

const client = new pg.Client({ connectionString: process.env.POSTGRES_URL });
try {
  await client.connect();
  const passwordHash = await bcrypt.hash(password, 12);
  const { rows } = await client.query(
    `INSERT INTO admins (name, email, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [name, email, passwordHash],
  );
  if (rows.length === 0) fail(`An admin with email ${email} already exists.`);
  console.log(`Created admin ${email}.`);
} catch (error) {
  fail(`Could not create the admin: ${error.message}`);
} finally {
  await client.end();
}
