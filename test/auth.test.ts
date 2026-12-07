import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { bearerToken, findUserByKey, hashKey } from "../src/auth";

const FAKE_KEY = "dig_fake-key-for-tests";

// Minimal stand-in for D1: returns the row whose hash matches the bound value.
function fakeDb(rows: Record<string, unknown>) {
  return {
    prepare: () => ({
      bind: (hash: string) => ({ first: async () => rows[hash] ?? null }),
    }),
  } as unknown as D1Database;
}

describe("auth", () => {
  it("hashes like the create-user script (SHA-256 hex)", async () => {
    const expected = createHash("sha256").update(FAKE_KEY).digest("hex");
    expect(await hashKey(FAKE_KEY)).toBe(expected);
  });

  it("parses Bearer headers", () => {
    expect(bearerToken(`Bearer ${FAKE_KEY}`)).toBe(FAKE_KEY);
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it("finds the user for a valid key and none otherwise", async () => {
    const user = { id: 1, name: "Test", is_admin: 1, active_crate_id: 1, active_crate_name: "Inbox" };
    const db = fakeDb({ [await hashKey(FAKE_KEY)]: user });
    expect(await findUserByKey(db, FAKE_KEY)).toEqual(user);
    expect(await findUserByKey(db, "dig_wrong")).toBeNull();
  });
});
