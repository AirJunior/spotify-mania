// Ghost storage (localStorage): per chart version, the best recorded run plus
// the most recent ones. Only runs recorded on this computer since ghosts
// existed; older personal bests have no per-note data, so they have no ghost.

import { decodeEvents, encodeEvents, type GhostEvent, type GhostRun } from "../core/gameplay/ghost.ts";
import type { Chart } from "../core/chart/chart.ts";
import { bestFor, recordKey } from "./best-scores.ts";
import { sanitizeSelection, type ModSelection } from "../core/mods/registry.ts";

const KEY = "spotify-mania:ghosts";
/** Recent runs kept per chart (the best is kept in addition). */
const RECENT = 4;
/** Charts with ghosts kept (least recently played dropped first). */
const MAX_CHARTS = 40;

type StoredRun = Omit<GhostRun, "events"> & { ev: string; selection?: ModSelection };
type Store = { version: 1; charts: Record<string, { played: number; runs: StoredRun[] }> };

function read(): Store {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "null") as Store | null;
    if (s && s.version === 1 && s.charts && typeof s.charts === "object") return s;
  } catch {
    /* corrupt: start over */
  }
  return { version: 1, charts: {} };
}

function write(s: Store): void {
  // Drop the least recently played charts until it fits (or there is nothing left to drop).
  for (;;) {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
      return;
    } catch {
      const keys = Object.keys(s.charts).sort((a, b) => s.charts[a]!.played - s.charts[b]!.played);
      if (keys.length <= 1) return;
      delete s.charts[keys[0]!];
    }
  }
}

const toRun = (r: StoredRun): GhostRun => ({ id: r.id, chartKey: r.chartKey, at: r.at, score: r.score, accuracy: r.accuracy, maxCombo: r.maxCombo, fullCombo: r.fullCombo, mods: r.mods ?? [], ...(r.selection ? { selection: sanitizeSelection(r.selection) } : {}), events: decodeEvents(r.ev) });

/** Saves a finished run as a ghost for this exact chart version. */
export function saveGhost(chart: Chart, run: { score: number; accuracy: number; maxCombo: number; fullCombo: boolean; mods: string[]; selection?: ModSelection; events: readonly GhostEvent[] }, now = Date.now()): GhostRun | null {
  const chartKey = recordKey(chart);
  if (!chartKey || !run.events.length) return null;
  const s = read();
  const entry = (s.charts[chartKey] ??= { played: now, runs: [] });
  entry.played = now;
  const stored: StoredRun = { id: `${now.toString(36)}`, chartKey, at: now, score: run.score, accuracy: run.accuracy, maxCombo: run.maxCombo, fullCombo: run.fullCombo, mods: [...run.mods], ...(run.selection ? { selection: run.selection } : {}), ev: encodeEvents(run.events) };
  const runs = [stored, ...entry.runs];
  const best = runs.reduce((a, b) => (b.score > a.score ? b : a));
  entry.runs = [...new Set([...runs.slice(0, RECENT), best])].sort((a, b) => b.at - a.at);
  const keys = Object.keys(s.charts).sort((a, b) => s.charts[b]!.played - s.charts[a]!.played);
  for (const k of keys.slice(MAX_CHARTS)) delete s.charts[k];
  write(s);
  return toRun(stored);
}

export interface GhostOption {
  run: GhostRun;
  /** "Personal best", "Best recorded run", "Previous attempt" or a date. */
  label: string;
  isBest: boolean;
  isLast: boolean;
}

/** Ghosts available for this chart version, newest first, labelled honestly. */
export function ghostsFor(chart: Chart): GhostOption[] {
  const key = recordKey(chart);
  const entry = key ? read().charts[key] : undefined;
  if (!entry?.runs.length) return [];
  const runs = entry.runs.map(toRun).sort((a, b) => b.at - a.at);
  const best = runs.reduce((a, b) => (b.score > a.score ? b : a));
  // "Personal best" only when this ghost IS the personal-best run (same score and time); otherwise
  // the PB was set before ghosts were recorded, and this is just the best run we have.
  const pb = bestFor(chart);
  const isPb = !!pb && pb.best.score === best.score && Math.abs(pb.best.at - best.at) < 5000;
  const date = (r: GhostRun) => new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return runs.map((r, i) => ({
    run: r,
    isBest: r === best,
    isLast: i === 0,
    label: r === best ? (isPb ? "Personal best" : "Best recorded run") : i === 0 ? "Previous attempt" : date(r),
  }));
}

/** Explicit choice for the next runs of a chart (song select); cleared when the app reloads. */
const choices = new Map<string, string>();
export function setGhostChoice(chart: Chart, ghostId: string | null): void {
  const key = recordKey(chart);
  if (!key) return;
  if (ghostId) choices.set(key, ghostId);
  else choices.delete(key);
}
export function ghostChoice(chart: Chart): string | null {
  const key = recordKey(chart);
  return key ? (choices.get(key) ?? null) : null;
}

/** The ghost to race: an explicit choice, else the setting (best or previous). Null when off or none recorded. */
export function pickGhost(chart: Chart, source: "off" | "pb" | "last"): GhostOption | null {
  const all = ghostsFor(chart);
  const chosen = ghostChoice(chart);
  if (chosen === "off") return null;
  if (chosen) {
    const hit = all.find((g) => g.run.id === chosen);
    if (hit) return hit;
  }
  if (source === "off") return null;
  return (source === "last" ? all.find((g) => g.isLast) : all.find((g) => g.isBest)) ?? null;
}
