// Performance analytics: pure calculations over data the game already records.
//
// Sources (nothing is estimated or filled in):
// - personal-best records: per chart, the last 10 runs (score, accuracy, combo,
//   grade, and — for runs since analytics — judgement counts, timing mean and
//   spread, play time and the audio offset in use);
// - ghost recordings: every judgement with its timing, for the runs kept;
// - the run that just finished.
// Timing values are input time − note time in chart time, measured with the
// audio offset that was set at the time (so a positive mean means "late"
// with that calibration).

import type { Chart } from "../core/chart/chart.ts";
import type { GhostEvent } from "../core/gameplay/ghost.ts";
import { DEFAULT_RULES } from "../core/scoring/scoring.ts";
import type { Judgement } from "../core/judgement/judgement.ts";

// ---------- Timing ----------

export interface TimingStats {
  n: number;
  mean: number;
  median: number;
  /** Standard deviation (spread). */
  sd: number;
  /** Share of hits earlier than −3 ms / later than +3 ms. */
  early: number;
  late: number;
  /** Histogram: bin start (ms) and count, from −range to +range. */
  bins: { from: number; count: number }[];
  binMs: number;
}

/** Timing distribution of hits (finite deltas only). Null with fewer than `min` hits. */
export function timingStats(deltas: readonly number[], opts: { binMs?: number; range?: number; min?: number } = {}): TimingStats | null {
  const xs = deltas.filter((d) => Number.isFinite(d));
  if (xs.length < (opts.min ?? 10)) return null;
  const binMs = opts.binMs ?? 10;
  const range = opts.range ?? 100;
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sorted = [...xs].sort((a, b) => a - b);
  const median = n % 2 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  const bins: { from: number; count: number }[] = [];
  for (let from = -range; from < range; from += binMs) bins.push({ from, count: 0 });
  for (const d of xs) {
    const k = Math.floor((Math.max(-range, Math.min(range - 0.001, d)) + range) / binMs);
    bins[k]!.count++;
  }
  return { n, mean, median, sd, early: xs.filter((d) => d < -3).length / n, late: xs.filter((d) => d > 3).length / n, bins, binMs };
}

/** Hit timings from recorded judgements: taps and hold starts that weren't misses (releases measure something else). */
export const hitDeltas = (events: readonly GhostEvent[]) => events.filter((e) => e.part !== "tail" && e.j !== "miss").map((e) => e.delta);

// ---------- Progress over attempts ----------

export interface Attempt {
  at: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  fullCombo: boolean;
  counts?: Record<Judgement, number> | undefined;
}

export interface ChartProgress {
  attempts: number;
  /** Oldest → newest (only the kept history). */
  series: Attempt[];
  best: Attempt | null;
  averageAccuracy: number | null;
  /** Newest minus the one before it (null with fewer than 2). */
  lastChange: { score: number; accuracy: number; combo: number } | null;
  /** Newest minus the oldest kept run. */
  overall: { score: number; accuracy: number; combo: number } | null;
}

export function chartProgress(history: readonly Attempt[], plays: number): ChartProgress {
  const series = [...history].sort((a, b) => a.at - b.at);
  const n = series.length;
  const diff = (a: Attempt, b: Attempt) => ({ score: a.score - b.score, accuracy: a.accuracy - b.accuracy, combo: a.maxCombo - b.maxCombo });
  return {
    attempts: plays,
    series,
    best: n ? series.reduce((a, b) => (b.score > a.score ? b : a)) : null,
    averageAccuracy: n ? series.reduce((a, b) => a + b.accuracy, 0) / n : null,
    lastChange: n >= 2 ? diff(series[n - 1]!, series[n - 2]!) : null,
    overall: n >= 2 ? diff(series[n - 1]!, series[0]!) : null,
  };
}

/** Recent form across all charts: mean accuracy of the newest `k` runs vs the `k` before them. */
export function recentTrend(all: readonly Attempt[], k = 10): { recent: number; before: number; n: number } | null {
  const runs = [...all].sort((a, b) => b.at - a.at);
  if (runs.length < k * 2) return null;
  const avg = (xs: Attempt[]) => xs.reduce((a, b) => a + b.accuracy, 0) / xs.length;
  return { recent: avg(runs.slice(0, k)), before: avg(runs.slice(k, k * 2)), n: k };
}

// ---------- Sections within a run ----------

export interface SectionResult {
  start: number;
  end: number;
  judged: number;
  accuracy: number | null;
  misses: number;
}

/**
 * Accuracy per section of one recorded run. Sections are the chart's phrase
 * markers when it has them (generated charts), otherwise equal parts of about
 * 20 s. Sections with fewer than `minJudged` judgements report null accuracy.
 * Returns null when the run has too few judgements to say anything per section.
 */
export function sectionAnalysis(chart: Chart, events: readonly GhostEvent[], minJudged = 8): SectionResult[] | null {
  if (events.length < minJudged * 2) return null;
  const off = chart.timing.offsetMs;
  const timeOf = (e: GhostEvent) => {
    const n = chart.notes[e.note];
    return n ? (e.part === "tail" ? n.end! : n.t) + off : NaN;
  };
  const last = Math.max(...chart.notes.map((n) => (n.end ?? n.t) + off)) + 1;
  const first = Math.min(...chart.notes.map((n) => n.t + off));
  let bounds = (chart.events ?? []).filter((e) => e.type === "phrase").map((e) => e.t + off).filter((t) => t > first && t < last);
  bounds = bounds.filter((t, i) => i === 0 || t - bounds[i - 1]! >= 8000); // merge very short phrases
  if (bounds.length < 1) {
    const parts = Math.max(2, Math.min(8, Math.round((last - first) / 20000)));
    bounds = Array.from({ length: parts - 1 }, (_, i) => first + ((i + 1) * (last - first)) / parts);
  }
  const edges = [first, ...bounds, last];
  const out: SectionResult[] = edges.slice(0, -1).map((start, i) => ({ start, end: edges[i + 1]!, judged: 0, accuracy: 0, misses: 0 }));
  const w = DEFAULT_RULES.weights;
  for (const e of events) {
    const t = timeOf(e);
    if (!Number.isFinite(t)) continue;
    let i = out.findIndex((s) => t < s.end);
    if (i < 0) i = out.length - 1;
    const s = out[i]!;
    s.judged++;
    s.accuracy! += w[e.j];
    if (e.j === "miss") s.misses++;
  }
  for (const s of out) s.accuracy = s.judged >= minJudged ? s.accuracy! / s.judged : null;
  return out;
}

/** The weakest section worth pointing out (clearly below the run's average), or null. */
export function weakestSection(sections: readonly SectionResult[]): SectionResult | null {
  const rated = sections.filter((s) => s.accuracy !== null);
  if (rated.length < 2) return null;
  const avg = rated.reduce((a, s) => a + s.accuracy! * s.judged, 0) / rated.reduce((a, s) => a + s.judged, 0);
  const worst = rated.reduce((a, b) => (b.accuracy! < a.accuracy! ? b : a));
  return worst.accuracy! < avg - 0.05 ? worst : null;
}
