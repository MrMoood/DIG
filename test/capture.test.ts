import { describe, expect, it, vi } from "vitest";
import { normKey, normalizeText, songLabel } from "../src/capture/normalize";
import { fetchLinkInfo, findUrl, oembedEndpoint, parseMeta } from "../src/capture/link";
import { extractWithGemini, parseGeminiSongs } from "../src/capture/gemini";
import { buildMessage, fastParse, processCapture, sourceTypeFor, type SavedSong } from "../src/capture/pipeline";

describe("normalize", () => {
  it("strips accents, case and punctuation", () => {
    expect(normalizeText("RÜFÜS DU SOL!")).toBe("rufus du sol");
    expect(normalizeText("  Beyoncé & Jay-Z ")).toBe("beyonce and jay z");
  });

  it("ignores feat. credits, artist order and 'Original Mix'", () => {
    const a = normKey("Innerbloom (feat. Someone)", "RÜFÜS DU SOL", "Original Mix");
    const b = normKey("innerbloom", "Rufus Du Sol", null);
    expect(a).toBe(b);
    expect(normKey("Song", "A & B", null)).toBe(normKey("Song", "B, A", null));
    expect(normKey("Song ft. X", "A", null)).toBe(normKey("Song", "A", null));
  });

  it("keeps remixes distinct", () => {
    expect(normKey("Innerbloom", "RÜFÜS DU SOL", "What So Not Remix")).not.toBe(normKey("Innerbloom", "RÜFÜS DU SOL", null));
  });

  it("formats labels", () => {
    expect(songLabel({ title: "Innerbloom", artist: "RÜFÜS DU SOL", version: "What So Not Remix" })).toBe(
      "Innerbloom (What So Not Remix) – RÜFÜS DU SOL",
    );
  });
});

describe("fast path", () => {
  it("parses a clean Artist - Title (Version)", () => {
    expect(fastParse("RÜFÜS DU SOL - Innerbloom (What So Not Remix)")).toEqual({
      title: "Innerbloom",
      artist: "RÜFÜS DU SOL",
      version: "What So Not Remix",
      confidence: 0.9,
    });
    expect(fastParse("Bicep – Glue")?.title).toBe("Glue");
  });

  it("leaves messy input to Gemini", () => {
    expect(fastParse("that track the DJ played at 2am")).toBeNull();
    expect(fastParse("A - B\nC - D")).toBeNull();
    expect(fastParse("listen https://x.com/a - b")).toBeNull();
  });
});

describe("links", () => {
  it("finds URLs in shared text", () => {
    expect(findUrl("Check this out: https://open.spotify.com/track/abc?si=1.")).toBe("https://open.spotify.com/track/abc?si=1");
    expect(findUrl("no link")).toBeNull();
  });

  it("parses og tags, twitter tags and <title>", () => {
    const html = `<html><head><title>Fallback &amp; Co</title>
      <meta content="Innerbloom" property="og:title">
      <meta property="og:description" content="RÜFÜS DU SOL &#183; Song &#183; 2015">
      <meta property="og:site_name" content="Spotify"></head></html>`;
    expect(parseMeta(html)).toEqual({ title: "Innerbloom", description: "RÜFÜS DU SOL · Song · 2015", siteName: "Spotify" });
    expect(parseMeta("<title>Only &amp; title</title>").title).toBe("Only & title");
  });

  it("knows oEmbed endpoints", () => {
    expect(oembedEndpoint("https://youtu.be/abc")).toContain("youtube.com/oembed");
    expect(oembedEndpoint("https://soundcloud.com/a/b")).toContain("soundcloud.com/oembed");
    expect(oembedEndpoint("https://open.spotify.com/track/x")).toContain("open.spotify.com/oembed");
    expect(oembedEndpoint("https://www.beatport.com/track/x/1")).toBeNull();
  });

  it("combines page meta and oEmbed, tolerating failures", async () => {
    const fetchFn = vi.fn(async (u: string) =>
      u.includes("oembed")
        ? new Response(JSON.stringify({ title: "RÜFÜS DU SOL - Innerbloom (What So Not Remix)", author_name: "Sweat It Out" }))
        : new Response(`<meta property="og:title" content="Innerbloom (What So Not Remix)">`),
    ) as unknown as typeof fetch;
    const info = await fetchLinkInfo("https://www.youtube.com/watch?v=abc", fetchFn);
    expect(info.title).toBe("Innerbloom (What So Not Remix)");
    expect(info.oembedAuthor).toBe("Sweat It Out");

    const failing = vi.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    expect(await fetchLinkInfo("https://example.com/x", failing)).toEqual({ url: "https://example.com/x", host: "example.com" });
  });

  it("detects source types", () => {
    expect(sourceTypeFor({ text: "x" }, null)).toBe("text");
    expect(sourceTypeFor({}, "https://www.shazam.com/song/1")).toBe("shazam");
    expect(sourceTypeFor({}, "https://open.spotify.com/track/1")).toBe("link");
    expect(sourceTypeFor({ image: { mimeType: "image/png", base64: "" } }, null)).toBe("photo");
  });
});

