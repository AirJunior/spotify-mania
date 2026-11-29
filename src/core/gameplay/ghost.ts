// Ghost runs: a recorded run as the judgements it actually received, so it can
// be replayed against a new attempt. Pure (no storage, no DOM).
//
// A ghost stores one entry per judged object (tap, hold head, hold tail):
// the note's index in the ORIGINAL chart (so lane mods like Mirror still line
// up), which part, the judgement and its timing offset. Times are chart time
// (offsets already applied by the judge), so changing audio or visual offset
// later doesn't shift a ghost. Nothing is ever synthesised: a chart has a
// ghost only if a run on that exact chart version was recorded.

import { JUDGEMENTS, type Judgement } from "../judgement/judgement.ts";
import { ScoreKeeper, type ScoringRules } from "../scoring/scoring.ts";
import type { Chart } from "../chart/chart.ts";
import type { NotePart } from "./session.ts";

export const PARTS: readonly NotePart[] = ["tap", "head", "tail"];

export interface GhostEvent {
  /** Note index in the original chart. */
  note: number;
  part: NotePart;
  j: Judgement;
  /** Input time − target time (ms). For misses: how late the miss was detected. */
  delta: number;
}

export interface GhostRun {
  id: string;
  /** recordKey of the chart (id + note fingerprint). */
  chartKey: string;
  /** When it was played (epoch ms). */
  at: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  fullCombo: boolean;
  mods: string[];
  /** The full mod configuration (with seed) the run was played with, to reproduce its chart. */
  selection?: import("../mods/registry.ts").ModSelection;
  events: GhostEvent[];
}

/**
 * Timing offset as stored: notes left unplayed when a run is closed out are judged as misses with an
 * infinite offset; they are placed 200 ms late (just past the judgement windows). Clamped to ±5 s.
 */
export const storedDelta = (d: number) => (Number.isFinite(d) ? Math.max(-5000, Math.min(5000, Math.round(d))) : 200);

// ---------- Compact encoding (stored as one string) ----------

/** "note.part.j.delta;…" with part and judgement as single digits. */
export function encodeEvents(events: readonly GhostEvent[]): string {
  return events.map((e) => `${e.note}.${PARTS.indexOf(e.part)}.${JUDGEMENTS.indexOf(e.j)}.${storedDelta(e.delta)}`).join(";");
}

export function decodeEvents(s: string): GhostEvent[] {
  const out: GhostEvent[] = [];
  if (!s) return out;
  for (const tok of s.split(";")) {
    const [n, p, j, d] = tok.split(".").map(Number);
    if (![n, p, j, d].every(Number.isFinite) || !PARTS[p!] || !JUDGEMENTS[j!] || n! < 0) continue;
    out.push({ note: n!, part: PARTS[p!]!, j: JUDGEMENTS[j!]!, delta: d! });
  }
  return out;
}

// ---------- Timeline: the ghost's state at any song time ----------

export interface GhostTimeline {
  /** Event times (chart ms), ascending. */
  times: Float64Array;
  /** Per event, in time order. */
  notes: Int32Array;
  parts: Uint8Array;
  judgements: Uint8Array;
  /** Score / combo / accuracy right after each event. */
  score: Float64Array;
  combo: Int32Array;
  accuracy: Float64Array;
  /** Judgement counts at the end. */
  counts: Record<Judgement, number>;
  maxCombo: number;
  /** True when every judged object of the chart is in the ghost (not cut short). */
  complete: boolean;
}

/**
 * Replays the ghost's judgements through the same scoring rules as a live run.
 * Events that don't fit this chart (index out of range, wrong part) are dropped.
 */
