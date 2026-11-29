// Spotify adapter: turns Spicetify's player into a PlaybackSource.
//
// Sources used (all verified in the installed Spicetify 2.46.7 wrapper):
// - Spicetify.Player.data / origin._state (PlayerState: timestamp,
//   positionAsOfTimestamp, isPaused, isBuffering, item, duration)
// - Player events: songchange, onplaypause (dispatched by the wrapper)
// - Player.play / pause / seek / playUri
// origin._state is undocumented, so it is optional: without it the adapter
// falls back to Player.data + getProgress(). A light poll (100 ms) catches
// state changes the wrapper does not dispatch (buffering, seeks).

import type { PlaybackEvent, PlaybackSnapshot, PlaybackSource, TrackInfo } from "../../platform/playback.ts";
import { spotifyImageToUrl } from "./probe-analysis.ts";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Builds TrackInfo from a PlayerState-like object; null when nothing usable is playing. */
export function trackFromState(state: unknown): TrackInfo | null {
  if (!isRec(state) || !isRec(state["item"])) return null;
  const item = state["item"] as Rec;
  const uri = str(item["uri"]);
  if (!uri) return null;
  const meta = (isRec(item["metadata"]) ? item["metadata"] : {}) as Rec;
  const artists = Array.isArray(item["artists"])
    ? (item["artists"] as unknown[]).map((a) => (isRec(a) ? str(a["name"]) : "")).filter(Boolean).join(", ")
    : str(meta["artist_name"]);
  const artistList = Array.isArray(item["artists"])
    ? (item["artists"] as unknown[]).map((a) => (isRec(a) ? { name: str(a["name"]), uri: str(a["uri"]) } : null)).filter((a): a is { name: string; uri: string } => !!a && !!a.name)
    : [];
  const albumUri = isRec(item["album"]) ? str((item["album"] as Rec)["uri"]) : "";
  const album = isRec(item["album"]) ? str((item["album"] as Rec)["name"]) : str(meta["album_title"]);
  const images = Array.isArray(item["images"]) ? (item["images"] as unknown[]) : [];
  const art =
    spotifyImageToUrl(meta["image_xlarge_url"]) ??
    spotifyImageToUrl(meta["image_large_url"]) ??
    spotifyImageToUrl(meta["image_url"]) ??
    spotifyImageToUrl(images.map((i) => (isRec(i) ? i["url"] : null)).find(Boolean));
  const dur = item["duration"];
  const durationMs =
    typeof state["duration"] === "number" && (state["duration"] as number) > 0
      ? (state["duration"] as number)
      : isRec(dur) && typeof dur["milliseconds"] === "number"
        ? (dur["milliseconds"] as number)
        : 0;
  return {
    uri,
    title: str(item["name"]) || str(meta["title"]) || "Unknown track",
    artists: artists || "Unknown artist",
    album: album || null,
    ...(artistList.length ? { artistList } : {}),
    ...(albumUri ? { albumUri } : {}),
    artUrl: art,
    durationMs,
    isLocal: item["isLocal"] === true || uri.startsWith("spotify:local:"),
  };
}

/** Position anchor from PlayerState, converted from Date.now() to performance.now() time. */
export function anchorFromState(state: Rec, nowWall: number, nowPerf: number): { positionMs: number; atPerfMs: number } {
  const pos = typeof state["positionAsOfTimestamp"] === "number" ? (state["positionAsOfTimestamp"] as number) : 0;
  const ts = typeof state["timestamp"] === "number" ? (state["timestamp"] as number) : nowWall;
  return { positionMs: pos, atPerfMs: nowPerf - (nowWall - ts) };
}

/** Did the previous track most likely play to its end (vs. being skipped)? */
export function endedNaturally(lastPositionMs: number, durationMs: number): boolean {
  return durationMs > 0 && lastPositionMs >= durationMs - 2500;
}

interface SpicetifyLike {
  Player?: {
    data?: unknown;
    origin?: { _state?: unknown };
    addEventListener?: (t: string, cb: () => void) => void;
    removeEventListener?: (t: string, cb: () => void) => void;
    getProgress?: () => number;
    isPlaying?: () => boolean;
    play?: () => void;
    pause?: () => void;
    seek?: (ms: number) => void;
    playUri?: (uri: string) => Promise<void>;
  };
}

const POLL_MS = 100;

export class SpotifyPlayback implements PlaybackSource {
  readonly name = "Spotify";
  private readonly listeners = new Set<(e: PlaybackEvent) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private last: { uri: string | null; playing: boolean; buffering: boolean; ts: number; pos: number; available: boolean; track: TrackInfo | null } | null = null;
  private lastPosition = 0;
  private readonly onSpotifyEvent = () => this.poll();

  volume(): number {
    const p = (this.sp() as { Player?: { getVolume?: () => number } } | undefined)?.Player;
    return typeof p?.getVolume === "function" ? p.getVolume() : 1;
  }

