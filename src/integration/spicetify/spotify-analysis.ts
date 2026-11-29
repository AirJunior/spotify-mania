// Maps Spotify's audio-analysis metadata (Spicetify.getAudioData) to the
// generator's RhythmAnalysis. This is analysis metadata Spotify provides for
// its tracks; no audio is read. Not every track has it.

import type { Band, Onset, RhythmAnalysis, Segment } from "../../analysis/rhythm.ts";

type Rec = Record<string, unknown>;
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const arr = (v: unknown) => (Array.isArray(v) ? (v as Rec[]) : []);

export function rhythmFromSpotifyAnalysis(raw: unknown): RhythmAnalysis | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Rec;
  const track = (r["track"] ?? {}) as Rec;
  const segments = arr(r["segments"]);
  const beatsRaw = arr(r["beats"]);
  if (!segments.length && !beatsRaw.length) return null;
  const durationMs = num(track["duration"]) * 1000 || Math.max(...segments.map((s) => (num(s["start"]) + num(s["duration"])) * 1000), 1);
  const beats = beatsRaw.map((b) => Math.round(num(b["start"]) * 1000));

  // Timbre: [0] loudness, [1] brightness, [3] attack. Terciles of brightness → band;
  // brightness rank → register (a rough proxy, not pitch tracking).
  const timbre = (s: Rec, i: number) => (Array.isArray(s["timbre"]) ? num((s["timbre"] as unknown[])[i]) : 0);
  const bright = segments.map((s) => timbre(s, 1));
  const sorted = [...bright].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length / 3)] ?? 0;
  const hi = sorted[Math.floor((sorted.length * 2) / 3)] ?? 0;
  const rank = (b: number) => (sorted.length > 1 ? sorted.findIndex((x) => x >= b) / (sorted.length - 1) : 0.5);
  const bandOf = (b: number): Band => (b <= lo ? "low" : b >= hi ? "high" : "mid");
  const attacks = segments.map((s) => timbre(s, 3));
  const aMin = Math.min(...attacks, 0);
  const aMax = Math.max(...attacks, 1);

  // Onset strength: attack size (loudness_max − loudness_start) × confidence.
  const jump = (s: Rec) => Math.max(0, num(s["loudness_max"]) - num(s["loudness_start"]));
  const raws = segments.map((s) => jump(s) * (0.5 + 0.5 * num(s["confidence"], 0.5)));
  const maxRaw = Math.max(...raws, 1e-6);
  const chroma = segments.map(chromaOf);
  const contour = melodicContour(segments, chroma);
  const onsets: Onset[] = segments.map((s, i) => {
    const perc = (attacks[i]! - aMin) / (aMax - aMin || 1);
    const start = num(s["start"]) * 1000;
    const dur = num(s["duration"]) * 1000;
    // Sustain: a soft-attack segment held through following segments that keep its
    // harmony and don't re-attack (Spotify often splits one long note into several).
    let sustain = 0;
    if (perc < 0.55) {
      let end = start + dur;
      for (let j = i + 1; j < segments.length && chroma[i] && chroma[j]; j++) {
        const sj = segments[j]!;
        if (jump(sj) >= 5 || cosine(chroma[i]!, chroma[j]!) < 0.8) break;
        const e = (num(sj["start"]) + num(sj["duration"])) * 1000;
        if (e - start > 2500) break;
        end = e;
      }
      if (end - start >= 250) sustain = (end - start) * (end > start + dur ? 0.9 : 0.85);
    }
    return {
      t: Math.round(start),
      strength: Math.min(1, raws[i]! / maxRaw),
      band: bandOf(bright[i]!),
      perc,
      // Register: the melody's contour from the pitch profile when there is one, brightness otherwise.
      pitch: contour ? 0.75 * contour[i]! + 0.25 * rank(bright[i]!) : rank(bright[i]!),
      sustain,
    };
  });

  // Energy from segment loudness (dB, about −60…0) at 50 ms resolution.
  const hopMs = 50;
  const values: number[] = new Array(Math.ceil(durationMs / hopMs)).fill(0);
  for (const s of segments) {
    const v = Math.max(0, Math.min(1, (num(s["loudness_max"], -60) + 40) / 40));
    const a = Math.floor((num(s["start"]) * 1000) / hopMs);
    const b = Math.ceil(((num(s["start"]) + num(s["duration"])) * 1000) / hopMs);
    for (let i = a; i < b && i < values.length; i++) values[i] = v;
  }
  const p95 = [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)] || 1;
  for (let i = 0; i < values.length; i++) values[i] = Math.min(1, values[i]! / p95);

  // Bars → beat indices; tatums per beat → triplet feel; sections → phrases.
  const nearestBeat = (t: number) => {
    let best = -1;
    for (let i = 0; i < beats.length; i++) if (best < 0 || Math.abs(beats[i]! - t) < Math.abs(beats[best]! - t)) best = i;
    return best;
  };
  const downbeats = [...new Set(arr(r["bars"]).map((b) => nearestBeat(num(b["start"]) * 1000)).filter((i) => i >= 0))];
  const tatums = arr(r["tatums"]).map((x) => num(x["start"]) * 1000);
  const triplet = beats.map((b, i) => {
    const end = beats[i + 1] ?? b + 600;
    return tatums.filter((x) => x >= b - 5 && x < end - 5).length === 3;
  });
  const sectionsRaw = arr(r["sections"]);
  const louds = sectionsRaw.map((s) => num(s["loudness"], -20));
  const lMin = Math.min(...louds);
  const lMax = Math.max(...louds);
  // Busyness: strong attacks per second, so a loud-but-sparse bridge isn't charted like a dense chorus.
  const busy = sectionsRaw.map((s) => {
    const a = num(s["start"]) * 1000;
    const b = a + num(s["duration"]) * 1000;
    return onsets.filter((o) => o.t >= a && o.t < b && o.strength >= 0.25).length / Math.max(1, (b - a) / 1000);
  });
  const bMax = Math.max(...busy, 1e-6);
  const secChroma = sectionsRaw.map((s) => {
    const a = num(s["start"]) * 1000;
    const b = a + num(s["duration"]) * 1000;
    const sum: number[] = new Array(12).fill(0);
    onsets.forEach((o, i) => {
      if (o.t >= a && o.t < b && chroma[i]) for (let k = 0; k < 12; k++) sum[k]! += chroma[i]![k]!;
    });
    return sum.some((x) => x > 0) ? sum : null;
  });
  const sections: Segment[] = [];
  sectionsRaw.forEach((s, i) => {
    const loud = lMax > lMin ? (louds[i]! - lMin) / (lMax - lMin) : 0.65;
    const seg: Segment = {
      start: Math.round(num(s["start"]) * 1000),
      end: Math.round((num(s["start"]) + num(s["duration"])) * 1000),
      intensity: 0.15 + 0.85 * (0.7 * loud + 0.3 * (busy[i]! / bMax)),
    };
    // A repeat (second chorus, returning verse): same harmony, loudness, length and key.
    const dur = num(s["duration"]);
    for (let k = 0; k < i && dur >= 6; k++) {
      const o = sectionsRaw[k]!;
      const keysKnown = num(s["key_confidence"]) > 0.3 && num(o["key_confidence"]) > 0.3;
      if (
        secChroma[i] && secChroma[k] && cosine(secChroma[i]!, secChroma[k]!) > 0.95 &&
        Math.abs(louds[i]! - louds[k]!) < 2.5 &&
        dur / Math.max(0.1, num(o["duration"])) > 0.75 && dur / Math.max(0.1, num(o["duration"])) < 1.33 &&
        (!keysKnown || num(s["key"], -1) === num(o["key"], -2))
      ) {
        seg.repeatOf = sections[k]!.repeatOf ?? k; // always point at the first occurrence
        break;
      }
    }
    sections.push(seg);
  });

  const tempo = num(track["tempo"], 0);
  return {
    durationMs,
    bpm: tempo > 0 ? tempo : null,
    bpmConfidence: num(track["tempo_confidence"], 0),
    beats,
    ...(downbeats.length ? { downbeats } : {}),
    ...(tatums.length ? { triplet } : {}),
    onsets,
    energy: { hopMs, values },
    ...(sections.length ? { segments: sections } : {}),
    method: "spotify-audio-analysis",
  };
}

