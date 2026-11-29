// What the game app's screens share: services, settings, navigation and the
// song-select state that survives leaving and re-entering song select.
// The controller in ../game-app.ts owns one AppContext; each screen module
// receives it instead of closing over the controller's variables.

import { KIND_LABELS, type ChartLibrary, type ChartRecord, type SongGroup } from "../../charts/chart-library.ts";
import type { Chart } from "../../core/chart/chart.ts";
import type { LibraryItem, LibraryList, LibraryTrack } from "../../integration/spicetify/library.ts";
import type { PlaybackSource } from "../../platform/playback.ts";
import type { Settings } from "../../settings/settings.ts";
import { el } from "../dom.ts";
import type { GameAppOptions } from "../game-app.ts";
import type { MarathonHud, RunResult } from "../game-screen.ts";
import type { BrowseState } from "../library-controls.ts";
import type { LocalBrowseState } from "./local-browser.ts";
import { artFor, rememberArt } from "../art-cache.ts";

/** One row on the song wheel: a song with zero or more charts (difficulties). */
export interface Entry {
  key: string;
  title: string;
  artists: string;
  album: string;
  artUrl: string | null;
  durationMs: number;
  charts: ChartRecord[];
  trackUri: string | null;
}

/** A song list shown on the wheel (local charts, a playlist, search results…). */
export type Source = { id: string; name: string; list: LibraryList | null; preset?: LibraryTrack[]; /** Spotify context (playlist/album/Liked Songs) to play tracks in. */ contextUri?: string };

/** Overrides for one run (the marathon drives its own flow between songs). */
export interface RunExtras {
  marathon?: MarathonHud;
  onFinish?: (r: RunResult) => void;
  onQuit?: () => void;
  onEndMarathon?: () => void;
}

export type RunTrack = { uri: string; title: string; artists: string; /** Play inside this Spotify context (playlist/album). */ contextUri?: string | undefined };

/** Song-select state kept across screens (returning from a run lands where you were). */
export interface SelectState {
  /** Chosen difficulty (chart id) per song key. */
  diffChoice: Map<string, string>;
  testSource: Source;
  current: Source;
  selectedKey: string | null;
  filter: string;
  trackCache: Map<string, Entry[]>;
  // Library panel.
  libItems: LibraryItem[] | null;
  libError: string | null;
  libLoading: Promise<void> | null;
  /** Filter, sort, view (remembered) and search. */
  lib: BrowseState;
  /** Local Charts browser: sort, folders, filters (remembered). */
  local: LocalBrowseState;
  /** Expanded song in Local Charts (folder + song key), or null. */
  localSong: string | null;
}

export interface AppContext {
  readonly opts: GameAppOptions;
  /** Current settings (shared live copy); change through setSettings. */
  readonly settings: Settings;
  setSettings(next: Settings): void;
  readonly chartLib: ChartLibrary;
  /** Built-in charts (test pattern etc.). */
  readonly charts: Chart[];
  /** Latest snapshot of every chart; updated by refreshCharts. */
  chartRecords: ChartRecord[];
  refreshCharts(): Promise<ChartRecord[]>;
  /** Window keydown shortcuts (ignored while typing); returns a remover. */
  keys(map: Record<string, (e: KeyboardEvent) => void>): () => void;
  /** Starts a run (Spotify-synced when a track is given). */
  play(chart: Chart, practice: boolean, track?: RunTrack | null, external?: PlaybackSource | null, run?: RunExtras): void;
  /** Shows a screen the app doesn't name (marathon screens). */
  showScreen(name: string, mount: (container: HTMLElement) => () => void): void;
  /** Plays a chart the right way for its song: Spotify sync, local audio file, or simulated. */
  playChart(chart: Chart, practice: boolean, onNeedsAudio: (msg: string) => void, contextUri?: string): void;
  /** Lets the user supply the audio file for an audio-file chart, then plays it. */
  supplyAudioAndPlay(chart: Chart, note: (msg: string) => void): Promise<void>;
  pickFile(accept: string): Promise<File | null>;
  /** Local audio files chosen this session, by chart trackId (never stored). */
  readonly sessionAudio: Map<string, File>;
  /** The last run started (for Retry with the same source). */
  readonly lastRun: { chart: Chart; practice: boolean; track: RunTrack | null; external: PlaybackSource | null } | null;
  readonly go: {
    select(): void;
    results(r: RunResult): void;
    charts(): void;
    achievements(): void;
    settings(): void;
    calibration(): void;
    studio(): void;
    diagnostics(): void;
  };
  readonly sel: SelectState;
}