const geminiBody = (songs: unknown[]) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ songs }) }] } }] });

describe("gemini", () => {
  it("parses structured output and drops empty titles", () => {
    expect(
      parseGeminiSongs(geminiBody([
        { title: "Glue", artist: "Bicep", version: null, confidence: 0.95 },
        { title: "", artist: "x", version: null, confidence: 1 },
        { title: "Track", artist: "null", version: "", confidence: 3 },
      ])),
    ).toEqual([
      { title: "Glue", artist: "Bicep", version: null, confidence: 0.95 },
      { title: "Track", artist: null, version: null, confidence: 1 },
    ]);
  });

  it("sends the key in a header and a JSON schema", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(geminiBody([])))) as unknown as typeof fetch;
    await extractWithGemini({ kind: "text", text: "hi" }, "test-key", fetchFn);
    const [url, init] = (fetchFn as any).mock.calls[0];
    expect(url).not.toContain("test-key");
    expect(init.headers["x-goog-api-key"]).toBe("test-key");
    expect(JSON.parse(init.body).generationConfig.responseMimeType).toBe("application/json");
  });

  it("throws on non-retryable HTTP errors", async () => {
    const fetchFn = vi.fn(async () => new Response("no", { status: 400 })) as unknown as typeof fetch;
    await expect(extractWithGemini({ kind: "text", text: "hi" }, "k", fetchFn)).rejects.toThrow("400");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("retries temporary errors like 503", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchFn = vi.fn(async () =>
      ++calls < 3 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify(geminiBody([{ title: "Glue", artist: "Bicep", version: null, confidence: 0.9 }]))),
    ) as unknown as typeof fetch;
    const p = extractWithGemini({ kind: "text", text: "hi" }, "k", fetchFn);
    await vi.runAllTimersAsync();
    expect((await p)[0].title).toBe("Glue");
    expect(fetchFn).toHaveBeenCalledTimes(3);

    calls = -10; // keeps failing: gives up after the retries
    const q = extractWithGemini({ kind: "text", text: "hi" }, "k", fetchFn).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(String(await q)).toContain("503");
    vi.useRealTimers();
  });
});

const song = (o: Partial<SavedSong>): SavedSong => ({
  id: 1, title: "Innerbloom", artist: "RÜFÜS DU SOL", version: "What So Not Remix", confidence: 0.9,
  needs_review: false, review_reason: null, duplicate_of: null, ...o,
});

describe("message", () => {
  it("covers the notification cases", () => {
    expect(buildMessage([song({})], "Inbox")).toBe("Saved to Inbox: Innerbloom (What So Not Remix) – RÜFÜS DU SOL");
    expect(buildMessage([song({ needs_review: true, review_reason: "low_confidence" })], "Inbox")).toBe("1 song needs review in DIG");
    expect(buildMessage([song({ needs_review: true }), song({ needs_review: true })], "Inbox")).toBe("2 songs need review in DIG");
    expect(buildMessage([song({}), song({})], "Warm-up")).toBe("Saved 2 songs to Warm-up");
    expect(buildMessage([song({ needs_review: true, review_reason: "no_match" })], "Inbox")).toBe(
      "Couldn't identify a song. Saved for review in DIG",
    );
  });
});

