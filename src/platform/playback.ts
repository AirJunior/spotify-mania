// What the game needs from an external music player. The game and UI depend
// on this interface only; Spotify specifics live in the adapter.

export interface TrackInfo {
  /** Stable identifier, e.g. "spotify:track:…". */
  uri: string;
  title: string;
  artists: string;
  /** Each artist with its uri, when the player says (for links). */
  artistList?: { name: string; uri: string }[];
  albumUri?: string | null;
  album: string | null;
  artUrl: string | null;
  durationMs: number;
  isLocal: boolean;
}

export interface PlaybackSnapshot {
  available: boolean;
  /** Why playback is unavailable (when `available` is false). */
  reason: string | null;
  track: TrackInfo | null;
  playing: boolean;
  buffering: boolean;
  /** Song position at `atPerfMs`. */
  positionMs: number;
  atPerfMs: number;
}

export type PlaybackEvent =
  | { type: "track"; track: TrackInfo | null; previous: TrackInfo | null; previousEndedNaturally: boolean }
  | { type: "state"; playing: boolean; buffering: boolean }
  | { type: "anchor" }
  | { type: "availability"; available: boolean; reason: string | null };

export interface PlaybackSource {
  /** Shown to the user, e.g. "Spotify" or "the audio file". */
  readonly name: string;
  snapshot(perfMs?: number): PlaybackSnapshot;
  /** Listeners are shared: the adapter hooks the player once, however many subscribe. */
  subscribe(listener: (e: PlaybackEvent) => void): () => void;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(ms: number): Promise<void>;
  /** Make `uri` the current track, paused at 0. Resolves false on timeout/failure. */
  /** Optional contextUri (playlist, album, Liked Songs) keeps the rest of that list playing after the track. */
  prepare(uri: string, timeoutMs?: number, contextUri?: string): Promise<boolean>;
  /** Output volume 0–1, when the source can report and change it. */
  volume?(): number;
  setVolume?(v: number): void;
}

/** Position extrapolated to `perfMs`, clamped to the track. */
export function positionAt(s: PlaybackSnapshot, perfMs: number): number {
  let p = s.positionMs + (s.playing && !s.buffering ? perfMs - s.atPerfMs : 0);
  if (s.track && s.track.durationMs > 0) p = Math.min(p, s.track.durationMs);
  return Math.max(0, p);
}
