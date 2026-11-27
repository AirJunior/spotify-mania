// Pure helpers used by the compatibility probe. No Spicetify or DOM access here,
// so everything in this file is unit-tested under Node.

export interface IntervalStats {
  samples: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  p95Ms: number;
}

/** Statistics over the gaps between consecutive timestamps (ms). */
export function intervalStats(timestamps: readonly number[]): IntervalStats | null {
  if (timestamps.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    gaps.push((timestamps[i] as number) - (timestamps[i - 1] as number));
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const sum = gaps.reduce((a, b) => a + b, 0);
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    samples: gaps.length,
    meanMs: sum / gaps.length,
    minMs: sorted[0] as number,
    maxMs: sorted[sorted.length - 1] as number,
    p95Ms: sorted[p95Index] as number,
  };
}

/** The subset of Spotify's PlayerState that position extrapolation needs. */
export interface PositionAnchor {
  /** Wall-clock time (Date.now domain) at which positionAsOfTimestamp was true. */
  timestamp: number;
  positionAsOfTimestamp: number;
  isPaused: boolean;
  isBuffering?: boolean;
  /** Playback rate. Spotify reports 0 while paused; treat missing/invalid as 1. */
  speed?: number;
  duration: number;
}

/**
 * Song position (ms) at wall-clock time `nowMs`, extrapolated from Spotify's
 * last state anchor and clamped to [0, duration].
 */
export function extrapolatePosition(anchor: PositionAnchor, nowMs: number): number {
  let pos = anchor.positionAsOfTimestamp;
  if (!anchor.isPaused && !anchor.isBuffering) {
    const rate = typeof anchor.speed === "number" && anchor.speed > 0 ? anchor.speed : 1;
    pos += (nowMs - anchor.timestamp) * rate;
  }
  if (anchor.duration > 0) pos = Math.min(pos, anchor.duration);
  return Math.max(0, pos);
}

/**
 * Converts Spotify image references to a loadable https URL.
 * Accepts `spotify:image:<id>`, plain https URLs, or anything else (→ null).
 */
export function spotifyImageToUrl(ref: unknown): string | null {
  if (typeof ref !== "string" || ref.length === 0) return null;
  if (ref.startsWith("https://")) return ref;
  const m = /^spotify:image:([0-9a-f]+)$/i.exec(ref);
  return m ? `https://i.scdn.co/image/${m[1]}` : null;
}

export type AudioAnalysisSummary =
  | {
      ok: true;
      tempo: number | null;
      tempoConfidence: number | null;
      timeSignature: number | null;
      durationSec: number | null;
      counts: { sections: number; bars: number; beats: number; tatums: number; segments: number };
    }
  | { ok: false; reason: string };

function arrayLength(v: unknown): number {
  return Array.isArray(v) ? v.length : 0;
}

function numberOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Validates and summarises a response from Spicetify.getAudioData(). */
export function summarizeAudioAnalysis(raw: unknown): AudioAnalysisSummary {
  if (raw === null || typeof raw !== "object") {
    return { ok: false, reason: "Response was empty or not an object." };
  }
  const r = raw as Record<string, unknown>;
  // CosmosAsync returns error bodies as objects instead of throwing in some cases.
  if (r["error"] !== undefined || (r["code"] !== undefined && r["beats"] === undefined)) {
    return { ok: false, reason: `Endpoint returned an error: ${describeError(r["error"] ?? r)}` };
  }
  const counts = {
    sections: arrayLength(r["sections"]),
    bars: arrayLength(r["bars"]),
    beats: arrayLength(r["beats"]),
    tatums: arrayLength(r["tatums"]),
    segments: arrayLength(r["segments"]),
  };
  if (counts.beats === 0 && counts.segments === 0) {
    return { ok: false, reason: "Response contained no beats or segments." };
  }
  const track = (r["track"] ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    tempo: numberOrNull(track["tempo"]),
    tempoConfidence: numberOrNull(track["tempo_confidence"]),
    timeSignature: numberOrNull(track["time_signature"]),
    durationSec: numberOrNull(track["duration"]),
    counts,
  };
}

/** Normalises the many shapes errors take in Spicetify (strings, Error, objects). */
export function describeError(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message || e.name;
  if (e && typeof e === "object") {
    const o = e as Record<string, unknown>;
    if (typeof o["message"] === "string") return o["message"];
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  }
  return String(e);
}
