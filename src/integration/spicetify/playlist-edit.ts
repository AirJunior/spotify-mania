// Playlist editing through Spotify's own client APIs (Spicetify.Platform):
//   PlaylistAPI.getContents(uri)                 rows with their uid
//   PlaylistAPI.move(uri, [{uri, uid}], position) reorder rows
//   PlaylistAPI.add(uri, [trackUri…], position)   add tracks
//   PlaylistAPI.remove(uri, [{uri, uid}])         remove rows
//   RootlistAPI.createPlaylist(name, position)    → new playlist uri
// position: { before: "start" } | { after: "end" } | { before|after: { uri, uid } }.
// These were confirmed in the installed Spotify (1.2.x) bundle; each is still
// checked at runtime, and anything missing is reported instead of attempted.

import type { ArchTrack } from "../../architect/model.ts";
import { fetchAllPages, itemsOf } from "./library.ts";

type Row = { uri: string; uid: string };
type Pos = { before: "start" } | { after: "end" } | { before: Row } | { after: Row };

export interface PlaylistCaps {
  read: boolean;
  reorder: boolean;
  add: boolean;
  remove: boolean;
  create: boolean;
}

export interface PlaylistEditor {
  caps(): PlaylistCaps;
  /** Rows of a playlist, in order (with uids when Spotify provides them). */
  rows(playlistUri: string): Promise<ArchTrack[]>;
  move(playlistUri: string, row: Row, pos: Pos): Promise<void>;
  add(playlistUri: string, trackUris: string[]): Promise<void>;
  remove(playlistUri: string, rows: Row[]): Promise<void>;
  create(name: string): Promise<string>;
  /** Can the current user edit this playlist? null when unknown. */
  canEdit(playlistUri: string): Promise<boolean | null>;
}

// ---------- Pure planning ----------