/** A segment's 12-bin pitch profile (Spotify's `pitches`), or null when missing. */
function chromaOf(s: Rec): number[] | null {
  const p = s["pitches"];
  if (!Array.isArray(p) || p.length !== 12) return null;
  const v = p.map((x) => num(x));
  return v.some((x) => x > 0) ? v : null;
}

function cosine(a: number[], b: number[]): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * Melodic contour, 0 (low) – 1 (high), from the dominant pitch class of each
 * clearly tonal segment. Each step is the shortest interval between pitch
 * classes (so B→C is up a semitone, not down eleven); the running height is
 * then scaled within a few seconds around each segment, so lanes follow the
 * melody's local rises and falls. Octaves are unknown: this is shape, not pitch.
 */
export function melodicContour(segments: Rec[], chroma: (number[] | null)[]): number[] | null {
  if (!chroma.some(Boolean)) return null;
  const height: number[] = [];
  let h = 0;
  let prev = -1;
  for (const c of chroma) {
    if (c) {
      const max = Math.max(...c);
      const mean = c.reduce((x, y) => x + y, 0) / 12;
      const pc = c.indexOf(max);
      // Noise and drums have flat profiles; only clearly tonal segments move the line.
      if (max > 0 && mean / max < 0.5) {
        if (prev >= 0) {
          const d = ((pc - prev + 18) % 12) - 6;
          if (Math.abs(d) < 6) h += d;
        }
        prev = pc;
      }
    }
    height.push(h);
  }
  const times = segments.map((s) => num(s["start"]) * 1000);
  const out: number[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < height.length; i++) {
    while (times[lo]! < times[i]! - 6000) lo++;
    while (hi + 1 < height.length && times[hi + 1]! <= times[i]! + 6000) hi++;
    let mn = Infinity;
    let mx = -Infinity;
    for (let k = lo; k <= hi; k++) (mn = Math.min(mn, height[k]!)), (mx = Math.max(mx, height[k]!));
    const range = Math.max(5, mx - mn);
    out.push(Math.max(0, Math.min(1, 0.5 + (height[i]! - (mx + mn) / 2) / range)));
  }
  return out;
}

