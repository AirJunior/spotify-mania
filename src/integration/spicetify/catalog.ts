// Spotify catalogue access for the Spotify Mania shell: search, albums,
// artists, playlists, liked songs, queue. Read-only, through the same GraphQL
// persisted queries Spotify's own client uses (Spicetify.GraphQL.Request),
// with the Web API (CosmosAsync) as a fallback for search.
//
// Responses are undocumented, so instead of depending on exact shapes a
// generic walker collects every track/album/artist/playlist entity by URI.

import { spotifyImageToUrl } from "./probe-analysis.ts";

export interface CatTrack {
  uri: string;
  title: string;
  artists: string;
  artistUris: string[];
  album: string;
  albumUri: string | null;
  artUrl: string | null;
  durationMs: number;
  playable: boolean;
}

export interface CatEntity {
  uri: string;
  kind: "album" | "artist" | "playlist";
  name: string;
  sub: string;
  artUrl: string | null;
}

export interface SearchResults {
  tracks: CatTrack[];
  albums: CatEntity[];
  artists: CatEntity[];
  playlists: CatEntity[];
}

export interface PageData {
  title: string;
  sub: string;
  artUrl: string | null;
  tracks: CatTrack[];
  /** Albums (artist pages). */
  related: CatEntity[];
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Largest image URL found in common image containers. */
function imageOf(o: Rec): string | null {
  const pools: unknown[] = [];
  const push = (v: unknown) => Array.isArray(v) && pools.push(...v);
  push((o["coverArt"] as Rec | undefined)?.["sources"]);
  push(((o["albumOfTrack"] as Rec | undefined)?.["coverArt"] as Rec | undefined)?.["sources"]);
  push(((o["visuals"] as Rec | undefined)?.["avatarImage"] as Rec | undefined)?.["sources"]);
  push(((o["images"] as Rec | undefined)?.["items"] as Rec[] | undefined)?.[0]?.["sources"]);
  push(o["images"]);
  push((o["album"] as Rec | undefined)?.["images"]);
  let best: { url: string; w: number } | null = null;
  for (const p of pools) {
    if (!isRec(p)) continue;
    const url = str(p["url"]);
    const w = typeof p["width"] === "number" ? (p["width"] as number) : 300;
    if (url && (!best || (w > best.w && w <= 640))) best = { url, w };
  }
  return spotifyImageToUrl(best?.url);
}

function artistNames(o: Rec): { names: string; uris: string[] } {
  const list = (isRec(o["artists"]) && Array.isArray((o["artists"] as Rec)["items"]) ? (o["artists"] as Rec)["items"] : o["artists"]) as unknown[] | undefined;
  if (!Array.isArray(list)) return { names: "", uris: [] };
  const names: string[] = [];
  const uris: string[] = [];
  for (const a of list) {
    if (!isRec(a)) continue;
    const n = str((a["profile"] as Rec | undefined)?.["name"]) || str(a["name"]);
    if (n) names.push(n);
    if (str(a["uri"])) uris.push(str(a["uri"]));
  }
  return { names: names.join(", "), uris };
}

export function toTrack(o: Rec): CatTrack | null {
  const uri = str(o["uri"]);
  if (!uri.startsWith("spotify:track:")) return null;
  const album = (isRec(o["albumOfTrack"]) ? o["albumOfTrack"] : isRec(o["album"]) ? o["album"] : {}) as Rec;
  const dur = o["duration"];
  const durationMs = isRec(dur) ? Number(dur["totalMilliseconds"] ?? dur["milliseconds"] ?? 0) : typeof o["duration_ms"] === "number" ? (o["duration_ms"] as number) : 0;
  const pl = o["playability"];
  const { names, uris } = artistNames(o);
  return {
    uri,
    title: str(o["name"]) || "Untitled",
    artists: names || "Unknown artist",
    artistUris: uris,
    album: str(album["name"]),
    albumUri: str(album["uri"]) || null,
    artUrl: imageOf(o) ?? imageOf(album),
    durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    playable: isRec(pl) ? pl["playable"] !== false : o["is_playable"] !== false,
  };
}

function toEntity(o: Rec): CatEntity | null {
  const uri = str(o["uri"]);
  const kind = uri.split(":")[1];
  if (kind !== "album" && kind !== "artist" && kind !== "playlist") return null;
  const name = str(o["name"]) || str((o["profile"] as Rec | undefined)?.["name"]);
  if (!name) return null;
  const owner = str(((o["ownerV2"] as Rec | undefined)?.["data"] as Rec | undefined)?.["name"]) || str((o["owner"] as Rec | undefined)?.["display_name"]);
  const y = (o["date"] as Rec | undefined)?.["year"];
  const year = y ? String(y) : "";
  const sub = kind === "album" ? [artistNames(o).names, year].filter(Boolean).join(" · ") : kind === "playlist" ? owner : "Artist";
  return { uri, kind, name, sub, artUrl: imageOf(o) };
}

/** Collects entities from any response, in document order, de-duplicated. */
export function collect(root: unknown): { tracks: CatTrack[]; entities: CatEntity[] } {
  const tracks: CatTrack[] = [];
  const entities: CatEntity[] = [];
  const seen = new Set<string>();
  const entityAt = new Map<string, number>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 14 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Rec;
    const uri = str(o["uri"]);
    if (uri && !seen.has(uri)) {
      const t = toTrack(o);
      if (t) {
        seen.add(uri);
        tracks.push(t);
      } else {
        const e = toEntity(o);
        if (e) {
          seen.add(uri);
          entityAt.set(uri, entities.length);
          entities.push(e);
        }
      }
    } else if (uri && entityAt.has(uri)) {
      // Same entity seen again (e.g. full album after a track's albumOfTrack): keep the richer one.
      const e = toEntity(o);
      const i = entityAt.get(uri)!;
      if (e && (e.sub.length > entities[i]!.sub.length || (!entities[i]!.artUrl && e.artUrl))) entities[i] = { ...entities[i]!, ...e, artUrl: e.artUrl ?? entities[i]!.artUrl };
    }
    for (const k of Object.keys(o)) if (k !== "uri") walk(o[k], depth + 1);
  };
  walk(root, 0);
  return { tracks, entities };
}

