// Achievements and cosmetic unlocks: tracking from real run data, duplicates,
// persistence, unlocking, backfill from personal bests and keeping cosmetics in use.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

// In-memory localStorage for the modules that persist.
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

const { ACHIEVEMENTS, applyMarathon, applyRun, cosmeticUnlocked, emptyStats, lockedBy, MIN_NOTES, readProgress, settle, STORE_KEY, writeProgress } = await import("../src/progress/achievements.ts");
const { ensureProgress, recordRunProgress, statsFromRecords } = await import("../src/ui/progress.ts");
const { sanitizeSettings } = await import("../src/settings/settings.ts");
type RunEvent = import("../src/progress/achievements.ts").RunEvent;

const ev = (o: Partial<RunEvent> = {}): RunEvent => ({
  id: "r1", chartKey: "c1|fp", songKey: "spotify:track:a", difficulty: "Normal", stars: 2, style: null, notes: 120,
  score: 900000, accuracy: 0.93, maxCombo: 120, fullCombo: true, allPerfect: false, failed: false, mods: [], pb: { isNew: true, hadPrevious: false }, ...o,
});
const byId = (id: string) => ACHIEVEMENTS.find((a) => a.id === id)!;

describe("achievement tracking", () => {
  it("counts each run once, even when the same event arrives twice", () => {
    const a = applyRun(emptyStats(), ev());
    const b = applyRun(a, ev());
    assert.equal(b, a, "duplicate ignored");
    assert.equal(a.runs, 1);
    assert.equal(a.completed, 1);
    assert.equal(a.fullCombos, 1);
    assert.equal(applyRun(a, ev({ id: "r2" })).runs, 2);
  });

  it("failed runs count as plays, not completions; improvements need an earlier best", () => {
    const s = applyRun(emptyStats(), ev({ failed: true, fullCombo: false }));
    assert.equal(s.runs, 1);
    assert.equal(s.completed, 0);
    assert.equal(s.songs.length, 0);
    const first = applyRun(emptyStats(), ev({ pb: { isNew: true, hadPrevious: false } }));
    assert.equal(first.improvements, 0, "a first clear isn't an improvement");
    assert.equal(applyRun(first, ev({ id: "r2", pb: { isNew: true, hadPrevious: true } })).improvements, 1);
  });

  it("accuracy milestones need a chart of real length; variety and chart milestones use distinct items", () => {
    const short = applyRun(emptyStats(), ev({ notes: MIN_NOTES - 1, accuracy: 1 }));
    assert.equal(short.bestAccuracy, 0);
    let s = emptyStats();
    for (const [i, d] of ["Easy", "Normal", "Hard", "Hard"].entries()) s = applyRun(s, ev({ id: `d${i}`, difficulty: d, style: ["flow", "rhythm", "flow", "technical"][i]!, mods: i === 1 ? ["hidden"] : [] }));
    assert.equal(byId("all-diffs").value(s), 3);
    assert.equal(byId("styles-3").value(s), 3);
    assert.equal(byId("blind").value(s), 1);
    assert.equal(byId("songs-5").value(s), 1, "the same song counts once");
  });

  it("each achievement unlocks once; marathons need 5 songs played to the end", () => {
    const st = { version: 1 as const, stats: applyRun(emptyStats(), ev({ accuracy: 0.955 })), unlocked: {}, grandfathered: [], unlockAll: false };
    const got = settle(st, 1000).map((a) => a.id);
    assert.ok(got.includes("first-clear") && got.includes("first-fc") && got.includes("acc-90") && got.includes("acc-95"));
    assert.ok(!got.includes("acc-98") && !got.includes("songs-5"));
    assert.deepEqual(settle(st, 2000), [], "nothing unlocks twice");
    assert.equal(applyMarathon(emptyStats(), { id: "m", songs: 4, cleared: 4, bestChain: 50 }).marathons, 0);
    const m = applyMarathon(emptyStats(), { id: "m", songs: 5, cleared: 5, bestChain: 320 });
    assert.equal(m.marathons, 1);
    assert.equal(applyMarathon(m, { id: "m", songs: 5, cleared: 5, bestChain: 320 }), m, "same marathon ignored");
  });
});

