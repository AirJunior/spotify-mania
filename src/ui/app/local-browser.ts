// Local Charts browser model: songs (with their difficulties) grouped into
// optional folders, sorted and filtered. Pure: the song select screen renders
// the rows this returns. Inspired by rhythm-game song selection (songs expand
// into difficulties when selected), not a copy of any game's layout.

import { KIND_LABELS, type ChartKind, type ChartRecord, type SongGroup } from "../../charts/chart-library.ts";
import { chartStars } from "../../charts/rating.ts";
import type { BestRecord } from "../best-scores.ts";

export type LocalSort = "title" | "artist" | "stars" | "added" | "played";
export type LocalGroup = "none" | "artist" | "source" | "stars";
export type StarFilter = "any" | "0-2" | "2-3.5" | "3.5-5" | "5+";

export interface LocalBrowseState {
  sort: LocalSort;
  group: LocalGroup;
  kind: "all" | ChartKind;
  stars: StarFilter;
  /** Collapsed folder keys. */
  collapsed: Set<string>;
}

export const SORT_LABELS: Record<LocalSort, string> = { title: "Title", artist: "Artist", stars: "Difficulty", added: "Recently added", played: "Recently played" };
export const GROUP_LABELS: Record<LocalGroup, string> = { none: "No folders", artist: "By artist", source: "By source", stars: "By difficulty" };
export const STAR_LABELS: Record<StarFilter, string> = { any: "Any ★", "0-2": "★ < 2", "2-3.5": "★ 2–3.5", "3.5-5": "★ 3.5–5", "5+": "★ 5+" };

export interface SongItem {
  key: string;
  /** Folder this appearance belongs to ("" without folders). A song can appear in several difficulty folders. */
  folder: string;
  group: SongGroup;
  /** Difficulties shown (after filters), easiest first. */
  records: ChartRecord[];
}

export type Row =
  | { kind: "folder"; key: string; label: string; count: number; open: boolean }
  | { kind: "song"; key: string; song: SongItem }
  | { kind: "diff"; key: string; song: SongItem; record: ChartRecord };

const sourceOf = (g: SongGroup): string =>
  g.trackId?.startsWith("spotify:") ? "Spotify songs" : g.trackId?.startsWith("file:") ? "Audio files" : g.records.some((r) => r.kind === "built-in") ? "Built-in" : "Imported";

const bandOf = (s: number): StarFilter => (s < 2 ? "0-2" : s < 3.5 ? "2-3.5" : s < 5 ? "3.5-5" : "5+");
const BAND_ORDER: StarFilter[] = ["0-2", "2-3.5", "3.5-5", "5+"];

export const songStars = (records: ChartRecord[]) => records.map((r) => chartStars(r.chart));

/** Songs → filtered, sorted, foldered rows. `selectedSong` (song key + folder) is expanded into its difficulties. */
export function buildRows(groups: SongGroup[], st: LocalBrowseState, opts: { query: string; selectedSong: string | null; best: (r: ChartRecord) => BestRecord | null }): Row[] {
  const q = opts.query.trim().toLowerCase();
  const songs: SongItem[] = [];
  for (const g of groups) {
    const textHit = !q || `${g.title} ${g.artist}`.toLowerCase().includes(q);
    let recs = g.records.filter((r) => (st.kind === "all" || r.kind === st.kind) && (st.stars === "any" || bandOf(chartStars(r.chart)) === st.stars));
    // A search can also match a difficulty name ("expert", "hard").
    if (!textHit) recs = recs.filter((r) => r.chart.meta.difficulty.toLowerCase().includes(q));
    if (!recs.length) continue;
    recs = [...recs].sort((a, b) => chartStars(a.chart) - chartStars(b.chart));
    if (st.group === "stars") {
      for (const band of BAND_ORDER) {
        const inBand = recs.filter((r) => bandOf(chartStars(r.chart)) === band);
        if (inBand.length) songs.push({ key: g.key, folder: band, group: g, records: inBand });
      }
    } else {
      songs.push({ key: g.key, folder: st.group === "artist" ? g.artist || "Unknown artist" : st.group === "source" ? sourceOf(g) : "", group: g, records: recs });
    }
  }
  const maxStars = (s: SongItem) => Math.max(...s.records.map((r) => chartStars(r.chart)));
  const added = (s: SongItem) => Math.max(0, ...s.records.map((r) => r.addedAt ?? 0));
  const played = (s: SongItem) => Math.max(0, ...s.records.map((r) => opts.best(r)?.lastPlayed ?? 0));
  const byTitle = (a: SongItem, b: SongItem) => a.group.title.localeCompare(b.group.title) || a.group.artist.localeCompare(b.group.artist);
  const cmp: Record<LocalSort, (a: SongItem, b: SongItem) => number> = {
    title: byTitle,
    artist: (a, b) => a.group.artist.localeCompare(b.group.artist) || byTitle(a, b),
    stars: (a, b) => maxStars(a) - maxStars(b) || byTitle(a, b),
    added: (a, b) => added(b) - added(a) || byTitle(a, b),
    played: (a, b) => played(b) - played(a) || byTitle(a, b),
  };
  songs.sort(cmp[st.sort]);

  const rows: Row[] = [];
  const pushSong = (s: SongItem) => {
    const key = `${s.folder}::${s.key}`;
    rows.push({ kind: "song", key: `s:${key}`, song: s });
    if (opts.selectedSong === key) for (const r of s.records) rows.push({ kind: "diff", key: `d:${key}:${r.chart.id}`, song: s, record: r });
  };
  if (st.group === "none") {
    songs.forEach(pushSong);
    return rows;
  }
  const folders = new Map<string, SongItem[]>();
  for (const s of songs) (folders.get(s.folder) ?? folders.set(s.folder, []).get(s.folder)!).push(s);
  const names = [...folders.keys()];
  if (st.group === "stars") names.sort((a, b) => BAND_ORDER.indexOf(a as StarFilter) - BAND_ORDER.indexOf(b as StarFilter));
  else names.sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    const list = folders.get(name)!;
    const fkey = `${st.group}:${name}`;
    const open = !st.collapsed.has(fkey) || !!q; // a search opens every folder
    rows.push({ kind: "folder", key: `f:${fkey}`, label: st.group === "stars" ? STAR_LABELS[name as StarFilter] : name, count: list.length, open });
    if (open) list.forEach(pushSong);
  }
  return rows;
}

/** The key that identifies a song row's appearance (folder + song), as used for `selectedSong`. */
export const songRowKey = (s: SongItem) => `${s.folder}::${s.key}`;

export function kindSummary(records: ChartRecord[]): string {
  return [...new Set(records.map((r) => KIND_LABELS[r.kind]))].join(", ");
}
