import { REVIEW_THRESHOLD } from "../config";
import type { AuthUser } from "../auth";
import { extractWithGemini, type ExtractedSong, type GeminiInput } from "./gemini";
import { fetchLinkInfo, findUrl, linkContext } from "./link";
import { normKey, songLabel } from "./normalize";

export type SourceType = "text" | "link" | "photo" | "shazam";
export type ReviewReason = "low_confidence" | "multiple" | "duplicate" | "no_match";

export type CaptureInput = {
  text?: string | null;
  url?: string | null;
  image?: { mimeType: string; base64: string } | null;
};

export type SavedSong = {
  id: number;
  title: string;
  artist: string | null;
  version: string | null;
  confidence: number | null;
  needs_review: boolean;
  review_reason: ReviewReason | null;
  duplicate_of: number | null;
};

export type CaptureResult = {
  capture_id: number;
  message: string;
  songs: SavedSong[];
  needs_review: boolean;
};

export type Deps = { db: D1Database; geminiKey?: string; fetchFn?: typeof fetch };

const VERSION_WORDS = /\b(remix|mix|edit|dub|rework|bootleg|vip|version|flip|refix|remaster(ed)?|instrumental)\b/i;

// Fast path for a clean single line "Artist - Title (Version)" (no Gemini call).
export function fastParse(text: string): ExtractedSong | null {
  const line = text.trim();
  if (!line || line.includes("\n") || findUrl(line) || line.length > 160) return null;
  const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (!m || /\s[-–—]\s/.test(m[2])) return null;
  const artist = m[1].trim();
  let title = m[2].trim();
  let version: string | null = null;
  const v = title.match(/^(.*?)\s*[([]([^()[\]]+)[)\]]\s*$/);
  if (v && VERSION_WORDS.test(v[2])) {
    title = v[1].trim();
    version = /^original( mix)?$/i.test(v[2].trim()) ? null : v[2].trim();
  }
  if (!artist || !title) return null;
  return { title, artist, version, confidence: 0.9 };
}

export function sourceTypeFor(input: CaptureInput, url: string | null): SourceType {
  if (input.image) return "photo";
  if ((url && /(^|\.)shazam\.com$/i.test(new URL(url).hostname)) || /\bshazam\b/i.test(input.text ?? "")) return "shazam";
  if (url) return "link";
  return "text";
}

export function buildMessage(songs: SavedSong[], crateName: string | null): string {
  const where = crateName ?? "DIG";
  if (songs.length === 0) return "Nothing to save";
  if (songs.length === 1 && songs[0].review_reason === "no_match") return "Couldn't identify a song. Saved for review in DIG";
  const review = songs.filter((s) => s.needs_review).length;
  const ok = songs.length - review;
  if (review === 0) return ok === 1 ? `Saved to ${where}: ${songLabel(songs[0])}` : `Saved ${ok} songs to ${where}`;
  const reviewPart = `${review} song${review === 1 ? " needs" : "s need"} review in DIG`;
  return ok === 0 ? reviewPart : `Saved ${ok} to ${where} · ${reviewPart}`;
}

async function extract(input: CaptureInput, url: string | null, deps: Deps): Promise<ExtractedSong[]> {
  const text = input.text?.trim() || "";
  if (!input.image && !url) {
    const fast = fastParse(text);
    if (fast) return [fast];
  }
  if (!deps.geminiKey) throw new Error("GEMINI_API_KEY is not configured");
  let g: GeminiInput;
  if (input.image) {
    g = { kind: "image", ...input.image, userText: text || undefined };
  } else if (url) {
    const info = await fetchLinkInfo(url, deps.fetchFn);
    const extra = text.replace(url, "").trim();
    g = { kind: "link", context: linkContext(info), userText: extra || undefined };
  } else {
    g = { kind: "text", text };
  }
  return extractWithGemini(g, deps.geminiKey, deps.fetchFn);
}

export async function processCapture(user: AuthUser, input: CaptureInput, deps: Deps): Promise<CaptureResult> {
  const { db } = deps;
  const url = input.url?.trim() || findUrl(input.text);
  // A shared link wins over an image: when the Shortcut shares a Spotify or
  // YouTube link, "Get Images from Input" also pulls the page's artwork, which
  // carries no song text. The link's page data is the reliable source.
  if (url && input.image) input = { ...input, image: null };
  const sourceType = sourceTypeFor(input, url);

  // 1. Never lose input: store the raw capture first (images are not stored).
  const capture = await db
    .prepare("INSERT INTO captures (user_id, raw_text, raw_url, source_type) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(user.id, input.text?.trim() || null, url, sourceType)
    .first<{ id: number }>();
  const captureId = capture!.id;

  // 2. Extract.
  let found: ExtractedSong[] = [];
  let error: string | null = null;
  try {
    found = await extract(input, url, deps);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  // Image read failed or found nothing, but text came with it (the Shortcut
  // sends Shortcut Input as text too): try the text on its own.
  if (found.length === 0 && input.image && input.text?.trim()) {
    try {
      found = await extract({ text: input.text }, url, deps);
      if (found.length) error = null;
    } catch {
      // keep the first error
    }
  }

  // 3. Save. Nothing found (or extraction failed) -> one placeholder song in
  //    Needs review with review_reason 'no_match', so the review queue only
  //    lists songs and the user can type the name (CAP-8).
  const saved: SavedSong[] = [];
  const multiple = found.length > 1;

  for (const s of found) {
    const key = normKey(s.title, s.artist, s.version);
    const dup = await db
      .prepare("SELECT id FROM songs WHERE user_id = ? AND norm_key = ? AND (review_reason IS NULL OR review_reason != 'no_match') ORDER BY id LIMIT 1")
      .bind(user.id, key)
      .first<{ id: number }>();
    const reason: ReviewReason | null = multiple
      ? "multiple"
      : dup
        ? "duplicate"
        : s.confidence < REVIEW_THRESHOLD
          ? "low_confidence"
          : null;
    const row = await db
      .prepare(
        `INSERT INTO songs (user_id, crate_id, title, artist, version, norm_key, source_type, source_url,
                            needs_review, review_reason, confidence, capture_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(user.id, user.active_crate_id, s.title, s.artist, s.version, key, sourceType, url, reason ? 1 : 0, reason, s.confidence, captureId)
      .first<{ id: number }>();
    saved.push({ id: row!.id, ...s, needs_review: !!reason, review_reason: reason, duplicate_of: dup?.id ?? null });
  }

  if (saved.length === 0) {
    const placeholder = (input.text?.trim() || url || "Photo capture").slice(0, 200);
    const row = await db
      .prepare(
        `INSERT INTO songs (user_id, crate_id, title, norm_key, source_type, source_url, needs_review, review_reason, capture_id)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'no_match', ?) RETURNING id`,
      )
      .bind(user.id, user.active_crate_id, placeholder, `capture:${captureId}`, sourceType, url, captureId)
      .first<{ id: number }>();
    saved.push({ id: row!.id, title: placeholder, artist: null, version: null, confidence: null, needs_review: true, review_reason: "no_match", duplicate_of: null });
  }

  // Shows up in Workers logs (wrangler tail / dashboard). No user content.
  console.log(JSON.stringify({ capture_id: captureId, source_type: sourceType, found: found.length, error }));

  await db
    .prepare("UPDATE captures SET status = ?, error = ? WHERE id = ?")
    .bind(error ? "failed" : "processed", error, captureId)
    .run();

  return {
    capture_id: captureId,
    message: buildMessage(saved, user.active_crate_name),
    songs: saved,
    needs_review: saved.some((s) => s.needs_review),
  };
}
