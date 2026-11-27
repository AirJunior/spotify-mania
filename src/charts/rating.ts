// Star rating: a difficulty number computed from the notes alone, so it is the
// same for built-in, generated and imported charts and never depends on a
// stored "level". It follows the classic osu!mania strain model (osu! lazer,
// MIT, github.com/ppy/osu: ManiaDifficultyCalculator / Strain):
//
// - every note adds strain to its own column (decays fast: 0.125 per second)
//   and to an overall strain (decays slower: 0.30 per second), so jacks (same
//   column) and sustained density both build up;
// - a note held over by a longer hold gets ×1.25; a note released while another
//   hold continues gets a small bonus;
// - the hardest 400 ms sections dominate: section peaks are summed with weights
//   1, 0.9, 0.81, … and scaled by 0.018.
//
// Ratings are comparable between charts here, not to osu!'s own numbers.

import type { Chart, Note } from "../core/chart/chart.ts";

const INDIVIDUAL_DECAY = 0.125;
const OVERALL_DECAY = 0.3;
const RELEASE_THRESHOLD = 30;
const SECTION_MS = 400;
const DECAY_WEIGHT = 0.9;
const STAR_SCALE = 0.018;
const COLUMNS = 4;

const decay = (value: number, ms: number, base: number) => value * Math.pow(base, ms / 1000);

export function starRating(notes: readonly Note[]): number {
  if (!notes.length) return 0;
  const sorted = [...notes].sort((a, b) => a.t - b.t || a.lane - b.lane);
  const holdEnds = new Array<number>(COLUMNS).fill(0);
  const starts = new Array<number>(COLUMNS).fill(0);
  const individual = new Array<number>(COLUMNS).fill(0);
  let overall = 0;
  let prevT = sorted[0]!.t;
  let lastIndividual = 0;
  const peaks: number[] = [];
  let sectionEnd = Math.ceil(sorted[0]!.t / SECTION_MS) * SECTION_MS || SECTION_MS;
  let peak = 0;

  for (const n of sorted) {
    const end = n.end ?? n.t;
    // Close finished sections; a new section starts from the decayed strain.
    while (n.t > sectionEnd) {
      peaks.push(peak);
      peak = decay(lastIndividual, sectionEnd - prevT, INDIVIDUAL_DECAY) + decay(overall, sectionEnd - prevT, OVERALL_DECAY);
      sectionEnd += SECTION_MS;
    }
    let holdFactor = 1;
    let holdAddition = 0;
    let overlapping = false;
    let closestEnd = Math.abs(end - n.t);
    for (let i = 0; i < COLUMNS; i++) {
      overlapping ||= holdEnds[i]! > n.t + 1 && end > holdEnds[i]! + 1;
      if (holdEnds[i]! > end + 1) holdFactor = 1.25;
      closestEnd = Math.min(closestEnd, Math.abs(end - holdEnds[i]!));
    }
    if (overlapping) holdAddition = 1 / (1 + Math.exp(0.5 * (RELEASE_THRESHOLD - closestEnd)));
    // Own column: decay since that column's previous note, then add.
    individual[n.lane] = decay(individual[n.lane]!, n.t - starts[n.lane]!, INDIVIDUAL_DECAY) + 2 * holdFactor;
    starts[n.lane] = n.t;
    holdEnds[n.lane] = end;
    overall = decay(overall, n.t - prevT, OVERALL_DECAY) + (1 + holdAddition) * holdFactor;
    prevT = n.t;
    lastIndividual = individual[n.lane]!;
    peak = Math.max(peak, lastIndividual + overall);
  }
  peaks.push(peak);

  let sum = 0;
  let weight = 1;
  for (const p of peaks.filter((x) => x > 0).sort((a, b) => b - a)) {
    sum += p * weight;
    weight *= DECAY_WEIGHT;
  }
  return Math.round(sum * STAR_SCALE * 100) / 100;
}

const cache = new WeakMap<Chart, number>();

/** Star rating of a chart (cached per chart object). */
export function chartStars(chart: Chart): number {
  let v = cache.get(chart);
  if (v === undefined) cache.set(chart, (v = starRating(chart.notes)));
  return v;
}

/** Display string, e.g. "3.42". */
export const fmtStars = (s: number) => s.toFixed(2);

/** Colour band for a rating (used for pills and the browser). */
export function starBand(s: number): "easy" | "normal" | "hard" | "insane" | "expert" | "extreme" {
  return s < 1.5 ? "easy" : s < 2.5 ? "normal" : s < 3.5 ? "hard" : s < 4.5 ? "insane" : s < 6 ? "expert" : "extreme";
}
