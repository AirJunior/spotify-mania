// Playlist Architect storage (localStorage, this computer only):
// - arrangement presets (mode, curve, smoothness, weights, constraint toggles);
// - order snapshots taken before every change to a Spotify playlist (last 5 per playlist);
// - a cache of per-track analysis summaries, so a playlist isn't re-analysed every visit.

import type { TrackSummary } from "../integration/spicetify/spotify-analysis.ts";
import type { CurvePoint } from "./curves.ts";
import type { Mode, Weights } from "./optimize.ts";

type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const kv = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
function load<T>(key: string, fallback: T, store: KV | null = kv()): T {
  try {
    const v = JSON.parse(store?.getItem(key) ?? "null") as T | null;
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown, store: KV | null = kv()): boolean {
  try {
    store?.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

// ---------- Presets ----------

export interface ArrangePreset {
  name: string;
  mode: Mode;
  curve: CurvePoint[];
  smoothness: number;
  weights: Weights;
  avoidRepeatArtists: boolean;
  preserveAlbums: boolean;
}
const PRESETS = "spotify-mania:architect-presets";

export function listArrangePresets(store?: KV | null): ArrangePreset[] {
  const v = load<unknown>(PRESETS, [], store);
  return Array.isArray(v) ? (v.filter((p) => p && typeof p === "object" && typeof (p as ArrangePreset).name === "string" && Array.isArray((p as ArrangePreset).curve)) as ArrangePreset[]) : [];
}
export function saveArrangePreset(p: ArrangePreset, store?: KV | null): void {
  const all = listArrangePresets(store).filter((x) => x.name !== p.name);
  save(PRESETS, [p, ...all].slice(0, 30), store);
}
export function deleteArrangePreset(name: string, store?: KV | null): void {
  save(PRESETS, listArrangePresets(store).filter((x) => x.name !== name), store);
}

// ---------- Snapshots ----------

export interface OrderSnapshot {
  at: number;
  /** Why it was taken ("Before reordering", "Before removing duplicates"). */
  reason: string;
  /** Row uids in order (and uris, to match rows if uids changed). */
  uids: string[];
  uris: string[];
}
const SNAPS = "spotify-mania:architect-snapshots";

export function snapshotsFor(playlistUri: string, store?: KV | null): OrderSnapshot[] {
  const all = load<Record<string, OrderSnapshot[]>>(SNAPS, {}, store);
  return Array.isArray(all[playlistUri]) ? all[playlistUri]! : [];
}
export function addSnapshot(playlistUri: string, snap: OrderSnapshot, store?: KV | null): void {
  const all = load<Record<string, OrderSnapshot[]>>(SNAPS, {}, store);
  all[playlistUri] = [snap, ...(all[playlistUri] ?? [])].slice(0, 5);
  // Keep at most 30 playlists' history.
  const keys = Object.keys(all).sort((a, b) => (all[b]![0]?.at ?? 0) - (all[a]![0]?.at ?? 0));
  for (const k of keys.slice(30)) delete all[k];
  save(SNAPS, all, store);
}

// ---------- Analysis summary cache ----------

const SUMMARIES = "spotify-mania:track-summaries";
const MAX_SUMMARIES = 4000;
let mem: Record<string, TrackSummary | 0> | null = null;

/** Cached summary: the summary, 0 when Spotify had none, undefined when never fetched. */
export function cachedSummary(uri: string, store?: KV | null): TrackSummary | 0 | undefined {
  mem ??= load<Record<string, TrackSummary | 0>>(SUMMARIES, {}, store);
  return mem[uri];
}
export function cacheSummaries(entries: Record<string, TrackSummary | 0>, store?: KV | null): void {
  mem ??= load<Record<string, TrackSummary | 0>>(SUMMARIES, {}, store);
  Object.assign(mem, entries);
  const keys = Object.keys(mem);
  if (keys.length > MAX_SUMMARIES) for (const k of keys.slice(0, keys.length - MAX_SUMMARIES)) delete mem[k];
  if (!save(SUMMARIES, mem, store)) {
    // Storage full: keep the newest half.
    for (const k of Object.keys(mem).slice(0, Math.floor(Object.keys(mem).length / 2))) delete mem[k];
    save(SUMMARIES, mem, store);
  }
}
/** Tests: forget the in-memory copy. */
export function resetSummaryMemory(): void {
  mem = null;
}
