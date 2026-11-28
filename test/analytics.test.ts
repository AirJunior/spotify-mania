// Performance analytics: calculations on recorded data only.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { chartProgress, hitDeltas, recentTrend, sectionAnalysis, timingStats, weakestSection } = await import("../src/progress/analytics.ts");
const { GameSession } = await import("../src/core/gameplay/session.ts");
const { DEFAULT_RULES } = await import("../src/core/scoring/scoring.ts");
const { DEFAULT_WINDOWS } = await import("../src/core/judgement/judgement.ts");
const { recordRun, bestFor } = await import("../src/ui/best-scores.ts");
const { applyRun, emptyStats } = await import("../src/progress/achievements.ts");
type Chart = import("../src/core/chart/chart.ts").Chart;
type GhostEvent = import("../src/core/gameplay/ghost.ts").GhostEvent;

const chart = (offsetMs = 0, phrases: number[] = []): Chart => ({
  format: "spotify-mania-chart", version: 2, id: "an", meta: { trackId: null, title: "An", artist: "A", durationMs: 70000, difficulty: "Hard", source: "builtin" },
  timing: { offsetMs, bpm: [{ t: 0, bpm: 120 }] },
  events: phrases.map((t) => ({ t, type: "phrase" })),
  notes: Array.from({ length: 120 }, (_, i) => ({ t: 1000 + i * 500, lane: (i % 4) as 0 | 1 | 2 | 3 })),
} as Chart);

describe("timing statistics", () => {
  it("mean, median, spread, early/late shares and histogram from real values", () => {
    const t = timingStats([-20, -10, 0, 10, 40, Infinity, NaN], { min: 5, binMs: 10, range: 50 })!;
    assert.equal(t.n, 5, "non-finite values are ignored");
    assert.equal(t.mean, 4);
    assert.equal(t.median, 0);
    assert.ok(Math.abs(t.sd - Math.sqrt((576 + 196 + 16 + 36 + 1296) / 5)) < 1e-9);
    assert.equal(t.early, 0.4);
    assert.equal(t.late, 0.4);
    assert.equal(t.bins.reduce((a, b) => a + b.count, 0), 5);
    assert.equal(t.bins.find((b) => b.from === 40)!.count, 1);
    assert.equal(timingStats([1, 2, 3], { min: 10 }), null, "too few hits: no graph");
  });

  it("a played session's recorded deltas reflect the real input timing, whatever the chart offset", () => {
    for (const off of [0, 120]) {
      const c = chart(off);
      const ev: GhostEvent[] = [];
      const s = new GameSession(c, { windows: DEFAULT_WINDOWS, rules: DEFAULT_RULES, tailWindowScale: 1.5, onJudgement: (_l, j, part, delta, i) => ev.push({ note: i, part, j, delta }) });
      c.notes.forEach((n, i) => {
        const d = i % 2 ? 12 : -4; // alternately 12 ms late and 4 ms early
        s.press(n.lane, n.t + off + d);
        s.release(n.lane, n.t + off + d + 30);
      });
      s.update(Infinity);
      const t = timingStats(hitDeltas(ev))!;
      assert.equal(t.n, 120);
      assert.equal(t.mean, 4);
      assert.equal(t.late, 0.5);
    }
    assert.deepEqual(hitDeltas([{ note: 0, part: "tap", j: "miss", delta: 300 }, { note: 1, part: "tail", j: "great", delta: 50 }, { note: 2, part: "head", j: "good", delta: -60 }]), [-60], "misses and releases excluded");
  });
});

describe("progress over attempts", () => {
  const a = (at: number, score: number, accuracy: number, maxCombo: number) => ({ at, score, accuracy, maxCombo, fullCombo: false });
  it("changes between attempts, average and best (newest-first history in)", () => {
    const p = chartProgress([a(3, 800, 0.93, 120), a(2, 850, 0.95, 140), a(1, 600, 0.88, 60)], 7);
    assert.deepEqual(p.series.map((s) => s.at), [1, 2, 3]);
    assert.equal(p.attempts, 7);
    assert.equal(p.best!.score, 850);
    assert.ok(Math.abs(p.averageAccuracy! - (0.93 + 0.95 + 0.88) / 3) < 1e-12);
    assert.deepEqual(p.lastChange, { score: -50, accuracy: 0.93 - 0.95, combo: -20 });
    assert.equal(p.overall!.combo, 60);
    const one = chartProgress([a(1, 1, 0.5, 1)], 1);
    assert.equal(one.lastChange, null, "a single run has nothing to compare");
    assert.equal(chartProgress([], 0).averageAccuracy, null);
  });
  it("recent trend needs enough runs", () => {
    assert.equal(recentTrend(Array.from({ length: 19 }, (_, i) => a(i, 1, 0.9, 1))), null);
    const t = recentTrend(Array.from({ length: 20 }, (_, i) => a(i, 1, i < 10 ? 0.8 : 0.9, 1)))!;
    assert.ok(Math.abs(t.recent - 0.9) < 1e-12 && Math.abs(t.before - 0.8) < 1e-12);
  });
});

