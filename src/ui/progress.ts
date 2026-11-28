// Connects achievements (progress/achievements.ts) to the app: records finished
// runs and marathons, and creates the progress record the first time, filled
// in from existing personal bests (real past plays) and keeping every cosmetic
// already in use unlocked.

import { chartStars } from "../charts/rating.ts";
import type { Chart } from "../core/chart/chart.ts";
import { activePresetId } from "../customize/presets.ts";
import { applyMarathon, applyRun, emptyStats, LOCKED, MIN_NOTES, readProgress, settle, writeProgress, type Achievement, type ProgressState, type ProgressStats } from "../progress/achievements.ts";
import type { Settings } from "../settings/settings.ts";
import { allRecords, recordKey, type BestRecord } from "./best-scores.ts";

/** Progress stats reconstructed from personal-best records (plays, bests, history). */
export function statsFromRecords(records: readonly BestRecord[]): ProgressStats {
  const s = emptyStats();
  for (const r of records) {
    const song = r.trackId ?? `${r.title.toLowerCase()}|${r.artist.toLowerCase()}`;
    s.runs += r.plays;
    s.completed += r.plays;
    if (!s.songs.includes(song)) s.songs.push(song);
    if (!s.charts.includes(r.key)) s.charts.push(r.key);
    const d = (s.songDiffs[song] ??= []);
    if (!d.includes(r.difficulty)) d.push(r.difficulty);
    s.bestCombo = Math.max(s.bestCombo, r.bestCombo);
    // Accuracy only from runs long enough to count (a combo of 50+ means 50+ notes).
    for (const h of r.history) if (h.maxCombo >= MIN_NOTES) s.bestAccuracy = Math.max(s.bestAccuracy, h.accuracy);
    s.fullCombos += r.history.filter((h) => h.fullCombo).length;
    // Improvements: history runs (oldest first) that beat every earlier recorded run.
    let best = -1;
    for (const h of [...r.history].reverse()) {
      if (best >= 0 && h.score > best) s.improvements++;
      best = Math.max(best, h.score);
    }
  }
  return s;
}

/** The progress record, created on first use (from existing records, keeping cosmetics in use). */
export function ensureProgress(settings: Settings): ProgressState {
  const have = readProgress();
  if (have) return have;
  const inUse = [`skin:${settings.noteSkin}`, `env:${settings.envStyle}`, `preset:${activePresetId() ?? ""}`];
  const state: ProgressState = {
    version: 1,
    stats: statsFromRecords(allRecords()),
    unlocked: {},
    grandfathered: LOCKED.map((l) => `${l.reward.kind}:${l.reward.id}`).filter((k) => inUse.includes(k)),
    unlockAll: false,
  };
  settle(state); // achievements already earned in past plays unlock quietly
  writeProgress(state);
  return state;
}

export interface FinishedRun {
  chart: Chart;
  score: number;
  accuracy: number;
  maxCombo: number;
  fullCombo: boolean;
  counts: { perfect: number; great: number; good: number; miss: number };
  failed: boolean;
  mods: string[];
  pb: { isNew: boolean; previous: unknown } | null;
  playedMs?: number;
}

/** Counts a finished run; returns achievements it unlocked (empty when none, or when already counted). */
export function recordRunProgress(settings: Settings, r: FinishedRun, now = Date.now()): Achievement[] {
  const state = ensureProgress(settings);
  const c = r.chart;
  const chartKey = recordKey(c) ?? `${c.meta.title}|${c.meta.difficulty}`;
  const params = (c.meta.generator?.params ?? {}) as { style?: string };
  const before = state.stats;
  state.stats = applyRun(state.stats, {
    id: `${chartKey}|${now}`,
    chartKey,
    songKey: c.meta.trackId ?? `${c.meta.title.toLowerCase()}|${c.meta.artist.toLowerCase()}`,
    difficulty: c.meta.difficulty,
    stars: chartStars(c),
    style: c.meta.generated ? (params.style ?? "balanced") : null,
    notes: c.notes.length,
    score: r.score,
    accuracy: r.accuracy,
    maxCombo: r.maxCombo,
    fullCombo: r.fullCombo,
    allPerfect: !r.failed && r.counts.great + r.counts.good + r.counts.miss === 0 && r.counts.perfect > 0,
    failed: r.failed,
    mods: r.mods,
    pb: r.pb ? { isNew: r.pb.isNew, hadPrevious: !!r.pb.previous } : null,
    ...(r.playedMs ? { playedMs: r.playedMs } : {}),
  });
  if (state.stats === before) return [];
  const fresh = settle(state, now);
  writeProgress(state);
  return fresh;
}

/** Counts a finished marathon; returns achievements it unlocked. */
export function recordMarathonProgress(settings: Settings, m: { id: string; songs: number; cleared: number; bestChain: number }): Achievement[] {
  const state = ensureProgress(settings);
  const before = state.stats;
  state.stats = applyMarathon(state.stats, m);
  if (state.stats === before) return [];
  const fresh = settle(state);
  writeProgress(state);
  return fresh;
}
