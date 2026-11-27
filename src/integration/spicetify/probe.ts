// Runtime compatibility probe. Phase 1 uses it to confirm, inside the user's
// actual Spotify client, which Spicetify APIs the game can rely on.
// Every access is guarded: nothing here assumes an API exists.

import {
  describeError,
  extrapolatePosition,
  intervalStats,
  spotifyImageToUrl,
  summarizeAudioAnalysis,
  type AudioAnalysisSummary,
  type IntervalStats,
} from "./probe-analysis.ts";

export type CheckStatus = "ok" | "warn" | "fail";

export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

function sp(): typeof Spicetify | undefined {
  return (globalThis as { Spicetify?: typeof Spicetify }).Spicetify;
}

function check(id: string, label: string, ok: boolean, detail: string, failStatus: CheckStatus = "fail"): Check {
  return { id, label, status: ok ? "ok" : failStatus, detail };
}

function hasFn(obj: unknown, name: string): boolean {
  return !!obj && typeof (obj as Record<string, unknown>)[name] === "function";
}

/** Checks that only need to look at what is defined. Cheap and synchronous. */
export function staticChecks(): Check[] {
  const S = sp();
  const checks: Check[] = [];
  checks.push(check("spicetify", "Spicetify global", !!S, S ? `Spicetify ${S.Config?.version ?? "(version unknown)"}` : "window.Spicetify is missing"));
  if (!S) return checks;

  const P = S.Player;
  const playerFns = ["addEventListener", "removeEventListener", "getProgress", "getDuration", "isPlaying", "play", "pause", "seek"];
  const missing = playerFns.filter((f) => !hasFn(P, f));
  checks.push(check("player", "Player API", missing.length === 0, missing.length ? `Missing: ${missing.join(", ")}` : playerFns.join(", ")));

  const state = (P as { origin?: { _state?: unknown } } | undefined)?.origin?._state;
  checks.push(check("player-state", "Internal player state (origin._state)", !!state, state ? "Present: anchors can be read directly" : "Missing: would fall back to getProgress()", "warn"));

  checks.push(check("cosmos", "CosmosAsync", hasFn(S.CosmosAsync, "get"), "Needed for getAudioData()", "warn"));
  checks.push(check("audio-data-fn", "getAudioData()", typeof S.getAudioData === "function", "Function presence only. Use the test button for the endpoint.", "warn"));
  checks.push(check("color-extractor", "colorExtractor()", typeof (S as { colorExtractor?: unknown }).colorExtractor === "function", "Album-art accent colours", "warn"));
  checks.push(check("react", "React / ReactDOM", !!S.React && !!S.ReactDOM, `React ${(S.React as { version?: string } | undefined)?.version ?? "?"}`));
  checks.push(check("local-storage", "Spicetify.LocalStorage", hasFn(S.LocalStorage, "get") && hasFn(S.LocalStorage, "set"), "Settings persistence"));
  checks.push(check("notify", "showNotification()", typeof S.showNotification === "function", "Toast messages", "warn"));

  const platform = S.Platform as Record<string, unknown> | undefined;
  const version = (platform?.["PlatformData"] as Record<string, unknown> | undefined)?.["client_version_triple"]
    ?? (platform?.["version"] as string | undefined);
  checks.push(check("platform", "Spicetify.Platform", !!platform, platform ? `Client ${String(version ?? "version unknown")}` : "Missing", "warn"));
  const connect = platform?.["ConnectAPI"] as Record<string, unknown> | undefined;
  checks.push(check("connect", "Platform.ConnectAPI", !!connect, connect ? "Present: can detect playback on another device" : "Missing: cannot detect remote playback", "warn"));
  checks.push(check("history", "Platform.History", hasFn(platform?.["History"], "push"), "In-app navigation", "warn"));

  // Browser features the engine depends on.
  const canvas = document.createElement("canvas");
  checks.push(check("canvas2d", "Canvas 2D", !!canvas.getContext("2d"), "Playfield renderer"));
  checks.push(check("perf-now", "performance.now()", typeof performance?.now === "function", "High-resolution clock"));
  checks.push(check("resize-observer", "ResizeObserver", typeof ResizeObserver === "function", "Responsive canvas"));
  checks.push(check("indexeddb", "IndexedDB", typeof indexedDB !== "undefined", "Chart storage (larger than LocalStorage)", "warn"));
  checks.push(check("audio-context", "Web Audio (AudioContext)", typeof AudioContext === "function", "Hit sounds, user-file analysis", "warn"));
  checks.push(check("worker", "Web Workers", typeof Worker === "function", "Off-thread chart generation", "warn"));
  checks.push(check("offscreen", "OffscreenCanvas", typeof OffscreenCanvas === "function", "Sprite pre-rendering", "warn"));
  return checks;
}

export interface TrackSnapshot {
  uri: string | null;
  name: string | null;
  artists: string | null;
  album: string | null;
  imageUrl: string | null;
  durationMs: number | null;
  isLocal: boolean | null;
  mediaType: string | null;
  isPaused: boolean | null;
  isBuffering: boolean | null;
  speed: number | null;
}

