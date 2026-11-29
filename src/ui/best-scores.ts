// Personal bests (local only).
//
// A record belongs to one chart *as it is*: the key is the chart id plus a
// fingerprint of its notes. Regenerating or editing a chart changes the
// fingerprint, so its old record is not carried over to a different chart;
// the old record is kept (as "previous version") but no longer shown as the PB.
// Practice runs, slowed-down runs and interrupted runs (track switched mid-song)
// never count. A run the music ends before the last notes still counts: the
// notes left are misses, so its score is never higher than a full run.

import { hashString, type Chart } from "../core/chart/chart.ts";
import type { Grade } from "../core/scoring/scoring.ts";

const KEY = "spotify-mania:personal-bests";
const LEGACY_KEY = "spotify-mania:best-scores";
const VERSION = 1;
const MAX_RECORDS = 2000;
const HISTORY = 10;

export interface RunSummary {
  score: number;
  accuracy: number;
  maxCombo: number;
  grade: Grade;
  fullCombo: boolean;
  at: number;
  // Recorded since analytics (absent on older runs; never filled in afterwards):
  /** Judgement counts. */
  counts?: { perfect: number; great: number; good: number; miss: number };
  /** Hit timing mean and spread (ms, chart time; + = late), and the audio offset in use then. */
  mean?: number;
  sd?: number;
  off?: number;
  /** Song time played (ms). */
  ms?: number;
  /** Mods on this run ("MR HY"), when there were any. */
  mods?: string;
}

export interface BestRecord {
  /** chart id + "|" + note fingerprint */
  key: string;
  chartId: string;
  fp: string;
  trackId: string | null;
  title: string;
  artist: string;
  difficulty: string;
  level: number | null;
  /** Best score, and the accuracy/combo/grade of that same run. */
  best: RunSummary;
  /** Highest accuracy and combo across all runs (may come from other runs). */
  bestAccuracy: number;
  bestCombo: number;
  plays: number;
  lastPlayed: number;
  /** Most recent runs, newest first. */
  history: RunSummary[];
}

export interface PbOutcome {
  isNew: boolean;
  /** The previous best run (null on a first clear). */
  previous: RunSummary | null;
  record: BestRecord;
}

interface Store {
  version: number;
  records: Record<string, BestRecord>;
}

/** Fingerprint of what is played: note times, lanes and hold ends. */
export function chartFingerprint(chart: Chart): string {
  let s = `${chart.notes.length};`;
  for (const n of chart.notes) s += `${n.t},${n.lane},${n.end ?? ""};`;
  return hashString(s);
}

export function recordKey(chart: Chart): string | null {
  return chart.id ? `${chart.id}|${chartFingerprint(chart)}` : null;
}

function isSummary(v: unknown): v is RunSummary {
  const r = v as RunSummary;
  return !!r && [r.score, r.accuracy, r.maxCombo, r.at].every((x) => typeof x === "number" && Number.isFinite(x)) && typeof r.grade === "string";
}

function read(): Store {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "null") as Store | null;
    if (!raw || raw.version !== VERSION || typeof raw.records !== "object") return { version: VERSION, records: {} };
    const records: Record<string, BestRecord> = {};
    for (const [k, r] of Object.entries(raw.records)) if (r && typeof r.chartId === "string" && isSummary(r.best)) records[k] = { ...r, history: (r.history ?? []).filter(isSummary).slice(0, HISTORY) };
    return { version: VERSION, records };
  } catch {
    return { version: VERSION, records: {} };
  }
}

function write(s: Store): void {
  const list = Object.values(s.records);
  if (list.length > MAX_RECORDS) {
    list.sort((a, b) => a.lastPlayed - b.lastPlayed);
    for (const r of list.slice(0, list.length - MAX_RECORDS)) delete s.records[r.key];
  }
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
    globalThis.localStorage?.removeItem(LEGACY_KEY); // the old score-only store can't be tied to a chart version
  } catch {
    /* storage full or blocked: not persisted */
  }
}

/** The PB for this exact chart, or null. */
export function bestFor(chart: Chart): BestRecord | null {
  const k = recordKey(chart);
  return k ? (read().records[k] ?? null) : null;
}

export function bestScore(chart: Chart): number {
  return bestFor(chart)?.best.score ?? 0;
}

/** True when this chart has a record for an older version of its notes. */
export function hasOlderRecord(chart: Chart): boolean {
  if (!chart.id) return false;
  const k = recordKey(chart);
  return Object.values(read().records).some((r) => r.chartId === chart.id && r.key !== k);
}

/** Records a finished, counted run. Returns the comparison with the previous best. */
export function recordRun(chart: Chart, run: Omit<RunSummary, "at">, now = Date.now()): PbOutcome | null {
  const key = recordKey(chart);
  if (!key) return null;
  const s = read();
  const summary: RunSummary = { ...run, at: now };
  const prev = s.records[key];
  const isNew = !prev || run.score > prev.best.score;
  const m = chart.meta;
  const record: BestRecord = {
    key,
    chartId: chart.id!,
    fp: key.slice(key.indexOf("|") + 1),
    trackId: m.trackId ?? null,
    title: m.title,
    artist: m.artist,
    difficulty: m.difficulty,
    level: m.level ?? null,
    best: isNew ? summary : prev!.best,
    bestAccuracy: Math.max(prev?.bestAccuracy ?? 0, run.accuracy),
    bestCombo: Math.max(prev?.bestCombo ?? 0, run.maxCombo),
    plays: (prev?.plays ?? 0) + 1,
    lastPlayed: now,
    history: [summary, ...(prev?.history ?? [])].slice(0, HISTORY),
  };
  s.records[key] = record;
  write(s);
  return { isNew, previous: prev ? prev.best : null, record };
}

/** All records, most recently played first. */
export function allRecords(): BestRecord[] {
  return Object.values(read().records).sort((a, b) => b.lastPlayed - a.lastPlayed);
}
