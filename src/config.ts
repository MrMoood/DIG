// Gemini model for song extraction. Stable Flash-Lite with a free tier
// (https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite).
export const GEMINI_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_ENDPOINT = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
export const GEMINI_TIMEOUT_MS = 20_000;
// Waits between retries on temporary Gemini errors (503 overloaded, 429...).
export const RETRY_DELAYS_MS = [1_000, 3_000];

// Songs below this confidence are saved but flagged for review (CAP-7).
export const REVIEW_THRESHOLD = 0.7;

// Fetching shared links (CAP-4).
export const LINK_TIMEOUT_MS = 5_000;
export const MAX_HTML_CHARS = 300_000;
export const BROWSER_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// Images from the Shortcut or the app; never stored.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
