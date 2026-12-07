// Normalization for duplicate detection (DM-5).
// norm_key = "<title>|<artist>|<version>", each part lowercased, accents and
// punctuation stripped, "feat./ft./featuring X" removed, words sorted for artist.

const FEAT = /\s*[([]?\b(feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]?/gi;

export function normalizeText(s: string | null | undefined): string {
  if (!s) return "";
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripFeat(s: string | null | undefined): string {
  return (s ?? "").replace(FEAT, " ").trim();
}

function normArtist(artist: string | null | undefined): string {
  // "A, B & C" and "C & A, B" should match: split on separators and sort.
  const parts = stripFeat(artist)
    .split(/\s*(?:,|&|\band\b|\bx\b|\bvs\.?)\s*/i)
    .map(normalizeText)
    .filter(Boolean)
    .sort();
  return parts.join(" ");
}

export function normKey(title: string, artist?: string | null, version?: string | null): string {
  let v = normalizeText(version);
  if (v === "original mix" || v === "original") v = "";
  return [normalizeText(stripFeat(title)), normArtist(artist), v].join("|");
}

// Display line used in notifications and "copy Artist – Title".
export function songLabel(s: { title: string; artist?: string | null; version?: string | null }): string {
  const title = s.version ? `${s.title} (${s.version})` : s.title;
  return s.artist ? `${title} – ${s.artist}` : title;
}
