// Mod framework: every initial mod, combinations, identity, pipeline, presets.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const R = await import("../src/core/mods/registry.ts");
const T = await import("../src/core/mods/transforms.ts");
const RT = await import("../src/core/mods/runtime.ts");
const P = await import("../src/core/mods/presets.ts");
const { generateChartSet } = await import("../src/analysis/chart-generator.ts");
const { rhythmFromSpotifyAnalysis } = await import("../src/integration/spicetify/spotify-analysis.ts");
const { SPOTIFY_FIXTURES } = await import("./gen-fixtures.ts");
const { DEFAULT_WINDOWS } = await import("../src/core/judgement/judgement.ts");
const { DEFAULT_RULES } = await import("../src/core/scoring/scoring.ts");
const { GameSession } = await import("../src/core/gameplay/session.ts");
const { buildTimeline } = await import("../src/core/gameplay/ghost.ts");
const { recordRun, bestFor } = await import("../src/ui/best-scores.ts");
const { saveGhost, ghostsFor } = await import("../src/ui/ghosts.ts");
type Chart = import("../src/core/chart/chart.ts").Chart;

const charts = generateChartSet(rhythmFromSpotifyAnalysis(SPOTIFY_FIXTURES["pop110"]!)!, { trackId: "spotify:track:modsmodsmodsmodsmods12", title: "Pop", artist: "Fix", source: "spotify-analysis" });
const normal = charts.find((c) => c.meta.difficulty === "Normal")!;
const hard = charts.find((c) => c.meta.difficulty === "Hard")!;
const sel = (mods: (string | [string, Record<string, number | string>])[], seed = 3) => R.sanitizeSelection({ seed, mods: mods.map((m) => (typeof m === "string" ? { id: m } : { id: m[0], settings: m[1] })) });
const notesKey = (c: Chart) => c.notes.map((n) => `${n.t}:${n.lane}:${n.end ?? ""}`).join("|");

