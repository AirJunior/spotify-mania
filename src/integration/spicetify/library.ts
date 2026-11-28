// Read-only access to the user's Spotify library for song selection.
// Spicetify.Platform APIs are undocumented and typed `any`, so every call is
// guarded and every response is normalised defensively. Gameplay sync is not
// part of this module.

import { describeError, spotifyImageToUrl } from "./probe-analysis.ts";

export interface LibraryTrack {
  uri: string;
  title: string;
  artists: string;
  album: string;
  artUrl: string | null;
  durationMs: number;
}

export interface LibraryList {
  id: string;
  name: string;
  kind: "liked" | "playlist";
  uri?: string;
}

export type LibraryItemType = "playlist" | "album" | "artist" | "show" | "audiobook" | "folder" | "collection" | "other";

/** One entry of the user's Spotify library, with only metadata Spotify returned. */
export interface LibraryItem {
  uri: string;
  name: string;
  type: LibraryItemType;
  /** Owner/creator (playlists) or artist (albums), when provided. */
  creator: string | null;
  imageUrl: string | null;
  addedAt: number | null;
  lastPlayedAt: number | null;
  pinned: boolean;
}

export interface LibrarySource {
  /** Whole library (playlists, albums, artists, shows…), unsorted as returned. */
  items(): Promise<LibraryItem[]>;
  /** Opens an item's native Spotify page. */
  open(uri: string): void;
  lists(): Promise<LibraryList[]>;
  tracks(list: LibraryList): Promise<LibraryTrack[]>;
  /** Starts the track in Spotify (music only; no gameplay sync). */
  play(trackUri: string, contextUri?: string): Promise<void>;
  /** One track's details (title, artists, album, art), or null when it can't be looked up. */
  track?(trackUri: string): Promise<LibraryTrack | null>;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Finds the item array in the various response shapes Platform APIs return. */
const PAGE_SIZE = 500;
/** Safety cap so a misbehaving API can never loop forever. */
export const MAX_LIST_TRACKS = 10_000;

/** Reported total item count of a paged response, when it has one. */
function totalOf(res: unknown): number | null {
  if (!isRec(res)) return null;
  for (const key of ["totalLength", "total", "totalCount"]) if (typeof res[key] === "number") return res[key] as number;
  return null;
}

/** Identity of an item, to notice an API that ignores the offset. */
function itemKey(item: unknown): string {
  if (isRec(item)) for (const k of ["uri", "link", "uid"]) if (typeof item[k] === "string") return item[k] as string;
  return JSON.stringify(item)?.slice(0, 200) ?? "";
}

/**
 * Fetches every page of a list (Spotify returns at most one page per call).
 * Stops on an empty page, at the reported total, when a page repeats the
 * first one (offset ignored) or at MAX_LIST_TRACKS.
 */
export async function fetchAllPages(fetchPage: (offset: number, limit: number) => Promise<unknown>, pageSize = PAGE_SIZE, max = MAX_LIST_TRACKS): Promise<unknown[]> {
  const out: unknown[] = [];
  let first = "";
  while (out.length < max) {
    const res = await fetchPage(out.length, pageSize);
    const items = itemsOf(res);
    if (!items.length) break;
    const key = itemKey(items[0]);
    if (out.length === 0) first = key;
    else if (key === first) break;
    out.push(...items);
    const total = totalOf(res);
    if (total !== null && out.length >= total) break;
  }
  return out.slice(0, max);
}

export function itemsOf(res: unknown): unknown[] {
  if (Array.isArray(res)) return res;
  if (!isRec(res)) return [];
  for (const key of ["items", "tracks", "rows", "contents"]) {
    const v = res[key];
    if (Array.isArray(v)) return v;
    if (isRec(v) && Array.isArray(v["items"])) return v["items"] as unknown[];
  }
  return [];
}

/** Normalises one track-like object; returns null if it is not a playable track. */
export function normalizeTrack(raw: unknown): LibraryTrack | null {
  if (!isRec(raw)) return null;
  const t = isRec(raw["track"]) ? (raw["track"] as Rec) : isRec(raw["item"]) ? (raw["item"] as Rec) : raw;
  const uri = str(t["uri"]) || str(t["link"]);
  if (!uri.startsWith("spotify:track:")) return null;
  const artists = Array.isArray(t["artists"])
    ? (t["artists"] as unknown[]).map((a) => (isRec(a) ? str(a["name"]) : "")).filter(Boolean).join(", ")
    : str(t["artistName"]);
  const album = isRec(t["album"]) ? (t["album"] as Rec) : {};
  const images = [album["images"], t["images"], (album["coverArt"] as Rec | undefined)?.["sources"]].find(Array.isArray) as unknown[] | undefined;
  const firstImage = images?.map((i) => (isRec(i) ? str(i["url"]) : "")).find(Boolean);
  const dur = t["duration"];
  const durationMs = typeof dur === "number" ? dur : isRec(dur) && typeof dur["milliseconds"] === "number" ? (dur["milliseconds"] as number) : typeof t["duration_ms"] === "number" ? (t["duration_ms"] as number) : 0;
  return {
    uri,
    title: str(t["name"]) || "Untitled",
    artists: artists || "Unknown artist",
    album: str(album["name"]),
    artUrl: spotifyImageToUrl(firstImage),
    durationMs,
  };
}

/** Flattens rootlist folders into playlists. */
export function normalizePlaylists(res: unknown): LibraryList[] {
  const out: LibraryList[] = [];
  const walk = (items: unknown[]) => {
    for (const it of items) {
      if (!isRec(it)) continue;
      const type = str(it["type"]);
      if (type === "folder") walk(itemsOf(it));
      else if (type === "playlist" || str(it["uri"]).startsWith("spotify:playlist:")) {
        const uri = str(it["uri"]);
        if (uri) out.push({ id: uri, uri, name: str(it["name"]) || "Untitled playlist", kind: "playlist" });
      }
    }
  };
  walk(itemsOf(res));
  return out;
}

/** Accepts ms numbers, ISO strings, Date, or { milliseconds | seconds | isoString }. */
export function toMs(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v;
  if (typeof v === "string" && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (isRec(v)) return toMs(v["milliseconds"] ?? v["isoString"] ?? (typeof v["seconds"] === "number" ? (v["seconds"] as number) * 1000 : undefined));
  return null;
}

const TYPES: LibraryItemType[] = ["playlist", "album", "artist", "show", "audiobook", "folder", "collection"];

export function normalizeLibraryItem(raw: unknown): LibraryItem | null {
  if (!isRec(raw)) return null;
  const uri = str(raw["uri"]);
  if (!uri.startsWith("spotify:")) return null;
  const rawType = str(raw["type"]).toLowerCase();
  const fromUri = uri.split(":")[1] ?? "";
  const type = (TYPES.find((t) => t === rawType) ?? TYPES.find((t) => t === fromUri) ?? (uri.includes(":collection") ? "collection" : "other")) as LibraryItemType;
  const owner = isRec(raw["owner"]) ? str((raw["owner"] as Rec)["name"]) : "";
  const artists = Array.isArray(raw["artists"]) ? (raw["artists"] as unknown[]).map((a) => (isRec(a) ? str(a["name"]) : "")).filter(Boolean).join(", ") : "";
  const publisher = str(raw["publisher"]);
  const images = Array.isArray(raw["images"]) ? (raw["images"] as unknown[]) : [];
  const img = images.map((i) => (isRec(i) ? str(i["url"]) : "")).find(Boolean);
  return {
    uri,
    name: str(raw["name"]) || (type === "collection" ? "Liked Songs" : "Untitled"),
    type,
    creator: owner || artists || publisher || null,
    imageUrl: spotifyImageToUrl(img),
    addedAt: toMs(raw["addedAt"]),
    lastPlayedAt: toMs(raw["lastPlayedAt"]),
    pinned: raw["pinned"] === true,
  };
}

/** spotify:album:ID → /album/ID, spotify:user:x:collection → /collection/tracks. */
export function uriToPath(uri: string): string | null {
  const p = uri.split(":");
  if (uri.includes(":collection")) return "/collection/tracks";
  if (p.length === 3 && ["album", "artist", "playlist", "show", "episode", "track", "audiobook"].includes(p[1]!)) return `/${p[1]}/${p[2]}`;
  return null;
}

function platform(): Rec | null {
  const p = (globalThis as { Spicetify?: { Platform?: unknown } }).Spicetify?.Platform;
  return isRec(p) ? p : null;
}

function api(name: string, method: string): ((...args: unknown[]) => Promise<unknown>) | null {
  const a = platform()?.[name];
  if (!isRec(a) || typeof a[method] !== "function") return null;
  return (a[method] as (...args: unknown[]) => Promise<unknown>).bind(a);
}

export class SpotifyLibrary implements LibrarySource {
  /** Last load outcome, for diagnostics. */
  status = { state: "not loaded", detail: "" };

  async items(): Promise<LibraryItem[]> {
    const getContents = api("LibraryAPI", "getContents");
    if (!getContents) {
      this.status = { state: "unavailable", detail: "LibraryAPI.getContents is missing" };
      throw new Error("Spotify's LibraryAPI is not available in this client.");
    }
    const out: LibraryItem[] = [];
    const seen = new Set<string>();
    const PAGE = 200;
    try {
      for (let offset = 0, page = 0; page < 25; page++, offset += PAGE) {
        const res = await getContents({ offset, limit: PAGE });
        const raw = itemsOf(res);
        for (const it of raw) {
          const item = normalizeLibraryItem(it);
          if (item && !seen.has(item.uri)) {
            seen.add(item.uri);
            out.push(item);
          }
        }
        const total = isRec(res) && typeof res["totalLength"] === "number" ? (res["totalLength"] as number) : null;
        if (raw.length < PAGE || (total !== null && offset + PAGE >= total)) break;
      }
    } catch (e) {
      this.status = { state: "error", detail: describeError(e) };
      throw e;
    }
    this.status = { state: "ok", detail: `${out.length} items` };
    return out;
  }

  open(uri: string): void {
    const path = uriToPath(uri);
    const history = platform()?.["History"] as { push?: (p: string) => void } | undefined;
    if (path && typeof history?.push === "function") history.push(path);
  }

  async lists(): Promise<LibraryList[]> {
    const lists: LibraryList[] = [{ id: "liked", name: "Liked Songs", kind: "liked" }];
    const getContents = api("RootlistAPI", "getContents");
    if (getContents) {
      try {
        lists.push(...normalizePlaylists(await getContents()));
      } catch (e) {
        console.warn("[Spotify Mania] RootlistAPI.getContents failed:", describeError(e));
      }
    }
    return lists;
  }

  async tracks(list: LibraryList): Promise<LibraryTrack[]> {
    let res: unknown;
    if (list.kind === "liked") {
      const getTracks = api("LibraryAPI", "getTracks");
      if (!getTracks) throw new Error("Spotify's LibraryAPI is not available in this client.");
      res = await fetchAllPages((offset, limit) => getTracks({ limit, offset }));
    } else {
      const getContents = api("PlaylistAPI", "getContents");
      if (!getContents || !list.uri) throw new Error("Spotify's PlaylistAPI is not available in this client.");
      const uri = list.uri;
      res = await fetchAllPages((offset, limit) => getContents(uri, { limit, offset }));
    }
    return itemsOf(res).map(normalizeTrack).filter((t): t is LibraryTrack => t !== null);
  }

  async track(trackUri: string): Promise<LibraryTrack | null> {
    const id = /^spotify:track:([A-Za-z0-9]{22})$/.exec(trackUri)?.[1];
    const cosmos = (globalThis as { Spicetify?: { CosmosAsync?: { get(url: string): Promise<unknown> } } }).Spicetify?.CosmosAsync;
    if (!id || !cosmos) return null;
    try {
      return normalizeTrack(await cosmos.get(`https://api.spotify.com/v1/tracks/${id}`));
    } catch (e) {
      console.warn("[Spotify Mania] track lookup failed:", describeError(e));
      return null;
    }
  }

  async play(trackUri: string, contextUri?: string): Promise<void> {
    const player = (globalThis as { Spicetify?: { Player?: { playUri?: (u: string, c?: unknown, o?: unknown) => Promise<void> } } }).Spicetify?.Player;
    if (typeof player?.playUri !== "function") throw new Error("Spicetify.Player.playUri is not available.");
    await (contextUri ? player.playUri(contextUri, {}, { skipTo: { uri: trackUri } }) : player.playUri(trackUri));
  }
}
