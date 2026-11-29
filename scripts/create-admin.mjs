#!/usr/bin/env node
/**
 * Creates a platform administrator.
 *
 *   npm run admin:create -- --email admin@example.com --name "Ada Admin" [--role "Support"]
 *
 * The very first admin gets the built-in "Super admin" role. Later admins
 * need an explicit --role, so nobody receives every permission by accident.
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

const client = new pg.Client({ connectionString: process.env.POSTGRES_URL });
try {
  await client.connect();
  const { rows: existing } = await client.query("SELECT 1 FROM admins LIMIT 1");
  const roleName = argument("role")?.trim() || (existing.length === 0 ? "Super admin" : undefined);
  if (!roleName) fail('Provide --role (for example --role "Super admin"). Roles are listed in the admin app.');
  const { rows: roles } = await client.query("SELECT id FROM admin_roles WHERE name = $1", [roleName]);
  if (roles.length === 0) fail(`There is no admin role called "${roleName}".`);

  // Asked only once the role is known to be valid.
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

  const passwordHash = await bcrypt.hash(password, 12);
  const { rows } = await client.query(
    `INSERT INTO admins (name, email, password_hash, role_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [name, email, passwordHash, roles[0].id],
  );
  if (rows.length === 0) fail(`An admin with email ${email} already exists.`);
  console.log(`Created admin ${email} with the "${roleName}" role.`);
} catch (error) {
  fail(`Could not create the admin: ${error.message}`);
} finally {
  await client.end();
}
