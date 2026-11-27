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
  const raws = segments.map((s) => Math.max(0, num(s["loudness_max"]) - num(s["loudness_start"])) * (0.5 + 0.5 * num(s["confidence"], 0.5)));
  const maxRaw = Math.max(...raws, 1e-6);
  const onsets: Onset[] = segments.map((s, i) => {
    const perc = (attacks[i]! - aMin) / (aMax - aMin || 1);
    const dur = num(s["duration"]) * 1000;
    return {
      t: Math.round(num(s["start"]) * 1000),
      strength: Math.min(1, raws[i]! / maxRaw),
      band: bandOf(bright[i]!),
      perc,
      pitch: rank(bright[i]!),
      // Long, soft-attack segments read as sustained notes.
      sustain: perc < 0.5 && dur >= 250 ? dur * 0.85 : 0,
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
  const sections: Segment[] = sectionsRaw.map((s, i) => ({
    start: Math.round(num(s["start"]) * 1000),
    end: Math.round((num(s["start"]) + num(s["duration"])) * 1000),
    intensity: lMax > lMin ? 0.15 + (0.85 * (louds[i]! - lMin)) / (lMax - lMin) : 0.7,
  }));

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