/** Track-level figures from the same Spotify analysis payload (used by the Playlist Architect). */
export interface TrackSummary {
  /** BPM and Spotify's confidence in it (0–1). */
  tempo: number | null;
  tempoConfidence: number;
  /** Overall loudness (dB, about −30…0). */
  loudness: number | null;
  /** Pitch class 0–11 (C…B) and mode (1 major, 0 minor), with Spotify's confidence; key −1 = unknown. */
  key: number;
  mode: number;
  keyConfidence: number;
  /** Strong attacks per second (segments whose loudness jumps ≥ 6 dB). */
  attackRate: number;
  durationMs: number;
}

export function trackSummaryFromAnalysis(raw: unknown): TrackSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const track = (r["track"] && typeof r["track"] === "object" ? r["track"] : {}) as Record<string, unknown>;
  const segs = Array.isArray(r["segments"]) ? (r["segments"] as Record<string, unknown>[]) : [];
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const durationMs = n(track["duration"], 0) * 1000 || segs.reduce((a, s) => Math.max(a, (n(s["start"], 0) + n(s["duration"], 0)) * 1000), 0);
  if (!durationMs && !segs.length) return null;
  const strong = segs.filter((s) => n(s["loudness_max"], -60) - n(s["loudness_start"], -60) >= 6).length;
  const tempo = n(track["tempo"], 0);
  const loud = track["loudness"];
  return {
    tempo: tempo > 0 ? tempo : null,
    tempoConfidence: n(track["tempo_confidence"], 0),
    loudness: typeof loud === "number" && Number.isFinite(loud) ? loud : null,
    key: n(track["key"], -1),
    mode: n(track["mode"], -1),
    keyConfidence: n(track["key_confidence"], 0),
    attackRate: durationMs ? strong / (durationMs / 1000) : 0,
    durationMs,
  };
}