describe("sections", () => {
  const events = (missFrom: number, missTo: number): GhostEvent[] => Array.from({ length: 120 }, (_, i) => ({ note: i, part: "tap" as const, j: i >= missFrom && i < missTo ? ("miss" as const) : ("perfect" as const), delta: 0 }));
  it("uses phrase markers when the chart has them and finds the weak part", () => {
    const c = chart(0, [0, 20000, 40000]);
    const s = sectionAnalysis(c, events(40, 60))!; // notes 40..59 are at 21–30.5 s: the second phrase
    assert.equal(s.length, 3);
    assert.equal(s[1]!.start, 20000);
    assert.equal(s[1]!.misses, 20);
    assert.equal(weakestSection(s), s[1]);
    assert.equal(weakestSection(sectionAnalysis(c, events(0, 0))!), null, "nothing stands out in a clean run");
  });
  it("falls back to equal parts; too little data gives no analysis", () => {
    const s = sectionAnalysis(chart(), events(0, 0))!;
    assert.ok(s.length >= 2 && s.length <= 8);
    assert.equal(s.reduce((a, x) => a + x.judged, 0), 120);
    assert.equal(sectionAnalysis(chart(), events(0, 0).slice(0, 10)), null);
  });
});

describe("storage", () => {
  it("new run fields are kept; older runs without them still load; play time adds up", () => {
    mem.clear();
    const c = chart();
    recordRun(c, { score: 1, accuracy: 0.5, maxCombo: 3, grade: "D", fullCombo: false }, 10); // an older-style entry
    recordRun(c, { score: 2, accuracy: 0.9, maxCombo: 50, grade: "A", fullCombo: false, counts: { perfect: 80, great: 20, good: 10, miss: 10 }, mean: 6.5, sd: 18.2, off: 20, ms: 61000 }, 20);
    const r = bestFor(c)!;
    assert.equal(r.history.length, 2);
    assert.deepEqual(r.history[0]!.counts, { perfect: 80, great: 20, good: 10, miss: 10 });
    assert.equal(r.history[0]!.off, 20);
    assert.equal(r.history[1]!.counts, undefined, "missing history stays missing");
    const base = { chartKey: "k", songKey: "s", difficulty: "Hard", stars: 1, style: null, notes: 100, score: 1, accuracy: 0.9, maxCombo: 1, fullCombo: false, allPerfect: false, failed: false, mods: [], pb: null };
    let st = applyRun(emptyStats(), { ...base, id: "k|1000", playedMs: 60000 });
    st = applyRun(st, { ...base, id: "k|2000", playedMs: 30000 });
    st = applyRun(st, { ...base, id: "k|2000", playedMs: 30000 });
    assert.equal(st.playMs, 90000, "duplicates don't add time");
    assert.equal(st.playSince, 1000);
    assert.equal(applyRun(emptyStats(), { ...base, id: "k|5" }).playSince, 0, "no time recorded, no 'since'");
  });
});

describe("timing lean wording", () => {
  it("only calls a lean when it is clear of the noise", async () => {
    const { timingLean } = await import("../src/ui/analytics-views.ts");
    assert.equal(timingLean({ mean: -4, sd: 54, n: 83 }), "No clear lean");
    assert.equal(timingLean({ mean: -12, sd: 20, n: 200 }), "Early");
    assert.equal(timingLean({ mean: 8, sd: 10, n: 100 }), "Late");
    assert.equal(timingLean({ mean: 2, sd: 1, n: 1000 }), "No clear lean", "under 3 ms isn't worth calling");
  });
});