// ---- GraphQL plumbing ----

/** Persisted-query hashes from Spotify 1.2.92 (used only if the client hasn't registered the query yet). */
const HASHES: Record<string, string> = {
  searchDesktop: "eff59fa0a3d026b88b56fddbcf4bdfa16a186b8175a5c1a358c072e053c2e5b0",
  getAlbum: "b9bfabef66ed756e5e13f68a942deb60bd4125ec1f1be8cc42769dc0259b4b10",
  queryArtistOverview: "1ac33ddab5d39a3a9c27802774e6d78b9405cc188c6f75aed007df2a32737c72",
};

type Gql = { Definitions?: Record<string, unknown>; Request?: (q: unknown, v?: Rec) => Promise<unknown> };
const sp = () => (globalThis as { Spicetify?: { GraphQL?: Gql; CosmosAsync?: { get(u: string): Promise<unknown> }; Platform?: Rec } }).Spicetify;

async function gql(name: string, vars: Rec): Promise<Rec | null> {
  const g = sp()?.GraphQL;
  if (!g || typeof g.Request !== "function") throw new Error("Spicetify.GraphQL is not available.");
  let def = g.Definitions?.[name];
  if (!def) {
    const sample = Object.values(g.Definitions ?? {}).find((d) => isRec(d) && "name" in d) as object | undefined;
    const Ctor = sample?.constructor as (new (n: string, op: string, h: string, v: null) => unknown) | undefined;
    if (!Ctor || !HASHES[name]) throw new Error(`Query ${name} is not available in this client.`);
    def = new Ctor(name, "query", HASHES[name]!, null);
  }
  const res = (await g.Request(def, vars)) as Rec | null;
  const errs = res?.["errors"] as { message?: string }[] | undefined;
  if (!res?.["data"] && errs?.length) throw new Error(errs[0]?.message ?? "GraphQL error");
  return (res?.["data"] as Rec) ?? null;
}