export const groupEntry = (g: SongGroup): Entry => ({
  key: g.key,
  title: g.title,
  artists: g.artist,
  album: `${g.records.length} chart${g.records.length === 1 ? "" : "s"} · ${[...new Set(g.records.map((r) => KIND_LABELS[r.kind]))].join(", ")}`,
  artUrl: artFor(g.trackId),
  durationMs: Math.max(...g.records.map((r) => r.chart.meta.durationMs)),
  charts: g.records,
  trackUri: g.trackId,
});

/**
 * Charts of one track. The library's record list is indexed by track once (per
 * list: changes replace the list), so long playlists don't scan every chart per song.
 */
const byTrack = new WeakMap<ChartRecord[], Map<string, ChartRecord[]>>();
export function chartsFor(records: ChartRecord[], trackUri: string | null): ChartRecord[] {
  if (!trackUri) return [];
  let m = byTrack.get(records);
  if (!m) {
    m = new Map();
    for (const r of records) {
      const k = r.chart.meta.trackId;
      if (!k) continue;
      const l = m.get(k);
      if (l) l.push(r);
      else m.set(k, [r]);
    }
    byTrack.set(records, m);
  }
  return (m.get(trackUri) ?? []).slice();
}

export const trackEntry = (t: LibraryTrack, charts: ChartRecord[]): Entry => (rememberArt(t.uri, t.artUrl), {
  key: t.uri,
  title: t.title,
  artists: t.artists,
  album: t.album,
  artUrl: t.artUrl ?? artFor(t.uri),
  durationMs: t.durationMs,
  charts: chartsFor(charts, t.uri),
  trackUri: t.uri,
});

export const LOCAL_PREFS = "spotify-mania:local-browser";

/** Local Charts browser preferences, validated (bad or missing values fall back). */
export function loadLocalPrefs(): LocalBrowseState {
  let r: Record<string, unknown> = {};
  try {
    r = (JSON.parse(globalThis.localStorage?.getItem(LOCAL_PREFS) ?? "{}") as Record<string, unknown>) ?? {};
  } catch {
    /* defaults */
  }
  const one = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    sort: one(r["sort"], ["title", "artist", "stars", "added", "played"] as const, "title"),
    group: one(r["group"], ["none", "artist", "source", "stars"] as const, "none"),
    kind: one(r["kind"], ["all", "built-in", "generated", "authored"] as const, "all"),
    stars: one(r["stars"], ["any", "0-2", "2-3.5", "3.5-5", "5+"] as const, "any"),
    collapsed: new Set(Array.isArray(r["collapsed"]) ? (r["collapsed"] as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 500) : []),
  };
}

export function saveLocalPrefs(st: LocalBrowseState): void {
  try {
    globalThis.localStorage?.setItem(LOCAL_PREFS, JSON.stringify({ ...st, collapsed: [...st.collapsed] }));
  } catch {
    /* not persisted */
  }
}

/** Album art, or a lettered sleeve when there is none. */
export function art(entry: Entry | null, className: string): HTMLElement {
  if (entry?.artUrl) return el("img", { className, src: entry.artUrl, alt: "", loading: "lazy", draggable: "false" });
  const letter = entry?.title[0] ?? "♪";
  return el("div", { className: `${className} is-sleeve`, "aria-hidden": "true" }, letter.toUpperCase());
}
