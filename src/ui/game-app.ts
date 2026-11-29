// Game app controller: owns settings, charts and navigation, and hands one
// AppContext to the screens (song select → game → results, charts, settings,
// diagnostics). Platform-neutral: Spotify data arrives through optional sources.
// Screens live in ./app/*.

import type { RhythmAnalysis } from "../analysis/rhythm.ts";
import { ChartLibrary } from "../charts/chart-library.ts";
import { openChartStore } from "../charts/chart-store.ts";
import { createTestCharts } from "../charts/test-chart.ts";
import { validateChart } from "../core/chart/chart.ts";
import { provideDiagnostics } from "../app/diagnostics.ts";
import { isTypingTarget, keyLabel } from "../input/keyboard.ts";
import type { LibrarySource, LibraryTrack } from "../integration/spicetify/library.ts";
import type { AudioAnalysisProbe, Check, LiveStats } from "../integration/spicetify/probe.ts";
import { HtmlAudioPlayback } from "../platform/html-audio-playback.ts";
import type { PlaybackSource } from "../platform/playback.ts";
import type { PreviewPlayer } from "../preview/preview-player.ts";
import { getSettings, putSettings, sanitizeSettings, type KeyValueStore, type Settings } from "../settings/settings.ts";
import { mountCharts } from "./app/charts-screen.ts";
import { mountAchievements } from "./app/achievements-screen.ts";
import { ensureProgress } from "./progress.ts";
import type { AppContext, RunExtras, RunTrack, SelectState, Source } from "./app/context.ts";
import { loadLocalPrefs } from "./app/context.ts";
import { mountDiagnostics } from "./app/diagnostics-screen.ts";
import { mountStudio } from "../customize/studio.ts";
import { mountResults } from "./app/results-screen.ts";
import { mountSelect } from "./app/select-screen.ts";
import { applyAppearance } from "./appearance.ts";
import { mountCalibration } from "./calibration-screen.ts";
import { el } from "./dom.ts";
import { mountGameScreen } from "./game-screen.ts";
import { browseState } from "./library-controls.ts";
import { mountSettingsScreen } from "./settings-screen.ts";

export { wheelSteps } from "./app/select-screen.ts";

export interface TrackInfo {
  title: string | null;
  artist: string | null;
  artUrl: string | null;
}