describe("chart mods", () => {
  it("Mirror flips every lane (holds too), keeps timing, shares normal records", () => {
    const t = T.transformChart(normal, sel(["mirror"]));
    assert.equal(t.chart.notes.length, normal.notes.length);
    t.chart.notes.forEach((n, i) => {
      const src = normal.notes[t.index[i]!]!;
      assert.equal(n.lane, 3 - src.lane);
      assert.equal(n.t, src.t);
      assert.equal(n.end, src.end);
    });
    assert.equal(T.identityChart(normal, t, sel(["mirror"])).label, null, "normal records");
    assert.deepEqual(T.playabilityProblems(t.chart), []);
  });

  it("Shuffle: deterministic per seed, each type a real lane permutation, timing kept", () => {
    for (const kind of ["random", "hands", "rotate"]) {
      const a = T.transformChart(normal, sel([["shuffle", { kind }]], 11));
      const b = T.transformChart(normal, sel([["shuffle", { kind }]], 11));
      assert.equal(notesKey(a.chart), notesKey(b.chart));
      assert.notEqual(notesKey(a.chart), notesKey(normal), kind);
      const map = new Map<number, number>();
      a.chart.notes.forEach((n, i) => {
        const src = normal.notes[a.index[i]!]!;
        assert.equal(n.t, src.t);
        if (map.has(src.lane)) assert.equal(map.get(src.lane), n.lane, "one consistent lane mapping");
        map.set(src.lane, n.lane);
      });
    }
    assert.equal(notesKey(T.transformChart(normal, sel([["shuffle", { kind: "hands" }]])).chart), notesKey(T.transformChart(normal, sel([["shuffle", { kind: "hands" }]], 99)).chart), "hands swap doesn't depend on the seed");
  });

  it("Switcheroo: switches at musical boundaries, never inside a hold, deterministic, announced", () => {
    const s = sel([["switcheroo", { every: "8" }]], 5);
    const t = T.transformChart(hard, s);
    assert.ok(t.markers.length >= 2, `${t.markers.length} switches`);
    assert.equal(notesKey(t.chart), notesKey(T.transformChart(hard, s).chart));
    const off = hard.timing.offsetMs;
    for (const h of t.chart.notes.filter((n) => n.end !== undefined)) {
      assert.ok(!t.markers.some((m) => m.t - off > h.t && m.t - off <= h.end!), `hold ${h.t}–${h.end} crosses a switch`);
    }
    assert.deepEqual(T.playabilityProblems(t.chart), []);
  });

  it("Double Trouble adds notes on real onsets, within density and spacing, still playable", () => {
    const s = sel([["doubleTrouble", { amount: 0.6, maxNps: 10 }]]);
    const t = T.transformChart(normal, s);
    assert.ok(t.stats.added > 10, `added ${t.stats.added}`);
    assert.equal(t.chart.notes.length, normal.notes.length + t.stats.added);
    const onsets = new Set((normal.events ?? []).filter((e) => e.type === "onset").map((e) => e.t));
    const srcTimes = new Set(normal.notes.map((n) => n.t));
    const addedNotes = t.base.notes.filter((n) => !srcTimes.has(n.t));
    assert.ok(addedNotes.every((n) => onsets.has(n.t)), "added notes sit on recorded onsets");
    for (const n of addedNotes) {
      assert.ok(t.base.notes.filter((m) => Math.abs(m.t - n.t) <= 500).length <= 10, "density limit");
    }
    assert.deepEqual(T.playabilityProblems(t.chart), []);
  });

  it("Hold Hunter makes holds only where the lane has room, at most two at once", () => {
    const t = T.transformChart(normal, sel([["holdHunter", { amount: 0.8, minHold: 300 }]]));
    const holds = (c: Chart) => c.notes.filter((n) => n.end !== undefined);
    assert.ok(holds(t.chart).length > holds(normal).length + 5);
    for (const h of holds(t.chart)) {
      assert.ok(h.end! - h.t >= 300 || holds(normal).some((o) => o.t === h.t && o.lane === h.lane), "new holds are at least the minimum");
      const overlapping = holds(t.chart).filter((o) => o.t < h.end! && o.end! > h.t).length;
      assert.ok(overlapping <= 2, "at most two holds at once");
    }
    assert.deepEqual(T.playabilityProblems(t.chart), []);
  });

  it("the pipeline never mutates the source, caches by content + settings + seed, and errors are explicit", () => {
    const before = JSON.stringify(hard);
    const s = sel(["doubleTrouble", "holdHunter", "switcheroo"], 4);
    const n0 = T.transformComputations();
    T.transformChart(hard, s);
    T.transformChart(hard, s);
    assert.equal(T.transformComputations(), n0 + 1, "second call served from the cache");
    T.transformChart(hard, R.sanitizeSelection({ ...s, seed: 5 }));
    assert.equal(T.transformComputations(), n0 + 2, "a new seed recomputes");
    assert.equal(JSON.stringify(hard), before, "source chart untouched");
    assert.deepEqual(T.playabilityProblems({ ...hard, notes: [{ t: 1000, lane: 0, end: 2000, type: "hold" }, { t: 1500, lane: 0, type: "tap" }] }).length > 0, true);
    assert.equal(T.transformChart(hard, sel([])).chart, hard, "no chart mods: the original object is played");
  });

  it("transforms stay fast on long charts", () => {
    const long: Chart = { ...hard, id: "long", meta: { ...hard.meta, durationMs: 300000 }, notes: Array.from({ length: 2400 }, (_, i) => ({ t: 1000 + i * 120, lane: (i % 4) as 0 | 1 | 2 | 3, type: "tap" as const })) };
    const t0 = performance.now();
    T.transformChart(long, sel(["doubleTrouble", "holdHunter", "switcheroo"], 9));
    assert.ok(performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)} ms`);
  });
});

describe("runtime and scoring mods", () => {
  it("Hyper, Fade, Sudden, Stealth and Flash produce the right frame state", () => {
    const f = (s: import("../src/core/mods/registry.ts").ModSelection, t = 5000, p = 0.5) => RT.makeRuntime(normal, s, [], { reducedMotion: false }).frame(t, p);
    assert.equal(f(sel([["hyper", { speed: 1.8 }]])).speed, 1.8);
    assert.equal(f(sel([["fade", { at: 0.5 }]])).hidden, 0.5);
    assert.equal(f(sel([["sudden", { hide: 0.3 }]])).sudden, 0.3);
    const st = sel([["stealth", { max: 0.4 }]]);
    assert.equal(f(st, 0, 0).hidden, null, "starts fully visible");
    assert.ok(f(st, 0, 0.5).hidden! > f(st, 0, 1).hidden!, "disappears earlier as the song goes on");
    assert.equal(Math.round(f(st, 0, 1).hidden! * 100), 40);
    const fl = f(sel([["flash", { intensity: 0.7, reduced: "full" }]]));
    assert.equal(fl.flash, 0.7);
    assert.equal(fl.softFlash, false);
    assert.equal(RT.makeRuntime(normal, sel([["flash", { reduced: "full" }]]), [], { reducedMotion: true }).frame(0, 0).softFlash, true, "system reduced motion forces soft flashes");
  });

  it("Chaos: seeded plan, warm-up first, no mutation twice in a row, announced ahead", () => {
    const s = sel([["chaos", { every: "8", pool: "all" }]], 21);
    const plan = RT.chaosPlan(hard, s);
    assert.ok(plan.length > 2);
    assert.equal(plan[0]!.m, "none");
    for (let k = 1; k < plan.length; k++) assert.notEqual(plan[k]!.m, plan[k - 1]!.m);
    assert.deepEqual(RT.chaosPlan(hard, s), plan, "reproducible");
    const rt = RT.makeRuntime(hard, s, [], { reducedMotion: false });
    const b = plan[1]!;
    assert.match(rt.frame(b.t - 1000, 0.3).banner!.text, /^Next:/);
    const after = rt.frame(b.t + 10, 0.3);
    if (b.m === "fade") assert.equal(after.hidden, 0.6);
    if (b.m === "fast") assert.equal(after.speed, 1.35);
  });

  it("Switcheroo switches are announced before they happen", () => {
    const t = T.transformChart(hard, sel([["switcheroo", { every: "8" }]], 2));
    const rt = RT.makeRuntime(t.chart, sel([["switcheroo", { every: "8" }]], 2), t.markers, { reducedMotion: false });
    const m = t.markers[0]!;
    assert.match(rt.frame(m.t - 800, 0.2).banner!.text, /get ready/);
    assert.equal(rt.frame(m.t - 5000, 0.2).banner, null);
  });

  it("Precision tightens windows; fail rules; No Fail only matters with a fail mod", () => {
    const w = RT.windowsFor(DEFAULT_WINDOWS, sel([["precision", { scale: 0.6 }]]));
    assert.equal(w.perfect, Math.round(DEFAULT_WINDOWS.perfect * 0.6));
    assert.equal(RT.windowsFor(DEFAULT_WINDOWS, sel([])), DEFAULT_WINDOWS);
    assert.equal(RT.failsOn(sel(["suddenDeath"]), "miss"), true);
    assert.equal(RT.failsOn(sel(["suddenDeath"]), "good"), false);
    assert.equal(RT.failsOn(sel(["perfect"]), "great"), true);
    assert.deepEqual(R.warnings(sel(["noFail"])), ["No Fail: No effect without Sudden Death or Perfect."]);
    assert.deepEqual(R.warnings(sel(["noFail", "suddenDeath"])), []);
  });
});

describe("compatibility, identity and records", () => {
  it("conflicts are explained and only resolved on request; old saves migrate", () => {
    const s = sel(["mirror"]);
    assert.equal(R.toggleMod(s, "shuffle"), null, "blocked, not silently changed");
    assert.match(R.conflictsFor(s, "shuffle")[0]!.reason, /rearranges/);
    assert.deepEqual(R.toggleMod(s, "shuffle", true)!.mods.map((m) => m.id), ["shuffle"]);
    assert.deepEqual(R.sanitizeSelection(["random", "hidden", "suddenDeath", "perfect"]).mods.map((m) => m.id), ["shuffle", "fade", "suddenDeath"], "legacy ids; the first of two conflicting kept");
    assert.equal(R.sanitizeSelection({ mods: [{ id: "hyper", settings: { speed: 99 } }] }).mods[0]!.settings["speed"], 2.5, "settings clamped");
  });

  it("scoring identity: normal for standard/cosmetic mods, own key for rule-changing ones (settings and seed included)", () => {
    assert.equal(R.scoringIdentity(sel(["mirror", "hyper", "fade", "flash", "suddenDeath"])), null);
    const a = R.scoringIdentity(sel([["precision", { scale: 0.7 }]]))!;
    assert.notEqual(a.key, R.scoringIdentity(sel([["precision", { scale: 0.6 }]]))!.key);
    assert.equal(a.key, R.scoringIdentity(sel([["precision", { scale: 0.7 }]], 99))!.key, "unseeded mods ignore the seed");
    assert.notEqual(R.scoringIdentity(sel(["shuffle"], 1))!.key, R.scoringIdentity(sel(["shuffle"], 2))!.key, "seeded mods include it");
  });

  it("modded records never touch normal ones; a modded ghost reproduces from its stored selection", () => {
    mem.clear();
    const s = sel([["doubleTrouble", { amount: 0.5, maxNps: 12 }], "precision"], 6);
    const t = T.transformChart(normal, s);
    const id = T.identityChart(normal, t, s);
    assert.ok(id.label && id.chart.id !== normal.id);
    recordRun(normal, { score: 500000, accuracy: 0.8, maxCombo: 50, grade: "C", fullCombo: false }, 1);
    recordRun(id.chart, { score: 900000, accuracy: 0.95, maxCombo: 300, grade: "S", fullCombo: false, mods: R.selectionLabel(s) }, 2);
    assert.equal(bestFor(normal)!.best.score, 500000, "normal PB unchanged");
    assert.equal(bestFor(id.chart)!.best.score, 900000);
    // Play the transformed chart, record it, then rebuild the chart from the stored selection and replay.
    const events: import("../src/core/gameplay/ghost.ts").GhostEvent[] = [];
    const sess = new GameSession(t.chart, { windows: RT.windowsFor(DEFAULT_WINDOWS, s), rules: DEFAULT_RULES, tailWindowScale: 1.5, onJudgement: (_l, j, part, delta, i) => events.push({ note: t.index[i]!, part, j, delta }) });
    t.chart.notes.forEach((n, i) => {
      if (i % 9 === 4) return;
      sess.press(n.lane, n.t + t.chart.timing.offsetMs + 10);
      sess.release(n.lane, (n.end ?? n.t + 40) + t.chart.timing.offsetMs + 10);
    });
    sess.update(Infinity);
    saveGhost(id.chart, { score: sess.score.score, accuracy: sess.score.accuracy, maxCombo: sess.score.maxCombo, fullCombo: false, mods: s.mods.map((m) => m.id), selection: s, events });
    const stored = ghostsFor(id.chart)[0]!.run;
    assert.deepEqual(stored.selection, s);
    const again = T.identityChart(normal, T.transformChart(normal, stored.selection!), stored.selection!).chart;
    const tl = buildTimeline(again, stored, DEFAULT_RULES);
    assert.equal(tl.score[tl.score.length - 1], sess.score.score, "replay reproduces the run's score");
    assert.equal(ghostsFor(normal).length, 0, "no ghost leaks into normal records");
  });
});

describe("mod presets", () => {
  it("built-ins are protected; your presets save real values and can be renamed, duplicated, deleted, exported and imported", () => {
    mem.clear();
    assert.ok(P.BUILTIN_MOD_PRESETS.length >= 6);
    assert.throws(() => P.saveModPreset("Speed", sel([])), /built-in/);
    assert.throws(() => P.deleteModPreset("Chaos"), /can't be deleted/);
    const mine = P.saveModPreset("Night", sel([["hyper", { speed: 2 }], "fade"], 42));
    assert.equal(P.userModPresets()[0]!.selection.mods[0]!.settings["speed"], 2);
    assert.equal(P.userModPresets()[0]!.selection.seed, 42);
    P.renameModPreset("Night", "Late");
    assert.equal(P.userModPresets()[0]!.name, "Late");
    const dup = P.duplicateModPreset("Late");
    assert.equal(dup.name, "Late 2");
    const text = P.exportModPreset(mine);
    const back = P.importModPreset(text);
    assert.deepEqual(back.selection, mine.selection);
    assert.throws(() => P.importModPreset("{}"), /isn't a spotify!mania mod preset/);
    P.deleteModPreset("Late 2");
    assert.deepEqual(P.userModPresets().map((p) => p.name), ["Late"]);
  });
});
