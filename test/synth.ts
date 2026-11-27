// Synthetic test music: drum patterns, pads and plucks rendered to PCM, with
// the ground-truth event times. Used to test analysis and generation.

export const SR = 22050;

export interface Track {
  samples: Float32Array;
  /** Ground-truth hit times (ms) per instrument. */
  hits: { kick: number[]; snare: number[]; hat: number[]; pluck: number[] };
  /** True beat times (ms). */
  beats: number[];
}

let seed = 1;
const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

function add(buf: Float32Array, at: number, len: number, fn: (i: number, t: number) => number): void {
  const s0 = Math.round((at / 1000) * SR);
  for (let i = 0; i < len * SR && s0 + i < buf.length; i++) if (s0 + i >= 0) buf[s0 + i] = buf[s0 + i]! + fn(i, i / SR);
}

const kick = (b: Float32Array, t: number) => add(b, t, 0.35, (_, x) => 0.9 * Math.exp(-x / 0.07) * Math.sin(2 * Math.PI * (50 * x + 60 * (1 - Math.exp(-x / 0.03)) * 0.03)));
const snare = (b: Float32Array, t: number) => add(b, t, 0.25, (_, x) => Math.exp(-x / 0.05) * (0.45 * noise() + 0.3 * Math.sin(2 * Math.PI * 190 * x)));
let prevN = 0;
const hat = (b: Float32Array, t: number) => add(b, t, 0.08, (_, x) => {
  const n = noise();
  const hp = n - prevN; // crude high-pass
  prevN = n;
  return 0.25 * Math.exp(-x / 0.015) * hp;
});
const pluck = (b: Float32Array, t: number, hz: number) => add(b, t, 0.5, (_, x) => 0.35 * Math.exp(-x / 0.12) * Math.sin(2 * Math.PI * hz * x));
const pad = (b: Float32Array, t: number, dur: number, hz: number[]) =>
  add(b, t, dur, (_, x) => {
    const env = Math.min(1, x / 0.15) * Math.min(1, (dur - x) / 0.2);
    return 0.12 * env * hz.reduce((a, f) => a + Math.sin(2 * Math.PI * f * x), 0);
  });

export interface Spec {
  bpm: number | ((bar: number) => number);
  bars: number;
  /** Steps per beat (4 = sixteenths, 3 = triplets). */
  steps?: number;
  kick?: string;
  snare?: string;
  hat?: string;
  /** Pluck melody: steps with "x", pitch walks through `scale`. */
  pluck?: string;
  scale?: number[];
  /** Sustained pad chords, one per bar. */
  pads?: number[][];
  lead?: number; // ms of silence before music
}

/** Renders a pattern-based track. Pattern strings cover one bar ("x" = hit, "." = rest). */
export function render(spec: Spec): Track {
  seed = 7;
  const steps = spec.steps ?? 4;
  const lead = spec.lead ?? 500;
  const beats: number[] = [];
  const hits: Track["hits"] = { kick: [], snare: [], hat: [], pluck: [] };
  // Lay out bars to know the length.
  let t = lead;
  const barStarts: number[] = [];
  for (let bar = 0; bar < spec.bars; bar++) {
    barStarts.push(t);
    const bpm = typeof spec.bpm === "function" ? spec.bpm(bar) : spec.bpm;
    t += 4 * (60000 / bpm);
  }
  const samples = new Float32Array(Math.ceil(((t + 1500) / 1000) * SR));
  let melodyIdx = 0;
  for (let bar = 0; bar < spec.bars; bar++) {
    const bpm = typeof spec.bpm === "function" ? spec.bpm(bar) : spec.bpm;
    const beatMs = 60000 / bpm;
    const stepMs = beatMs / steps;
    for (let k = 0; k < 4; k++) beats.push(barStarts[bar]! + k * beatMs);
    for (let s = 0; s < 4 * steps; s++) {
      const at = barStarts[bar]! + s * stepMs;
      if (spec.kick?.[s] === "x") (kick(samples, at), hits.kick.push(at));
      if (spec.snare?.[s] === "x") (snare(samples, at), hits.snare.push(at));
      if (spec.hat?.[s] === "x") (hat(samples, at), hits.hat.push(at));
      if (spec.pluck?.[s] === "x") {
        const scale = spec.scale ?? [262, 294, 330, 392, 440, 523];
        pluck(samples, at, scale[(melodyIdx = (melodyIdx + (bar % 2 ? 5 : 1)) % scale.length)]!);
        hits.pluck.push(at);
      }
    }
    const chord = spec.pads?.[bar % (spec.pads?.length || 1)];
    if (chord) pad(samples, barStarts[bar]!, (4 * beatMs) / 1000, chord);
  }
  return { samples, hits, beats };
}

/** All percussive + pluck hit times, sorted. */
export const allHits = (tr: Track) => [...tr.hits.kick, ...tr.hits.snare, ...tr.hits.hat, ...tr.hits.pluck].sort((a, b) => a - b);