const split = (entities: CatEntity[]) => ({
  albums: entities.filter((e) => e.kind === "album"),
  artists: entities.filter((e) => e.kind === "artist"),
  playlists: entities.filter((e) => e.kind === "playlist"),
});

export async function search(term: string): Promise<SearchResults> {
  const q = term.trim();
  if (!q) return { tracks: [], albums: [], artists: [], playlists: [] };
  try {
    const data = await gql("searchDesktop", { searchTerm: q, offset: 0, limit: 20, numberOfTopResults: 5, includeAudiobooks: false, includeArtistHasConcertsField: false, includePreReleases: false, includeLocalConcertsField: false, includeAuthors: false });
    const s = (data?.["searchV2"] ?? data) as Rec;
    const tracks = collect(s["tracksV2"] ?? s).tracks;
    const ents = collect([s["albumsV2"], s["artists"], s["playlists"]]).entities;
    if (tracks.length || ents.length) return { tracks, ...split(ents) };
  } catch {
    /* fall back to the Web API */
  }
  const c = sp()?.CosmosAsync;
  if (!c) throw new Error("Search is not available in this client.");
  const res = await c.get(`https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track,album,artist,playlist&limit=20`);
  const r = res as Rec;
  return {
    tracks: collect(r["tracks"]).tracks,
    ...split(collect([r["albums"], r["artists"], r["playlists"]]).entities),
  };
}

export async function album(uri: string): Promise<PageData> {
  const data = await gql("getAlbum", { uri, locale: "", offset: 0, limit: 100 });
  const a = (data?.["albumUnion"] ?? data ?? {}) as Rec;
  const art = imageOf(a);
  const tracks = collect(a["tracksV2"] ?? a["tracks"] ?? a).tracks.map((t) => ({ ...t, artUrl: t.artUrl ?? art, album: t.album || str(a["name"]), albumUri: t.albumUri ?? uri }));
  const year = (a["date"] as Rec | undefined)?.["year"];
  return { title: str(a["name"]) || "Album", sub: [artistNames(a).names, year].filter(Boolean).join(" · "), artUrl: art, tracks, related: [] };
}

export async function artist(uri: string): Promise<PageData> {
  const data = await gql("queryArtistOverview", { uri, locale: "", includePrerelease: false });
  const a = (data?.["artistUnion"] ?? data ?? {}) as Rec;
  const disc = (a["discography"] ?? {}) as Rec;
  const tracks = collect(disc["topTracks"] ?? []).tracks;
  const related = collect([disc["popularReleasesAlbums"], disc["albums"], disc["singles"]]).entities.filter((e) => e.kind === "album");
  return { title: str((a["profile"] as Rec | undefined)?.["name"]) || "Artist", sub: "Artist", artUrl: imageOf(a), tracks, related };
}

/** Next tracks in Spotify's queue (read-only list). */
export function queue(): CatTrack[] {
  const q = (globalThis as { Spicetify?: { Queue?: Rec } }).Spicetify?.Queue;
  const next = (q?.["nextTracks"] ?? []) as unknown[];
  return next
    .map((x) => {
      const ct = (isRec(x) ? (x["contextTrack"] as Rec | undefined) : undefined) ?? (x as Rec);
      const m = (ct?.["metadata"] ?? {}) as Rec;
      const uri = str(ct?.["uri"]);
      if (!uri.startsWith("spotify:track:")) return null;
      return { uri, title: str(m["title"]) || "Untitled", artists: str(m["artist_name"]), artistUris: [], album: str(m["album_title"]), albumUri: str(m["album_uri"]) || null, artUrl: spotifyImageToUrl(m["image_url"]), durationMs: Number(m["duration"] ?? 0), playable: true } as CatTrack;
    })
    .filter((t): t is CatTrack => t !== null);
}
