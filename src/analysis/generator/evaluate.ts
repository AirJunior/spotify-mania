// Chart quality evaluation: measurable properties of a generated chart, each
// with a fixed definition. It does not (and can't) measure fun; it flags
// charts that are repetitive, unbalanced, off the music or that leave a
// song's musical material unused, and it lets two generators be compared.
// A metric that has too little data to mean anything is null, never guessed.

import type { Note } from "../../core/chart/chart.ts";
import { starRating } from "../../charts/rating.ts";
import type { RhythmAnalysis, Segment } from "../rhythm.ts";

export interface ChartQuality {
  notes: number;
  /** Notes per second over the charted span (first to last note). */
  avgNps: number;
  /** Most notes in any 1 s window. */
  peakNps: number;
  stars: number;
  /** Share of note times within 35 ms of a detected onset (or a beat, without onsets). */
  onsetAlignment: number;
  /** Share of each lane (note heads). */
  laneShare: number[];
  /** Busiest lane share ÷ quietest lane share (1 = perfectly even). */
  laneImbalance: number;
  /** Normalised entropy (0–1) of 4-note lane sequences: 0 = one shape repeated, 1 = all shapes equally used. */
  patternVariety: number | null;
  /** Share of all 4-note lane sequences taken by the most common one. */
  topPatternShare: number | null;
  /** Share of note times that are chords (2+ notes). */
  chordRatio: number;
  /** Share of notes on beats / eighths / sixteenths / triplets / off the grid. */
  subdivisions: { beat: number; eighth: number; sixteenth: number; triplet: number; other: number } | null;
  /** Normalised entropy (0–1) of gaps between note times, in twelfths of a beat. */
  rhythmVariety: number | null;
  /** Same-lane repeats faster than 200 ms. */
  fastJacks: number;
  /** Gaps over 4 s while the music is active (energy ≥ 0.35). */
  longGaps: number;
  /** Notes per second in each analysis section. */
  sectionNps: number[];
  /** Spread of section densities (std ÷ mean): 0 = every section the same. */
  sectionContrast: number | null;
  /** Pearson correlation between section potential and section density (needs ≥ 3 sections and variation). */
  potentialFollow: number | null;
}

const entropy01 = (counts: Iterable<number>, k: number): number => {
  const v = [...counts];
  const n = v.reduce((a, b) => a + b, 0);
  if (n === 0 || k <= 1) return 0;
  let h = 0;
  for (const c of v) if (c > 0) h -= (c / n) * Math.log(c / n);
  return h / Math.log(k);
};

const pearson = (x: number[], y: number[]): number | null => {
  const n = x.length;
  if (n < 3) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i]! - mx) * (y[i]! - my);
    sxx += (x[i]! - mx) ** 2;
    syy += (y[i]! - my) ** 2;
  }
  return sxx > 1e-9 && syy > 1e-9 ? sxy / Math.sqrt(sxx * syy) : null;
};

/** Position of t within its beat, as the nearest grid name. */
function gridClass(t: number, beats: number[]): keyof NonNullable<ChartQuality["subdivisions"]> {
  let lo = 0;
  let hi = beats.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]! <= t) lo = mid;
    else hi = mid;
  }
  const b = beats[lo]!;
  const len = (beats[lo + 1] ?? b + (b - (beats[lo - 1] ?? b - 500))) - b;
  const f = (t - b) / len;
  const near = (x: number) => Math.abs(f - x) <= 0.06;
  if (near(0) || near(1)) return "beat";
  if (near(0.5)) return "eighth";
  if (near(0.25) || near(0.75)) return "sixteenth";
  if (near(1 / 3) || near(2 / 3)) return "triplet";
  return "other";
}