export interface NowPlayingSource {
  get(): TrackInfo | null;
  /** Returns an unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}

/** Platform checks for the Diagnostics screen (Spotify only). */
export interface EnvironmentProbe {
  checks(): Check[];
  live(onUpdate: (stats: LiveStats) => void): () => void;
  audioAnalysis(): Promise<AudioAnalysisProbe>;
}

export interface GameAppOptions {
  nowPlaying?: NowPlayingSource;
  library?: LibrarySource;
  preview?: PreviewPlayer;
  environment?: EnvironmentProbe;
  /** Live player for Spotify-synced runs (absent in standalone mode). */
  playback?: PlaybackSource;
  store?: KeyValueStore;
  /** Mounts time-synced lyrics during Spotify-synced runs. */
  lyrics?: (host: HTMLElement, source: PlaybackSource) => () => void;
  /** Notified whenever the visible screen changes (the shell hides its chrome during play). */
  onScreen?: (name: string) => void;
  /** Chart storage; defaults to IndexedDB (or memory) + the built-in charts. */
  chartLibrary?: ChartLibrary;
  /** Spotify analysis metadata for a track, mapped for the generator (Spotify only). */
  spotifyAnalysis?: (trackUri: string) => Promise<RhythmAnalysis | null>;
}

/** Screens the shell can open directly. */
export type AppScreen = "select" | "charts" | "achievements" | "settings" | "studio" | "diagnostics";

export interface GameAppController {
  dispose(): void;
  show(screen: AppScreen): void;
  /** Unmounts the current screen unless it's song select or results (kept so Play returns where you were). */
  release(): void;
  /** Opens song select on a list of tracks (search results, album, playlist…), focused on one. */
  openTrackList(name: string, tracks: LibraryTrack[], focusUri?: string, contextUri?: string): void;
  /** Opens song select on Local Charts, optionally focused on one chart (its song expanded, that difficulty chosen). */
  openLocalCharts(focusChartId?: string): void;
}

const LIB_PREFS = "spotify-mania:library-panel";

export function mountGameApp(root: HTMLElement, opts: GameAppOptions = {}): GameAppController {
  const initial = getSettings(opts.store);
  applyAppearance(root, initial);
  const charts = createTestCharts();
  const chartLib = opts.chartLibrary ?? new ChartLibrary(openChartStore(), charts);
  /** Local audio files chosen this session, by chart trackId (never stored). */
  const sessionAudio = new Map<string, File>();
  let activeAudio: HtmlAudioPlayback | null = null;
  let screenName = "select";
  let disposeScreen: (() => void) | null = null;
  const host = el("div", { className: "smania-app" });
  root.replaceChildren(host);

  const testSource: Source = { id: "test", name: "Local charts", list: null };
  const sel: SelectState = {
    diffChoice: new Map(),
    testSource,
    current: testSource,
    selectedKey: "synthetic:test-chart",
    filter: "",
    trackCache: new Map(),
    libItems: null,
    libError: null,
    libLoading: null,
    lib: browseState(LIB_PREFS, { filter: "all", sort: "recents", view: "list" }),
    local: loadLocalPrefs(),
    localSong: null,
  };

  function show(mount: (container: HTMLElement) => () => void, name: string): void {
    opts.preview?.stop();
    screenName = name;
    opts.onScreen?.(screenName);
    disposeScreen?.();
    const container = el("div", { className: "smania-screen is-enter" });
    host.replaceChildren(container);
    disposeScreen = mount(container);
    requestAnimationFrame(() => container.classList.remove("is-enter"));
  }

  let lastRun: AppContext["lastRun"] = null;
  const ctx: AppContext = {
    opts,
    get settings() {
      return getSettings(opts.store);
    },
    setSettings(next: Settings) {
      putSettings(next, opts.store);
      applyAppearance(root, next);
      if (next.hoverPreviews === "off") opts.preview?.stop();
    },
    chartLib,
    charts,
    chartRecords: [],
    refreshCharts: async () => (ctx.chartRecords = await chartLib.all()),
    keys(map) {
      const handler = (e: KeyboardEvent) => {
        if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
        const fn = map[e.code];
        if (fn) fn(e);
      };
      window.addEventListener("keydown", handler);
      return () => window.removeEventListener("keydown", handler);
    },
    play(chart, practice, track: RunTrack | null = null, external: PlaybackSource | null = null, run?: RunExtras) {
      const source = external ?? (track ? (opts.playback ?? null) : null);
      lastRun = { chart, practice, track, external };
      show(
        (c) =>
          mountGameScreen(c, {
            chart,
            settings: ctx.settings,
            practice,
            ...(track && source ? { spotify: { source, track } } : {}),
            onFinish: run?.onFinish ?? ((r) => ctx.go.results(r)),
            onQuit: run?.onQuit ?? (() => ctx.go.select()),
            onStudio: () => ctx.go.studio(),
            onRetry: () => ctx.play(chart, practice, track, external, run),
            ...(run?.marathon ? { marathon: run.marathon } : {}),
            audioFile: external && chart.meta.trackId ? (sessionAudio.get(chart.meta.trackId) ?? null) : null,
            ...(opts.spotifyAnalysis ? { spotifyAnalysis: opts.spotifyAnalysis } : {}),
            ...(run?.onEndMarathon ? { onEndMarathon: run.onEndMarathon } : {}),
            ...(opts.lyrics ? { mountLyrics: opts.lyrics } : {}),
            onSettingsChange: (patch) => ctx.setSettings(sanitizeSettings({ ...ctx.settings, ...patch })),
          }),
        "game",
      );
    },
    playChart(chart, practice, onNeedsAudio, contextUri) {
      const tid = chart.meta.trackId;
      if (!practice && tid?.startsWith("spotify:track:") && opts.playback) {
        ctx.play(chart, false, { uri: tid, title: chart.meta.title, artists: chart.meta.artist, ...(contextUri ? { contextUri } : {}) });
      } else if (!practice && chart.meta.source === "audio-file" && tid) {
        const file = sessionAudio.get(tid);
        if (!file) return onNeedsAudio(`Choose the audio file for “${chart.meta.title}” (${chart.meta.audio?.name ?? "original file"}).`);
        activeAudio?.dispose();
        activeAudio = new HtmlAudioPlayback(file, { uri: tid, title: chart.meta.title, artists: chart.meta.artist, album: chart.meta.album ?? null, artUrl: null, durationMs: chart.meta.durationMs, isLocal: true });
        ctx.play(chart, false, { uri: tid, title: chart.meta.title, artists: chart.meta.artist }, activeAudio);
      } else ctx.play(chart, practice);
    },
    async supplyAudioAndPlay(chart, note) {
      const file = await ctx.pickFile("audio/*");
      if (!file || !chart.meta.trackId) return;
      const expected = chart.meta.audio;
      if (expected && (expected.name !== file.name || expected.size !== file.size)) {
        note(`Note: this chart was made for “${expected.name}”; you chose “${file.name}”. Timing may not match.`);
      }
      sessionAudio.set(chart.meta.trackId, file);
      ctx.playChart(chart, false, note);
    },
    pickFile: (accept) =>
      new Promise((resolve) => {
        const input = el("input", { type: "file", accept });
        input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
        input.addEventListener("cancel", () => resolve(null), { once: true });
        input.click();
      }),
    sessionAudio,
    showScreen: (name, mount) => show(mount, name),
    get lastRun() {
      return lastRun;
    },
    go: {
      select: () => show((c) => mountSelect(ctx, c), "select"),
      results: (r) => show((c) => mountResults(ctx, c, r), "results"),
      charts: () => show((c) => mountCharts(ctx, c), "charts"),
      achievements: () => show((c) => mountAchievements(ctx, c), "achievements"),
      settings: () =>
        show(
          (c) =>
            mountSettingsScreen(c, {
              get: () => ctx.settings,
              set: ctx.setSettings,
              hasHoverPreviews: !!opts.preview,
              onDone: () => ctx.go.select(),
              onCalibrate: () => ctx.go.calibration(),
              onStudio: () => ctx.go.studio(),
              keys: ctx.keys,
            }),
          "settings",
        ),
      calibration: () => show((c) => mountCalibration(c, { get: () => ctx.settings, set: ctx.setSettings, onDone: () => ctx.go.settings(), keys: ctx.keys }), "calibration"),
      studio: () => show((c) => mountStudio(ctx, c), "studio"),
      diagnostics: () => show((c) => mountDiagnostics(ctx, c), "diagnostics"),
    },
    sel,
  };
  void ctx.refreshCharts();
  ensureProgress(ctx.settings); // first start: build progress from past plays, keep cosmetics in use unlocked

  const unprovideApp = provideDiagnostics("Application", () => {
    const s = ctx.settings;
    const recs = ctx.chartRecords;
    return [
      { label: "Screen", value: screenName },
      { label: "Platform", value: opts.library ? "Spotify (Spicetify custom app)" : "Standalone browser" },
      { label: "Settings", value: `scroll ${s.scrollSpeed} · lanes ${s.laneWidth}px · effects ${s.effects} · keys ${s.bindings.map(keyLabel).join(" ")}` },
      {
        label: "Charts",
        value: `${recs.length} total · ${recs.filter((r) => r.kind === "generated").length} generated · ${recs.filter((r) => r.kind === "authored").length} authored · storage ${chartLib.store.kind}${chartLib.store.kind === "memory" ? " (not persisted)" : ""}`,
        status: recs.every((r) => validateChart(r.chart).length === 0) ? "ok" : "fail",
      },
      { label: "Song list", value: `${sel.current.name}${sel.trackCache.has(sel.current.id) ? ` · ${sel.trackCache.get(sel.current.id)!.length} tracks` : ""}` },
      {
        label: "Library",
        value: !opts.library ? "Unavailable outside Spotify" : sel.libError ? `Error: ${sel.libError}` : sel.libItems ? `${sel.libItems.length} items loaded` : "Not loaded yet",
        status: !opts.library ? "warn" : sel.libError ? "fail" : sel.libItems ? "ok" : "warn",
      },
      {
        label: "Hover previews",
        value: !opts.preview ? "Unavailable outside Spotify" : `${s.hoverPreviews} · ${opts.preview.status} · started ${opts.preview.stats.started}, unavailable ${opts.preview.stats.unavailable}, errors ${opts.preview.stats.errors}${opts.preview.lastDetail ? ` · ${opts.preview.lastDetail}` : ""}`,
        status: !opts.preview ? "warn" : opts.preview.status === "error" ? "fail" : "ok",
      },
    ];
  });

  ctx.go.select();
  const screens: Record<AppScreen, () => void> = { select: ctx.go.select, charts: ctx.go.charts, achievements: ctx.go.achievements, settings: ctx.go.settings, studio: ctx.go.studio, diagnostics: ctx.go.diagnostics };
  /** Frees a hidden screen (Studio previews, settings preview, charts…) while a shell page is showing. */
  function release(): void {
    if (screenName === "select" || screenName === "results" || screenName === "none") return;
    disposeScreen?.();
    disposeScreen = null;
    host.replaceChildren();
    screenName = "none";
    opts.onScreen?.(screenName);
  }
  return {
    release,
    show: (screen) => screens[screen](),
    openTrackList: (name, tracks, focusUri, contextUri) => {
      const id = `list:${name}:${tracks.length}:${tracks[0]?.uri ?? ""}`;
      sel.current = { id, name, list: null, preset: tracks, ...(contextUri ? { contextUri } : {}) };
      sel.selectedKey = focusUri ?? tracks[0]?.uri ?? null;
      sel.filter = "";
      ctx.go.select();
    },
    openLocalCharts: (focusChartId) => {
      sel.current = testSource;
      sel.filter = "";
      void (async () => {
        const rec = focusChartId ? (await ctx.refreshCharts()).find((r) => r.chart.id === focusChartId) : null;
        if (rec) {
          // The Local Charts song key (chart-library groupBySong): track id, or title|artist.
          const m = rec.chart.meta;
          const songKey = m.trackId ?? `untracked:${m.title.toLowerCase()}|${m.artist.toLowerCase()}`;
          sel.diffChoice.set(songKey, rec.chart.id!);
          sel.selectedKey = songKey;
          sel.localSong = null;
        }
        ctx.go.select();
      })();
    },
    dispose: () => {
      activeAudio?.dispose();
      unprovideApp();
      disposeScreen?.();
      disposeScreen = null;
      root.replaceChildren();
    },
  };
}