// Tiny fake of the D1 calls the pipeline makes.
function fakeDb(existingKeys: string[] = []) {
  const songs: any[] = [];
  const captures: any[] = [];
  let id = 100;
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            async first() {
              if (sql.startsWith("INSERT INTO captures")) {
                captures.push({ id: ++id, args });
                return { id };
              }
              if (sql.startsWith("SELECT id FROM songs")) return existingKeys.includes(args[1]) ? { id: 7 } : null;
              if (sql.includes("INSERT INTO songs")) {
                songs.push({ id: ++id, sql, args });
                return { id };
              }
              return null;
            },
            async run() {
              captures[captures.length - 1].update = args;
              return {};
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, songs, captures };
}

const user = { id: 1, name: "T", is_admin: 1, active_crate_id: 3, active_crate_name: "Inbox" };

describe("processCapture", () => {
  it("saves a clean text without calling Gemini", async () => {
    const { db, songs, captures } = fakeDb();
    const fetchFn = vi.fn() as unknown as typeof fetch;
    const r = await processCapture(user, { text: "Bicep - Glue" }, { db, fetchFn });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(r.message).toBe("Saved to Inbox: Glue – Bicep");
    expect(r.needs_review).toBe(false);
    expect(songs[0].args[1]).toBe(3); // active crate
    expect(captures[0].update[0]).toBe("processed");
  });

  it("flags duplicates", async () => {
    const { db } = fakeDb([normKey("Glue", "Bicep", null)]);
    const r = await processCapture(user, { text: "Bicep - Glue" }, { db });
    expect(r.songs[0]).toMatchObject({ review_reason: "duplicate", duplicate_of: 7 });
    expect(r.message).toBe("1 song needs review in DIG");
  });

  it("flags multiple songs and low confidence from Gemini", async () => {
    const { db } = fakeDb();
    const gem = (songsOut: unknown[]) => vi.fn(async () => new Response(JSON.stringify(geminiBody(songsOut)))) as unknown as typeof fetch;
    const multi = await processCapture(user, { text: "tracklist:\n1. A - B\n2. C - D" }, {
      db, geminiKey: "k",
      fetchFn: gem([{ title: "B", artist: "A", version: null, confidence: 0.9 }, { title: "D", artist: "C", version: null, confidence: 0.9 }]),
    });
    expect(multi.songs.map((s) => s.review_reason)).toEqual(["multiple", "multiple"]);
    const low = await processCapture(user, { text: "some blurry thing" }, {
      db, geminiKey: "k", fetchFn: gem([{ title: "X", artist: null, version: null, confidence: 0.4 }]),
    });
    expect(low.songs[0].review_reason).toBe("low_confidence");
  });

  it("prefers a shared link over an image (Shortcut artwork)", async () => {
    const { db, captures } = fakeDb();
    const fetchFn = vi.fn(async (u: string) =>
      u.includes("generativelanguage")
        ? new Response(JSON.stringify(geminiBody([{ title: "Glue", artist: "Bicep", version: null, confidence: 0.95 }])))
        : new Response(`<meta property="og:title" content="Glue">`),
    ) as unknown as typeof fetch;
    const r = await processCapture(
      user,
      { text: "https://open.spotify.com/track/abc", image: { mimeType: "image/jpeg", base64: "AAAA" } },
      { db, geminiKey: "k", fetchFn },
    );
    expect(captures[0].args[3]).toBe("link");
    const geminiCall = (fetchFn as any).mock.calls.find((c: any[]) => String(c[0]).includes("generativelanguage"));
    expect(geminiCall[1].body).not.toContain("inline_data");
    expect(r.message).toBe("Saved to Inbox: Glue – Bicep");
  });

  it("falls back to the text when the image yields nothing", async () => {
    const { db } = fakeDb();
    const r = await processCapture(user, { text: "Bicep - Glue", image: { mimeType: "image/png", base64: "AAAA" } }, {
      db, geminiKey: "k", fetchFn: vi.fn(async () => new Response(JSON.stringify(geminiBody([])))) as unknown as typeof fetch,
    });
    expect(r.message).toBe("Saved to Inbox: Glue – Bicep");
  });

  it("keeps a no_match placeholder when extraction fails", async () => {
    const { db, captures } = fakeDb();
    const r = await processCapture(user, { text: "what was that song" }, { db }); // no Gemini key
    expect(r.songs[0]).toMatchObject({ review_reason: "no_match", title: "what was that song" });
    expect(captures[0].update[0]).toBe("failed");
  });
});
