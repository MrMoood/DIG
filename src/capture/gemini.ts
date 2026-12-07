import { GEMINI_ENDPOINT, GEMINI_MODEL, GEMINI_TIMEOUT_MS, RETRY_DELAYS_MS } from "../config";

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

export type ExtractedSong = {
  title: string;
  artist: string | null;
  version: string | null;
  confidence: number;
};

export type GeminiInput =
  | { kind: "text"; text: string }
  | { kind: "link"; context: string; userText?: string }
  | { kind: "image"; mimeType: string; base64: string; userText?: string };

const INSTRUCTIONS = `You extract songs for a DJ's "to download" list.
Return every distinct song you can identify in the input, as JSON.
- title: the track name without the remix/version and without "feat." credits.
- artist: main artist(s) as credited, including featured artists after "feat." if present, or null.
- version: remix/edit/mix name, e.g. "What So Not Remix", "Extended Mix", or null. Omit "Original Mix".
- confidence: 0..1, how sure you are that title and artist are correct.
Ignore noise like "Official Video", "Lyrics", "HD", channel names that are labels, emojis, hashtags.
For photos (CDJ screens, club screens, tracklists, "now playing" screens), read the text carefully.
If no song can be identified, return {"songs": []}. Do not invent songs.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    songs: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          artist: { type: "STRING", nullable: true },
          version: { type: "STRING", nullable: true },
          confidence: { type: "NUMBER" },
        },
        required: ["title", "artist", "version", "confidence"],
      },
    },
  },
  required: ["songs"],
};

function parts(input: GeminiInput): unknown[] {
  switch (input.kind) {
    case "text":
      return [{ text: `Shared text:\n${input.text}` }];
    case "link":
      return [{ text: `Shared link data:\n${input.context}${input.userText ? `\n\nText shared with it:\n${input.userText}` : ""}` }];
    case "image":
      return [
        { inline_data: { mime_type: input.mimeType, data: input.base64 } },
        { text: input.userText ? `Image shared with this text:\n${input.userText}` : "Shared image." },
      ];
  }
}

function clean(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  return t && !/^(null|unknown|n\/a)$/i.test(t) ? t : null;
}

export function parseGeminiSongs(body: unknown): ExtractedSong[] {
  const text = (body as any)?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  const data = JSON.parse(text || "{}") as { songs?: unknown[] };
  return (data.songs ?? [])
    .map((s: any) => ({
      title: clean(s?.title) ?? "",
      artist: clean(s?.artist),
      version: clean(s?.version),
      confidence: Math.max(0, Math.min(1, Number(s?.confidence) || 0)),
    }))
    .filter((s) => s.title);
}

export async function extractWithGemini(
  input: GeminiInput,
  apiKey: string,
  fetchFn: typeof fetch = fetch,
  model = GEMINI_MODEL,
): Promise<ExtractedSong[]> {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
    contents: [{ role: "user", parts: parts(input) }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0.1 },
  });
  // Gemini's free tier sometimes answers 503 (overloaded) or 429/500: retry
  // with a short backoff before giving up.
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(GEMINI_ENDPOINT(model), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body,
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });
    if (res.ok) return parseGeminiSongs(await res.json());
    if (!RETRY_STATUS.has(res.status) || attempt >= RETRY_DELAYS_MS.length) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
  }
}
