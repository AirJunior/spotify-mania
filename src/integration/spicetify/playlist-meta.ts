// Playlist details for the playlist page header, as Spotify shows them:
// owner (with picture), saves, song count, total time, description, public /
// private. From Spotify's own client API (PlaylistAPI.getMetadata); every
// field is optional and nothing is guessed when Spotify doesn't say.

type R = Record<string, unknown>;
const rec = (v: unknown): R => (v && typeof v === "object" ? (v as R) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface PlaylistDetails {
  description: string;
  owner: { name: string; uri: string; imageUrl: string | null } | null;
  followers: number | null;
  totalLength: number | null;
  durationMs: number | null;
  isPublic: boolean | null;
  isOwnedBySelf: boolean | null;
}

/** Spotify descriptions contain HTML links and entities: plain text only. */
export function plainDescription(html: string): string {
  const noTags = html.replace(/<[^>]*>/g, "");
  const ta = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", "#x27": "'", nbsp: " " } as Record<string, string>;
  return noTags.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (ta[k] !== undefined) return ta[k]!;
    if (k[0] === "#") {
      const n = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return m;
  }).replace(/\s+/g, " ").trim();
}

/** Reads getMetadata's result (whatever shape this Spotify version uses). Pure. */
export function detailsFrom(raw: unknown): PlaylistDetails {
  const m = rec(rec(raw)["metadata"] ?? raw);
  const o = rec(m["owner"]);
  const imgs = Array.isArray(o["images"]) ? (o["images"] as unknown[]) : [];
  const img = imgs.map((x) => str(rec(x)["url"])).find(Boolean) ?? null;
  const ownerName = str(o["displayName"]) || str(o["name"]) || str(o["username"]);
  const dur = rec(m["duration"]);
  return {
    description: plainDescription(str(m["description"])),
    owner: ownerName ? { name: ownerName, uri: str(o["uri"]), imageUrl: img } : null,
    followers: num(m["totalLikes"]) ?? num(m["followers"]),
    totalLength: num(m["totalLength"]),
    durationMs: num(dur["milliseconds"]),
    isPublic: typeof m["isPublished"] === "boolean" ? (m["isPublished"] as boolean) : null,
    isOwnedBySelf: typeof m["isOwnedBySelf"] === "boolean" ? (m["isOwnedBySelf"] as boolean) : null,
  };
}

export async function playlistDetails(uri: string): Promise<PlaylistDetails | null> {
  const api = (globalThis as { Spicetify?: { Platform?: { PlaylistAPI?: { getMetadata?: (u: string) => Promise<unknown> } } } }).Spicetify?.Platform?.PlaylistAPI;
  if (typeof api?.getMetadata !== "function") return null;
  try {
    return detailsFrom(await api.getMetadata(uri));
  } catch {
    return null;
  }
}

/** "2 hr 14 min", "about 51 hr", "37 min 12 sec" (as Spotify writes playlist lengths). */
export function fmtTotal(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h >= 10) return `about ${h} hr`;
  if (h >= 1) return `${h} hr ${m} min`;
  return `${m} min ${s % 60} sec`;
}

/** "1,234 saves" / "1 save". */
export const fmtSaves = (n: number) => `${n.toLocaleString("en-US")} save${n === 1 ? "" : "s"}`;