  setVolume(v: number): void {
    const p = (this.sp() as { Player?: { setVolume?: (v: number) => void } } | undefined)?.Player;
    if (typeof p?.setVolume === "function") p.setVolume(Math.min(1, Math.max(0, v)));
  }

  private sp(): SpicetifyLike | undefined {
    return (globalThis as { Spicetify?: SpicetifyLike }).Spicetify;
  }

  private state(): Rec | null {
    const P = this.sp()?.Player;
    const s = P?.origin?._state ?? P?.data;
    return isRec(s) ? s : null;
  }

  snapshot(perfMs = performance.now()): PlaybackSnapshot {
    const P = this.sp()?.Player;
    if (!P) return { available: false, reason: "Spicetify's Player API is not available.", track: null, playing: false, buffering: false, positionMs: 0, atPerfMs: perfMs };
    const s = this.state();
    if (!s) return { available: false, reason: "Spotify has not reported a player state yet.", track: null, playing: false, buffering: false, positionMs: 0, atPerfMs: perfMs };
    const track = trackFromState(s);
    const playing = s["isPaused"] === false;
    const buffering = s["isBuffering"] === true;
    let positionMs: number;
    let atPerfMs: number;
    if (typeof s["positionAsOfTimestamp"] === "number" && typeof s["timestamp"] === "number") {
      ({ positionMs, atPerfMs } = anchorFromState(s, Date.now(), perfMs));
    } else {
      positionMs = typeof P.getProgress === "function" ? P.getProgress() : 0;
      atPerfMs = perfMs;
    }
    return { available: true, reason: null, track, playing, buffering, positionMs, atPerfMs };
  }

  subscribe(listener: (e: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.hook();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.unhook();
    };
  }

  private hook(): void {
    const P = this.sp()?.Player;
    P?.addEventListener?.("songchange", this.onSpotifyEvent);
    P?.addEventListener?.("onplaypause", this.onSpotifyEvent);
    this.last = null;
    this.poll();
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  private unhook(): void {
    const P = this.sp()?.Player;
    P?.removeEventListener?.("songchange", this.onSpotifyEvent);
    P?.removeEventListener?.("onplaypause", this.onSpotifyEvent);
    clearInterval(this.timer);
    this.timer = undefined;
    this.last = null;
  }

  private emit(e: PlaybackEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch (err) {
        console.error("[Spotify Mania] playback listener failed", err);
      }
    }
  }

  /** Compares the current state to the last one and emits what changed. */
  private poll(): void {
    const snap = this.snapshot();
    const s = this.state();
    const cur = {
      uri: snap.track?.uri ?? null,
      playing: snap.playing,
      buffering: snap.buffering,
      ts: s && typeof s["timestamp"] === "number" ? (s["timestamp"] as number) : 0,
      pos: snap.positionMs,
      available: snap.available,
      track: snap.track,
    };
    const prev = this.last;
    this.last = cur;
    if (!prev) return;
    if (prev.available !== cur.available) this.emit({ type: "availability", available: cur.available, reason: snap.reason });
    if (prev.uri !== cur.uri) {
      this.emit({ type: "track", track: cur.track, previous: prev.track, previousEndedNaturally: endedNaturally(this.lastPosition, prev.track?.durationMs ?? 0) });
    }
    if (prev.playing !== cur.playing || prev.buffering !== cur.buffering) this.emit({ type: "state", playing: cur.playing, buffering: cur.buffering });
    if (prev.ts !== cur.ts || prev.pos !== cur.pos) this.emit({ type: "anchor" });
    this.lastPosition = snap.playing ? snap.positionMs + (performance.now() - snap.atPerfMs) : snap.positionMs;
  }

  async play(): Promise<void> {
    this.sp()?.Player?.play?.();
  }

  async pause(): Promise<void> {
    this.sp()?.Player?.pause?.();
  }

  async seek(ms: number): Promise<void> {
    // Integers are milliseconds in Spicetify's Player.seek (only non-integers in [0,1] are fractions).
    this.sp()?.Player?.seek?.(Math.max(0, Math.round(ms)));
  }

  async prepare(uri: string, timeoutMs = 8000, contextUri?: string): Promise<boolean> {
    const P = this.sp()?.Player;
    if (!P) return false;
    if (this.snapshot().track?.uri !== uri) {
      if (typeof P.playUri !== "function") return false;
      try {
        // Inside its playlist/album when known, so Spotify continues with the list (not the lone track on repeat).
        if (contextUri) await (P.playUri as (u: string, c?: unknown, o?: unknown) => Promise<void>)(contextUri, {}, { skipTo: { uri } });
        else await P.playUri(uri);
      } catch {
        return false;
      }
      const start = performance.now();
      while (this.snapshot().track?.uri !== uri) {
        if (performance.now() - start > timeoutMs) return false;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await this.pause();
    await this.seek(0);
    // Wait until Spotify reports paused near 0 (bounded).
    const start = performance.now();
    while (performance.now() - start < 2000) {
      const s = this.snapshot();
      if (!s.playing && s.positionMs < 500) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  }
}