/** Longest increasing subsequence (indexes into `a`), O(n log n). */
function lis(a: readonly number[]): Set<number> {
  const tails: number[] = [];
  const prev = new Array<number>(a.length).fill(-1);
  for (let i = 0; i < a.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[tails[mid]!]! < a[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  let k = tails[tails.length - 1] ?? -1;
  while (k >= 0) (keep.add(k), (k = prev[k]!));
  return keep;
}

/**
 * The fewest single-row moves that turn `current` into `target` (both lists
 * of row ids, same members): rows already in the longest correctly ordered run
 * stay; every other row moves right after its new predecessor (or to the start).
 */
export function planMoves(current: readonly string[], target: readonly string[]): { id: string; after: string | null }[] {
  const pos = new Map(current.map((id, i) => [id, i]));
  if (target.length !== current.length || target.some((id) => !pos.has(id))) throw new Error("The playlist changed; reload it before applying.");
  const seq = target.map((id) => pos.get(id)!);
  const stay = lis(seq);
  return target.flatMap((id, k) => (stay.has(k) ? [] : [{ id, after: k === 0 ? null : target[k - 1]! }]));
}

/** Applies `planMoves` to a local list (to check a plan without Spotify). */
export function simulateMoves(current: readonly string[], moves: readonly { id: string; after: string | null }[]): string[] {
  const list = current.slice();
  for (const m of moves) {
    list.splice(list.indexOf(m.id), 1);
    list.splice(m.after === null ? 0 : list.indexOf(m.after) + 1, 0, m.id);
  }
  return list;
}

/**
 * Reorders a playlist to `targetUids` with the fewest moves, then reads it back
 * to check. Resolves with the order Spotify now reports.
 */
export async function applyOrder(ed: PlaylistEditor, playlistUri: string, targetUids: readonly string[], onProgress?: (done: number, total: number) => void): Promise<{ moved: number; verified: boolean }> {
  const rows = await ed.rows(playlistUri);
  if (rows.some((r) => !r.uid)) throw new Error("Spotify didn't provide row ids for this playlist, so it can't be reordered safely.");
  const byUid = new Map(rows.map((r) => [r.uid!, r]));
  const moves = planMoves(rows.map((r) => r.uid!), targetUids);
  for (let k = 0; k < moves.length; k++) {
    const m = moves[k]!;
    const row = byUid.get(m.id)!;
    await ed.move(playlistUri, { uri: row.uri, uid: row.uid! }, m.after === null ? { before: "start" } : { after: { uri: byUid.get(m.after)!.uri, uid: m.after } });
    onProgress?.(k + 1, moves.length);
  }
  const now = (await ed.rows(playlistUri)).map((r) => r.uid);
  return { moved: moves.length, verified: now.length === targetUids.length && now.every((u, i) => u === targetUids[i]) };
}

// ---------- Spotify implementation ----------

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** One playlist row → ArchTrack (null for podcasts, local files and unavailable rows). */
export function rowToTrack(raw: unknown): ArchTrack | null {
  if (!isRec(raw)) return null;
  const t = isRec(raw["track"]) ? (raw["track"] as Rec) : isRec(raw["item"]) ? (raw["item"] as Rec) : raw;
  const uri = str(t["uri"]) || str(t["link"]);
  if (!uri.startsWith("spotify:track:")) return null;
  const artists = Array.isArray(t["artists"]) ? (t["artists"] as unknown[]).filter(isRec) : [];
  const album = isRec(t["album"]) ? (t["album"] as Rec) : {};
  const images = [album["images"], (album["coverArt"] as Rec | undefined)?.["sources"]].find(Array.isArray) as unknown[] | undefined;
  const img = images?.map((i) => (isRec(i) ? str(i["url"]) : "")).find(Boolean) ?? "";
  const dur = t["duration"];
  return {
    uri,
    uid: str(raw["uid"]) || str(t["uid"]) || null,
    title: str(t["name"]) || "Untitled",
    artists: artists.map((a) => str(a["name"])).filter(Boolean),
    artistUris: artists.map((a) => str(a["uri"])).filter(Boolean),
    album: str(album["name"]),
    albumUri: str(album["uri"]) || null,
    durationMs: typeof dur === "number" ? dur : isRec(dur) && typeof dur["milliseconds"] === "number" ? (dur["milliseconds"] as number) : 0,
    artUrl: img.startsWith("spotify:image:") ? `https://i.scdn.co/image/${img.slice(14)}` : img || null,
  };
}

type Api = Record<string, unknown>;
const platform = (): Api | null => ((globalThis as { Spicetify?: { Platform?: Api } }).Spicetify?.Platform as Api) ?? null;
const fn = (api: string, name: string) => {
  const a = platform()?.[api];
  return isRec(a) && typeof a[name] === "function" ? (a[name] as (...args: unknown[]) => Promise<unknown>).bind(a) : null;
};

export class SpotifyPlaylistEditor implements PlaylistEditor {
  caps(): PlaylistCaps {
    return { read: !!fn("PlaylistAPI", "getContents"), reorder: !!fn("PlaylistAPI", "move"), add: !!fn("PlaylistAPI", "add"), remove: !!fn("PlaylistAPI", "remove"), create: !!fn("RootlistAPI", "createPlaylist") };
  }
  async rows(playlistUri: string): Promise<ArchTrack[]> {
    const get = fn("PlaylistAPI", "getContents");
    if (!get) throw new Error("Spotify's PlaylistAPI isn't available in this client.");
    const raw = await fetchAllPages((offset, limit) => get(playlistUri, { offset, limit }));
    return raw.map(rowToTrack).filter((t): t is ArchTrack => t !== null);
  }
  async move(playlistUri: string, row: Row, pos: Pos): Promise<void> {
    const f = fn("PlaylistAPI", "move");
    if (!f) throw new Error("Reordering isn't available in this Spotify version.");
    await f(playlistUri, [row], pos);
  }
  async add(playlistUri: string, trackUris: string[]): Promise<void> {
    const f = fn("PlaylistAPI", "add");
    if (!f) throw new Error("Adding tracks isn't available in this Spotify version.");
    for (let i = 0; i < trackUris.length; i += 100) await f(playlistUri, trackUris.slice(i, i + 100), { after: "end" });
  }
  async remove(playlistUri: string, rows: Row[]): Promise<void> {
    const f = fn("PlaylistAPI", "remove");
    if (!f) throw new Error("Removing tracks isn't available in this Spotify version.");
    for (let i = 0; i < rows.length; i += 100) await f(playlistUri, rows.slice(i, i + 100));
  }
  async create(name: string): Promise<string> {
    const f = fn("RootlistAPI", "createPlaylist");
    if (!f) throw new Error("Creating playlists isn't available in this Spotify version.");
    const uri = await f(name, { before: "start" });
    if (typeof uri !== "string" || !uri.startsWith("spotify:playlist:")) throw new Error("Spotify didn't create the playlist.");
    return uri;
  }
  async canEdit(playlistUri: string): Promise<boolean | null> {
    const f = fn("PlaylistAPI", "getMetadata") ?? fn("PlaylistAPI", "getPlaylist");
    if (!f) return null;
    try {
      const m = (await f(playlistUri)) as Rec;
      const meta = isRec(m["metadata"]) ? (m["metadata"] as Rec) : m;
      const perms = isRec(meta["permissions"]) ? (meta["permissions"] as Rec) : null;
      if (perms && typeof perms["canEditItems"] === "boolean") return perms["canEditItems"] as boolean;
      if (typeof meta["isOwnedBySelf"] === "boolean") return meta["isOwnedBySelf"] as boolean;
      if (typeof meta["isCollaborative"] === "boolean" && meta["isCollaborative"]) return true;
      return null;
    } catch {
      return null;
    }
  }
}

void itemsOf;
