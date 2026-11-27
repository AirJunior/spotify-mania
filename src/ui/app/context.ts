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
import type { RunResult } from "../game-screen.ts";
import type { BrowseState } from "../library-controls.ts";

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
  play(chart: Chart, practice: boolean, track?: RunTrack | null, external?: PlaybackSource | null): void;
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
  artUrl: null,
  durationMs: Math.max(...g.records.map((r) => r.chart.meta.durationMs)),
  charts: g.records,
  trackUri: g.trackId,
});

export const trackEntry = (t: LibraryTrack, charts: ChartRecord[]): Entry => ({
  key: t.uri,
  title: t.title,
  artists: t.artists,
  album: t.album,
  artUrl: t.artUrl,
  durationMs: t.durationMs,
  charts: charts.filter((r) => r.chart.meta.trackId === t.uri),
  trackUri: t.uri,
});

/** Album art, or a lettered sleeve when there is none. */
export function art(entry: Entry | null, className: string): HTMLElement {
  if (entry?.artUrl) return el("img", { className, src: entry.artUrl, alt: "", loading: "lazy", draggable: "false" });
  const letter = entry?.title[0] ?? "♪";
  return el("div", { className: `${className} is-sleeve`, "aria-hidden": "true" }, letter.toUpperCase());
}