/** Current track metadata, tolerant of any missing field. */
export function trackSnapshot(): TrackSnapshot {
  const data = sp()?.Player?.data as Partial<Spicetify.PlayerState> | undefined;
  const item = data?.item as Partial<Spicetify.PlayerTrack> | undefined;
  const meta = (item?.metadata ?? {}) as Partial<Record<string, string>>;
  const artists = item?.artists?.map((a) => a.name).filter(Boolean).join(", ") || meta["artist_name"] || null;
  return {
    uri: item?.uri ?? null,
    name: item?.name ?? meta["title"] ?? null,
    artists,
    album: (item?.album as { name?: string } | undefined)?.name ?? meta["album_title"] ?? null,
    imageUrl:
      spotifyImageToUrl(meta["image_xlarge_url"]) ??
      spotifyImageToUrl(meta["image_large_url"]) ??
      spotifyImageToUrl(meta["image_url"]) ??
      spotifyImageToUrl(item?.images?.[0]?.url),
    durationMs: data?.duration ?? item?.duration?.milliseconds ?? null,
    isLocal: item?.isLocal ?? null,
    mediaType: item?.mediaType ?? null,
    isPaused: data?.isPaused ?? null,
    isBuffering: data?.isBuffering ?? null,
    speed: data?.speed ?? null,
  };
}

export interface LiveStats {
  onprogress: IntervalStats | null;
  frames: IntervalStats | null;
  songchangeCount: number;
  playpauseCount: number;
  /** getProgress() minus our own extrapolation from origin._state, in ms. */
  extrapolationDeltaMs: number | null;
  /** Wall-clock age of Spotify's position anchor, in ms. */
  anchorAgeMs: number | null;
  lastKey: { code: string; key: string; repeat: boolean; type: string; latencyMs: number } | null;
}

const WINDOW = 120;

/**
 * Subscribes to Player events, rAF and keyboard input, and reports rolling
 * stats. Returns a disposer that removes every listener it added.
 */
export function startLiveMonitor(onUpdate: (stats: LiveStats) => void): () => void {
  const S = sp();
  const progressTimes: number[] = [];
  const frameTimes: number[] = [];
  const stats: LiveStats = {
    onprogress: null,
    frames: null,
    songchangeCount: 0,
    playpauseCount: 0,
    extrapolationDeltaMs: null,
    anchorAgeMs: null,
    lastKey: null,
  };
  const push = (arr: number[], t: number) => {
    arr.push(t);
    if (arr.length > WINDOW) arr.shift();
  };

  const onProgress = () => push(progressTimes, performance.now());
  const onSong = () => stats.songchangeCount++;
  const onPlayPause = () => stats.playpauseCount++;
  S?.Player?.addEventListener?.("onprogress", onProgress);
  S?.Player?.addEventListener?.("songchange", onSong);
  S?.Player?.addEventListener?.("onplaypause", onPlayPause);

  // Observe only: Phase 1 does not consume keys. Capture phase so we see them
  // before Spotify's own shortcut handlers.
  const onKey = (e: KeyboardEvent) => {
    stats.lastKey = { code: e.code, key: e.key, repeat: e.repeat, type: e.type, latencyMs: performance.now() - e.timeStamp };
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);

  let raf = 0;
  let lastReport = 0;
  const frame = (t: number) => {
    push(frameTimes, t);
    if (t - lastReport > 250) {
      lastReport = t;
      stats.onprogress = intervalStats(progressTimes);
      stats.frames = intervalStats(frameTimes);
      const state = (S?.Player as { origin?: { _state?: Spicetify.PlayerState } } | undefined)?.origin?._state;
      if (state && typeof S?.Player?.getProgress === "function") {
        const now = Date.now();
        stats.extrapolationDeltaMs = S.Player.getProgress() - extrapolatePosition(state, now);
        stats.anchorAgeMs = now - state.timestamp;
      }
      onUpdate({ ...stats });
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    S?.Player?.removeEventListener?.("onprogress", onProgress);
    S?.Player?.removeEventListener?.("songchange", onSong);
    S?.Player?.removeEventListener?.("onplaypause", onPlayPause);
  };
}

export interface AudioAnalysisProbe {
  uri: string | null;
  elapsedMs: number;
  summary: AudioAnalysisSummary;
}

/** Calls getAudioData() once for the current track. Network request; run on demand. */
export async function probeAudioAnalysis(timeoutMs = 10_000): Promise<AudioAnalysisProbe> {
  const S = sp();
  const uri = trackSnapshot().uri;
  const start = performance.now();
  const done = (summary: AudioAnalysisSummary): AudioAnalysisProbe => ({ uri, elapsedMs: performance.now() - start, summary });
  if (typeof S?.getAudioData !== "function") return done({ ok: false, reason: "Spicetify.getAudioData is not defined." });
  if (!uri) return done({ ok: false, reason: "Nothing is playing." });
  if (!uri.startsWith("spotify:track:")) return done({ ok: false, reason: `Not a Spotify track (${uri}). Local files, episodes and ads have no analysis.` });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    const raw = await Promise.race([S.getAudioData(uri), timeout]);
    return done(summarizeAudioAnalysis(raw));
  } catch (e) {
    return done({ ok: false, reason: describeError(e) });
  } finally {
    clearTimeout(timer);
  }
}

/** Waits until Spicetify's Player is initialised (custom apps can render first). */
export function waitForPlayer(timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (sp()?.Player?.origin?._state) return resolve(true);
      if (performance.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, 50);
    };
    tick();
  });
}