describe("cosmetic unlocks and persistence", () => {

  it("locked until the achievement; free items always available; unlock-all and grandfathering", () => {
    const st = { version: 1 as const, stats: emptyStats(), unlocked: {} as Record<string, number>, grandfathered: [] as string[], unlockAll: false };
    assert.equal(cosmeticUnlocked(st, "skin", "bars"), true);
    assert.equal(cosmeticUnlocked(st, "skin", "neon"), false);
    assert.equal(lockedBy(st, "skin", "neon")?.id, "acc-95");
    assert.equal(lockedBy(st, "preset", "gp-showtime")?.id, "acc-95", "related setup unlocks with it");
    st.unlocked["acc-95"] = 1;
    assert.equal(cosmeticUnlocked(st, "skin", "neon"), true);
    assert.equal(cosmeticUnlocked(st, "env", "horizon"), false);
    st.grandfathered.push("env:horizon");
    assert.equal(cosmeticUnlocked(st, "env", "horizon"), true);
    assert.equal(cosmeticUnlocked({ ...st, unlockAll: true }, "preset", "theme-rainbow"), true);
  });

  it("persists, and corrupt data falls back safely", () => {
    mem.clear();
    const st = { version: 1 as const, stats: applyRun(emptyStats(), ev()), unlocked: { "first-clear": 5, bogus: 1 } as Record<string, number>, grandfathered: [], unlockAll: true };
    writeProgress(st);
    const back = readProgress()!;
    assert.equal(back.stats.completed, 1);
    assert.deepEqual(Object.keys(back.unlocked), ["first-clear"]);
    assert.equal(back.unlockAll, true);
    mem.set(STORE_KEY, "{not json");
    assert.equal(readProgress()!.stats.runs, 0);
    mem.set(STORE_KEY, JSON.stringify({ stats: { runs: -5, songs: [1, "x"] } }));
    const bad = readProgress()!;
    assert.equal(bad.stats.runs, 0);
    assert.deepEqual(bad.stats.songs, ["x"]);
  });

  it("first start: filled in from personal-best history, keeps cosmetics in use", () => {
    mem.clear();
    const rec = (key: string, scores: number[], combo = 80) => ({
      key, chartId: key, fp: "f", trackId: `spotify:track:${key}`, title: key, artist: "A", difficulty: "Hard", level: null,
      best: { score: Math.max(...scores), accuracy: 0.9, maxCombo: combo, grade: "A", fullCombo: false, at: 0 },
      bestAccuracy: 0.9, bestCombo: combo, plays: scores.length, lastPlayed: 0,
      history: scores.map((s, i) => ({ score: s, accuracy: 0.9, maxCombo: combo, grade: "A", fullCombo: false, at: i })).reverse(), // newest first
    });
    // Oldest → newest: 500, 700 (improvement), 600, 800 (improvement).
    const s = statsFromRecords([rec("a", [500, 700, 600, 800]) as never, rec("b", [400], 30) as never]);
    assert.equal(s.improvements, 2);
    assert.equal(s.runs, 5);
    assert.equal(s.songs.length, 2);
    assert.equal(s.bestCombo, 80);

    const settings = { ...sanitizeSettings(null), noteSkin: "neon", envStyle: "aurora" as const };
    const st = ensureProgress(settings);
    assert.equal(cosmeticUnlocked(st, "skin", "neon"), true, "in use when progression started");
    assert.equal(cosmeticUnlocked(st, "env", "aurora"), true);
    assert.equal(cosmeticUnlocked(st, "skin", "diamonds"), false);
    assert.equal(ensureProgress({ ...settings, noteSkin: "diamonds" }).grandfathered.includes("skin:diamonds"), false, "only once, at the start");
  });

  it("a finished run records progress and reports new unlocks once", () => {
    mem.clear();
    const chart = { id: "x", meta: { title: "T", artist: "A", difficulty: "Normal", durationMs: 60000, trackId: "spotify:track:t", generated: true, generator: { params: { style: "flow" } } }, timing: { offsetMs: 0, bpm: [] }, notes: Array.from({ length: 60 }, (_, i) => ({ t: i * 500, lane: i % 4 })) };
    const run = { chart: chart as never, score: 950000, accuracy: 0.96, maxCombo: 60, fullCombo: true, counts: { perfect: 50, great: 10, good: 0, miss: 0 }, failed: false, mods: [], pb: { isNew: true, previous: null } };
    const s = sanitizeSettings(null);
    const first = recordRunProgress(s, run, 12345).map((a) => a.id);
    assert.ok(first.includes("first-clear") && first.includes("first-fc") && first.includes("acc-95"));
    assert.deepEqual(recordRunProgress(s, run, 12345), [], "the same run reported twice counts once");
    const st = readProgress()!;
    assert.equal(st.stats.runs, 1);
    assert.equal(cosmeticUnlocked(st, "skin", "neon"), true);
    assert.deepEqual(st.stats.styles, ["flow"]);
  });
});
