import { BROWSER_UA, LINK_TIMEOUT_MS, MAX_HTML_CHARS } from "../config";

export type LinkInfo = {
  url: string;
  host: string;
  title?: string;
  description?: string;
  siteName?: string;
  oembedTitle?: string;
  oembedAuthor?: string;
};

const URL_RE = /https?:\/\/[^\s<>"']+/i;

export function findUrl(text: string | null | undefined): string | null {
  const m = text?.match(URL_RE);
  return m ? m[0].replace(/[),.;!?]+$/, "") : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function metaContent(html: string, key: string): string | undefined {
  // <meta property="og:title" content="..."> in either attribute order.
  const k = key.replace(/[.:]/g, "\\$&");
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i");
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i");
  const m = html.match(a) ?? html.match(b);
  return m ? decodeEntities(m[1]) || undefined : undefined;
}

export function parseMeta(html: string): Pick<LinkInfo, "title" | "description" | "siteName"> {
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return {
    title: metaContent(html, "og:title") ?? metaContent(html, "twitter:title") ?? (titleTag ? decodeEntities(titleTag) || undefined : undefined),
    description: metaContent(html, "og:description") ?? metaContent(html, "description"),
    siteName: metaContent(html, "og:site_name"),
  };
}

export function oembedEndpoint(url: string): string | null {
  const host = new URL(url).hostname.replace(/^www\.|^m\./, "");
  const u = encodeURIComponent(url);
  if (host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com")
    return `https://www.youtube.com/oembed?format=json&url=${u}`;
  if (host === "soundcloud.com" || host === "on.soundcloud.com")
    return `https://soundcloud.com/oembed?format=json&url=${u}`;
  if (host === "open.spotify.com" || host === "spotify.link")
    return `https://open.spotify.com/oembed?url=${u}`;
  return null;
}

async function timedFetch(fetchFn: typeof fetch, url: string, accept: string): Promise<Response> {
  return fetchFn(url, {
    headers: { "User-Agent": BROWSER_UA, Accept: accept, "Accept-Language": "en-US,en;q=0.8" },
    redirect: "follow",
    signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
  });
}

// Reads the public page data of a shared link. Never throws: returns what it got.
export async function fetchLinkInfo(url: string, fetchFn: typeof fetch = fetch): Promise<LinkInfo> {
  const info: LinkInfo = { url, host: new URL(url).hostname };
  const tasks: Promise<void>[] = [];

  tasks.push(
    (async () => {
      const res = await timedFetch(fetchFn, url, "text/html,application/xhtml+xml");
      if (!res.ok) return;
      const html = (await res.text()).slice(0, MAX_HTML_CHARS);
      Object.assign(info, Object.fromEntries(Object.entries(parseMeta(html)).filter(([, v]) => v)));
    })().catch(() => {}),
  );

  const oembed = oembedEndpoint(url);
  if (oembed) {
    tasks.push(
      (async () => {
        const res = await timedFetch(fetchFn, oembed, "application/json");
        if (!res.ok) return;
        const data = (await res.json()) as { title?: string; author_name?: string };
        if (data.title) info.oembedTitle = data.title;
        if (data.author_name) info.oembedAuthor = data.author_name;
      })().catch(() => {}),
    );
  }

  await Promise.all(tasks);
  return info;
}

export function linkContext(info: LinkInfo): string {
  return [
    `URL: ${info.url}`,
    info.siteName && `Site: ${info.siteName}`,
    info.title && `Page title: ${info.title}`,
    info.description && `Description: ${info.description}`,
    info.oembedTitle && `oEmbed title: ${info.oembedTitle}`,
    info.oembedAuthor && `oEmbed author/channel: ${info.oembedAuthor}`,
  ]
    .filter(Boolean)
    .join("\n");
}