export function buildTimeline(chart: Chart, run: Pick<GhostRun, "events">, rules: ScoringRules): GhostTimeline {
  const off = chart.timing.offsetMs;
  const holds = chart.notes.filter((n) => n.end !== undefined).length;
  const total = chart.notes.length + holds;
  const valid = run.events
    .filter((e) => {
      const n = chart.notes[e.note];
      if (!n) return false;
      return n.end === undefined ? e.part === "tap" : e.part !== "tap";
    })
    .map((e) => {
      const n = chart.notes[e.note]!;
      const target = (e.part === "tail" ? n.end! : n.t) + off;
      return { e, t: target + storedDelta(e.delta) };
    })
    .sort((a, b) => a.t - b.t);
  const keeper = new ScoreKeeper(rules, total);
  const k = valid.length;
  const tl: GhostTimeline = {
    times: new Float64Array(k),
    notes: new Int32Array(k),
    parts: new Uint8Array(k),
    judgements: new Uint8Array(k),
    score: new Float64Array(k),
    combo: new Int32Array(k),
    accuracy: new Float64Array(k),
    counts: keeper.counts,
    maxCombo: 0,
    complete: k === total,
  };
  valid.forEach(({ e, t }, i) => {
    keeper.record(e.j, e.delta);
    tl.times[i] = t;
    tl.notes[i] = e.note;
    tl.parts[i] = PARTS.indexOf(e.part);
    tl.judgements[i] = JUDGEMENTS.indexOf(e.j);
    tl.score[i] = keeper.score;
    tl.combo[i] = keeper.combo;
    tl.accuracy[i] = keeper.accuracy;
  });
  tl.maxCombo = keeper.maxCombo;
  return tl;
}

/** Index of the last ghost event at or before t (−1 before the first). */
export function eventAt(tl: GhostTimeline, t: number): number {
  let lo = 0;
  let hi = tl.times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tl.times[mid]! <= t) (ans = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return ans;
}

/** The ghost's score, combo and accuracy at song time t. */
export function ghostAt(tl: GhostTimeline, t: number): { score: number; combo: number; accuracy: number; judged: number } {
  const i = eventAt(tl, t);
  return i < 0 ? { score: 0, combo: 0, accuracy: 1, judged: 0 } : { score: tl.score[i]!, combo: tl.combo[i]!, accuracy: tl.accuracy[i]!, judged: i + 1 };
}

// ---------- Live comparison: lead changes ----------

/**
 * Tracks who is ahead (current run vs ghost) with hysteresis, so tiny
 * back-and-forth near a tie isn't reported as a lead change.
 */
export class LeadTracker {
  lead: "ahead" | "behind" | "even" = "even";
  /** Lead changes (song time and the new side). */
  readonly changes: { t: number; to: "ahead" | "behind" }[] = [];
  biggestLead = 0;
  biggestDeficit = 0;
  private readonly margin: number;
  constructor(maxScore: number) {
    this.margin = maxScore * 0.004;
  }
  /** Feed the difference (current − ghost) at time t; returns the new side when the lead just changed. */
  update(t: number, diff: number): "ahead" | "behind" | null {
    this.biggestLead = Math.max(this.biggestLead, diff);
    this.biggestDeficit = Math.min(this.biggestDeficit, diff);
    const side = diff > this.margin ? "ahead" : diff < -this.margin ? "behind" : null;
    if (!side || side === this.lead) return null;
    const first = this.lead === "even";
    this.lead = side;
    if (first && side === "behind") return null; // falling behind at the very start isn't news
    this.changes.push({ t, to: side });
    return side;
  }
}

/** End-of-run comparison against the ghost. */
export interface GhostSummary {
  label: string;
  at: number;
  score: number;
  scoreDiff: number;
  accuracyDiff: number;
  comboDiff: number;
  countDiff: Record<Judgement, number>;
  leadChanges: { t: number; to: "ahead" | "behind" }[];
  biggestLead: number;
  biggestDeficit: number;
  /** The ghost run ended early or was cut short (fewer judgements than the chart has). */
  ghostIncomplete: boolean;
}

export function summarize(label: string, run: GhostRun, tl: GhostTimeline, cur: { score: number; accuracy: number; maxCombo: number; counts: Record<Judgement, number> }, lead: LeadTracker): GhostSummary {
  const countDiff = Object.fromEntries(JUDGEMENTS.map((j) => [j, cur.counts[j] - tl.counts[j]])) as Record<Judgement, number>;
  return {
    label,
    at: run.at,
    score: run.score,
    scoreDiff: cur.score - run.score,
    accuracyDiff: cur.accuracy - run.accuracy,
    comboDiff: cur.maxCombo - run.maxCombo,
    countDiff,
    leadChanges: [...lead.changes],
    biggestLead: lead.biggestLead,
    biggestDeficit: lead.biggestDeficit,
    ghostIncomplete: !tl.complete,
  };
}
