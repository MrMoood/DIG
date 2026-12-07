#!/usr/bin/env node
// Creates a DIG user with a personal key, a default "Inbox" crate, and sets it
// as the active crate. The key is printed once and never written to disk.
//
//   node scripts/create-user.mjs --name Juan --local
//   node scripts/create-user.mjs --name Juan --remote

import { randomBytes, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const nameIdx = args.indexOf("--name");
const name = nameIdx >= 0 ? args[nameIdx + 1] : undefined;
const target = args.includes("--remote") ? "--remote" : args.includes("--local") ? "--local" : null;
const admin = args.includes("--no-admin") ? 0 : 1;

if (!name || name.startsWith("--") || !target) {
  console.error("Usage: node scripts/create-user.mjs --name <name> --local|--remote [--no-admin]");
  process.exit(1);
}

const key = "dig_" + randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(key).digest("hex");
const sqlName = name.replace(/'/g, "''");

const sql = [
  `INSERT INTO users (name, api_key_hash, is_admin) VALUES ('${sqlName}', '${hash}', ${admin});`,
  `INSERT INTO crates (user_id, name) SELECT id, 'Inbox' FROM users WHERE api_key_hash = '${hash}';`,
  `UPDATE users SET active_crate_id = (SELECT c.id FROM crates c WHERE c.user_id = users.id AND c.name = 'Inbox') WHERE api_key_hash = '${hash}';`,
].join(" ");

try {
  execFileSync("npx", ["wrangler", "d1", "execute", "digbot-db", target, "--command", sql], {
    stdio: ["ignore", "ignore", "inherit"],
  });
} catch {
  console.error("\nFailed to create the user; nothing was saved. See the wrangler error above.");
  process.exit(1);
}

console.log(`\nCreated user "${name}" (${target.slice(2)}) with crate "Inbox".\n`);
console.log("Your DIG key:\n");
console.log("  " + key + "\n");
console.log("Save this in your password manager now. It won't be shown again.");
