import { Hono } from "hono";
import type { AuthEnv } from "../auth";
import { MAX_IMAGE_BYTES } from "../config";
import { processCapture, type CaptureInput } from "./pipeline";

export const capture = new Hono<AuthEnv>();

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

// POST /api/capture
//   JSON:       {"text": "...", "url": "..."}
//   multipart:  image=<file> (optional text, url fields)
//   text/plain: the shared text as the body
capture.post("/", async (c) => {
  const type = c.req.header("Content-Type") ?? "";
  const input: CaptureInput = {};

  if (type.includes("multipart/form-data") || type.includes("application/x-www-form-urlencoded")) {
    const form = await c.req.parseBody();
    input.text = str(form.text);
    input.url = str(form.url);
    const file = form.image ?? form.file;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_IMAGE_BYTES) return c.json({ error: "image too large (max 10 MB)" }, 413);
      input.image = { mimeType: file.type || "image/jpeg", base64: toBase64(await file.arrayBuffer()) };
    }
  } else if (type.includes("application/json")) {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return c.json({ error: "invalid JSON" }, 400);
    input.text = str((body as any).text);
    input.url = str((body as any).url);
  } else if (type.startsWith("image/")) {
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength > MAX_IMAGE_BYTES) return c.json({ error: "image too large (max 10 MB)" }, 413);
    if (buf.byteLength) input.image = { mimeType: type.split(";")[0], base64: toBase64(buf) };
  } else {
    input.text = str(await c.req.text());
  }

  if (!input.text && !input.url && !input.image) {
    return c.json({ error: "send text, url or image" }, 400);
  }

  const result = await processCapture(c.get("user"), input, {
    db: c.env.DB,
    geminiKey: c.env.GEMINI_API_KEY,
  });
  return c.json(result);
});