export function evaluateChart(notes: readonly Note[], a: RhythmAnalysis, sectionPotential?: number[]): ChartQuality {
  const sorted = [...notes].sort((x, y) => x.t - y.t || x.lane - y.lane);
  const times = [...new Set(sorted.map((n) => n.t))];
  const n = sorted.length;
  const span = n > 1 ? (sorted[n - 1]!.t - sorted[0]!.t) / 1000 : 0;
  let peak = 0;
  for (let i = 0, j = 0; i < n; i++) {
    while (sorted[i]!.t - sorted[j]!.t >= 1000) j++;
    peak = Math.max(peak, i - j + 1);
  }

  // Alignment with the analysis (onsets, else beats).
  const refs = (a.onsets.length ? a.onsets.map((o) => o.t) : a.beats).slice().sort((x, y) => x - y);
  let aligned = 0;
  for (const t of times) {
    let lo = 0;
    let hi = refs.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (refs[m]! <= t) lo = m;
      else hi = m;
    }
    if (refs.length && Math.min(Math.abs(refs[lo]! - t), Math.abs(refs[hi]! - t)) <= 35) aligned++;
  }

  const lanes = [0, 0, 0, 0];
  for (const x of sorted) lanes[x.lane]!++;
  const share = lanes.map((c) => (n ? c / n : 0));

  // Lane patterns over single-note times (chords break sequences into shapes too).
  const seq = times.map((t) => sorted.filter((x) => x.t === t).map((x) => x.lane).join("+"));
  const grams = new Map<string, number>();
  for (let i = 3; i < seq.length; i++) {
    const g = seq.slice(i - 3, i + 1).join(",");
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  const gramTotal = Math.max(0, seq.length - 3);

  const chordTimes = times.filter((t) => sorted.filter((x) => x.t === t).length > 1).length;

  let subdivisions: ChartQuality["subdivisions"] = null;
  let rhythmVariety: number | null = null;
  if (a.beats.length >= 8 && times.length >= 8) {
    const c = { beat: 0, eighth: 0, sixteenth: 0, triplet: 0, other: 0 };
    for (const t of times) c[gridClass(t, a.beats)]++;
    subdivisions = { beat: c.beat / times.length, eighth: c.eighth / times.length, sixteenth: c.sixteenth / times.length, triplet: c.triplet / times.length, other: c.other / times.length };
    const beatMs = a.bpm ? 60000 / a.bpm : 500;
    const gaps = new Map<number, number>();
    for (let i = 1; i < times.length; i++) {
      const q = Math.min(48, Math.round(((times[i]! - times[i - 1]!) / beatMs) * 12));
      gaps.set(q, (gaps.get(q) ?? 0) + 1);
    }
    rhythmVariety = entropy01(gaps.values(), Math.min(times.length - 1, 12));
  }

  const lastInLane = [-Infinity, -Infinity, -Infinity, -Infinity];
  let fastJacks = 0;
  for (const x of sorted) {
    if (x.t - lastInLane[x.lane]! < 200) fastJacks++;
    lastInLane[x.lane] = x.end ?? x.t;
  }

  let longGaps = 0;
  const energyAtT = (t: number) => a.energy.values[Math.floor(t / a.energy.hopMs)] ?? 0;
  for (let i = 1; i < times.length; i++) if (times[i]! - times[i - 1]! > 4000 && energyAtT((times[i]! + times[i - 1]!) / 2) >= 0.35) longGaps++;

  const segs: Segment[] = a.segments ?? [];
  const sectionNps = segs.map((s) => sorted.filter((x) => x.t >= s.start && x.t < s.end).length / Math.max(0.5, (s.end - s.start) / 1000));
  const mean = sectionNps.length ? sectionNps.reduce((p, q) => p + q, 0) / sectionNps.length : 0;
  const sectionContrast = sectionNps.length >= 2 && mean > 0 ? Math.sqrt(sectionNps.reduce((p, q) => p + (q - mean) ** 2, 0) / sectionNps.length) / mean : null;

  return {
    notes: n,
    avgNps: span > 0 ? n / span : 0,
    peakNps: peak,
    stars: starRating(sorted),
    onsetAlignment: times.length ? aligned / times.length : 0,
    laneShare: share,
    laneImbalance: Math.min(...share) > 0 ? Math.max(...share) / Math.min(...share) : Infinity,
    patternVariety: gramTotal >= 16 ? entropy01(grams.values(), Math.min(gramTotal, 256)) : null,
    topPatternShare: gramTotal >= 16 ? Math.max(...grams.values()) / gramTotal : null,
    chordRatio: times.length ? chordTimes / times.length : 0,
    subdivisions,
    rhythmVariety,
    fastJacks,
    longGaps,
    sectionNps,
    sectionContrast,
    potentialFollow: sectionPotential && sectionPotential.length === sectionNps.length ? pearson(sectionPotential, sectionNps) : null,
  };
}
