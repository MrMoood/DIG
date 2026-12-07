import type { MiddlewareHandler } from "hono";

// Personal DIG keys look like "dig_<base64url>". Only their SHA-256 hex hash
// is stored (users.api_key_hash). scripts/create-user.mjs hashes the same way.

export type AuthUser = {
  id: number;
  name: string | null;
  is_admin: number;
  active_crate_id: number | null;
  active_crate_name: string | null;
};

export async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bearerToken(header: string | undefined | null): string | null {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : null;
}

export async function findUserByKey(db: D1Database, key: string): Promise<AuthUser | null> {
  const hash = await hashKey(key);
  return db
    .prepare(
      `SELECT u.id, u.name, u.is_admin, u.active_crate_id, c.name AS active_crate_name
         FROM users u
         LEFT JOIN crates c ON c.id = u.active_crate_id
        WHERE u.api_key_hash = ?`,
    )
    .bind(hash)
    .first<AuthUser>();
}

// GEMINI_API_KEY is a Worker secret (wrangler secret put / .dev.vars).
export type Bindings = CloudflareBindings & { GEMINI_API_KEY?: string };
export type AuthEnv = { Bindings: Bindings; Variables: { user: AuthUser } };

// Rejects the request with 401 unless it carries a valid personal key.
export const requireUser: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const key = bearerToken(c.req.header("Authorization"));
  const user = key ? await findUserByKey(c.env.DB, key) : null;
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  await next();
};
