// Phase 9 QA: edge cases found while auditing judging, holds, scoring, game
// state, chart validation and remembered library choices.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateChart, type Chart, type Note } from "../src/core/chart/chart.ts";
import { DEFAULT_WINDOWS } from "../src/core/judgement/judgement.ts";
import { DEFAULT_RULES } from "../src/core/scoring/scoring.ts";
import { GameSession, NoteState } from "../src/core/gameplay/session.ts";
import { Game } from "../src/core/gameplay/game.ts";
import { SimulatedClock } from "../src/core/timing/clock.ts";
import { effectiveSort, loadLibraryPrefs, saveLibraryPrefs } from "../src/ui/library-model.ts";
import { MAX_LIST_TRACKS, fetchAllPages } from "../src/integration/spicetify/library.ts";

const W = DEFAULT_WINDOWS; // perfect 25, great 55, good 95, earlyMiss 140

function chart(notes: Note[], durationMs = 10_000): Chart {
  return {
    format: "spotify-mania-chart",
    version: 1,
    meta: { trackId: "t", title: "t", artist: "a", durationMs, difficulty: "x", source: "synthetic" },
    timing: { offsetMs: 0, bpm: [] },
    notes,
  };
}
function session(notes: Note[], durationMs = 20_000) {
  const log: string[] = [];
  const s = new GameSession(chart(notes, durationMs), {
    windows: W,
    rules: DEFAULT_RULES,
    tailWindowScale: 1.5,
    onJudgement: (lane, j, part, _d, i) => log.push(`${i}:${lane}:${part}:${j}`),
  });
  return { s, log };
}

describe("QA · fast and dense patterns", () => {
  it("a jack 60 ms apart needs one press per note; one press never hits two", () => {
    const { s, log } = session([
      { t: 1000, lane: 0 },
      { t: 1060, lane: 0 },
      { t: 1120, lane: 0 },
    ]);
    s.press(0, 1000);
    s.release(0, 1010);
    assert.deepEqual(log, ["0:0:tap:perfect"]);
    s.press(0, 1062);
    s.press(0, 1121); // still "down" in the engine's view is the input layer's job; the session judges presses
    assert.deepEqual(log, ["0:0:tap:perfect", "1:0:tap:perfect", "2:0:tap:perfect"]);
    assert.ok(s.complete);
  });

  it("an early press on a jack takes the nearest pending note, not a later one", () => {
    const { s, log } = session([
      { t: 1000, lane: 2 },
      { t: 1080, lane: 2 },
    ]);
    s.press(2, 1050); // 50 ms late for #0 (great), 30 ms early for #1
    assert.deepEqual(log, ["0:2:tap:great"]);
  });

  it("a tap straight after a hold end in the same lane is judged on its own", () => {
    const { s, log } = session([
      { t: 1000, lane: 1, end: 1400 },
      { t: 1450, lane: 1 },
    ]);
    s.press(1, 1000);
    s.release(1, 1405);
    s.press(1, 1452);
    assert.deepEqual(log, ["0:1:head:perfect", "0:1:tail:perfect", "1:1:tap:perfect"]);
  });

  it("a five-note chord across lanes resolves each lane independently, including a miss", () => {
    const { s, log } = session([
      { t: 2000, lane: 0 },
      { t: 2000, lane: 1 },
      { t: 2000, lane: 2 },
      { t: 2000, lane: 3 },
    ]);
    s.press(0, 1990);
    s.press(1, 2030);
    s.press(3, 2090);
    s.update(2200); // lane 2 never pressed
    assert.deepEqual([...log].sort(), ["0:0:tap:perfect", "1:1:tap:great", "2:2:tap:miss", "3:3:tap:good"]);
    assert.ok(s.complete);
  });
});

describe("QA · scoring", () => {
  it("all-perfect reaches exactly the maximum score, accuracy 100 % and a full combo", () => {
    const notes: Note[] = [];
    for (let i = 0; i < 40; i++) notes.push(i % 5 === 0 ? { t: 1000 + i * 300, lane: (i % 4) as 0, end: 1000 + i * 300 + 200 } : { t: 1000 + i * 300, lane: (i % 4) as 0 });
    const { s } = session(notes);
    for (const n of notes) {
      s.press(n.lane, n.t);
      s.release(n.lane, n.end ?? n.t + 10);
    }
    assert.ok(s.complete);
    assert.equal(s.score.score, DEFAULT_RULES.maxScore);
    assert.equal(s.score.accuracy, 1);
    assert.equal(s.score.fullCombo, true);
    assert.equal(s.score.maxCombo, s.score.combo);
  });

  it("a miss breaks the combo, keeps the max combo and removes the full combo", () => {
    const { s } = session([
      { t: 1000, lane: 0 },
      { t: 1200, lane: 1 },
      { t: 1400, lane: 2 },
      { t: 1600, lane: 3 },
    ]);
    s.press(0, 1000);
    s.press(1, 1200);
    s.update(1600); // lane 2 missed
    s.press(3, 1600);
    assert.equal(s.score.maxCombo, 2);
    assert.equal(s.score.combo, 1);
    assert.equal(s.score.fullCombo, false);
    assert.ok(s.score.score < DEFAULT_RULES.maxScore);
  });
});

describe("QA · game state", () => {
  function game(notes: Note[]) {
    const clock = new SimulatedClock();
    const g = new Game(chart(notes, 3000), { clock, countdownMs: 0, endDelayMs: 200 });
    return g;
  }

  it("a hold kept down through pause and resume continues and completes", () => {
    const g = new Game(chart([{ t: 500, lane: 0, end: 1500 }], 3000), { clock: new SimulatedClock(), countdownMs: 1000, endDelayMs: 200 });
    g.start(0);
    g.tick(1000); // lead-in over: song time 0
    g.input(0, true, 1500, 1500); // song 500: head
    g.pause(1800); // song 800
    g.resume(5000); // resume countdown 1000 ms (clock frozen)
    g.tick(6000);
    assert.equal(g.phase, "playing");
    g.input(0, false, 6700, 6700); // song 800 + 700 = 1500: tail
    assert.equal(g.session.state[0], NoteState.Done);
    assert.equal(g.session.score.holds.completed, 1);
  });

  it("finishes after the last note plus the end delay, and restart gives a clean session", () => {
    const g = game([{ t: 100, lane: 0 }]);
    g.start(0);
    g.tick(0);
    g.input(0, true, 100, 100);
    g.tick(250);
    assert.equal(g.phase, "playing");
    g.tick(3001);
    assert.equal(g.phase, "finished");
    const before = g.session;
    g.restart(4000);
    assert.ok(g.session !== before);
    assert.equal(g.session.score.judged, 0);
    assert.equal(g.session.score.combo, 0);
  });

  it("inputs during countdown, pause and after the finish are not judged", () => {
    const g = new Game(chart([{ t: 0, lane: 0 }, { t: 400, lane: 1 }], 1000), { clock: new SimulatedClock(), countdownMs: 500, endDelayMs: 100 });
    g.start(0);
    g.input(0, true, 100, 100); // countdown
    assert.equal(g.session.score.judged, 0);
    g.input(0, false, 120, 120);
    g.tick(500);
    g.pause(600);
    g.input(1, true, 900, 900); // paused at song 100
    assert.equal(g.session.score.judged, 0);
  });
});

describe("QA · chart validation of hostile numbers", () => {
  const base = chart([{ t: 1000, lane: 0 }]);
  const bad = (notes: unknown[]) => validateChart({ ...base, notes } as Chart);
  it("rejects NaN, infinite and negative times, fractional or out-of-range lanes, and inverted holds", () => {
    for (const n of [
      { t: Number.NaN, lane: 0 },
      { t: Number.POSITIVE_INFINITY, lane: 0 },
      { t: -5, lane: 0 },
      { t: 100, lane: 4 },
      { t: 100, lane: -1 },
      { t: 100, lane: 1.5 },
      { t: 100, lane: 0, end: 100 },
      { t: 100, lane: 0, end: 50 },
      { t: 100, lane: 0, end: Number.NaN },
    ]) {
      assert.ok(bad([n]).length > 0, `accepted ${JSON.stringify(n)} (${String(n.t)}, ${String(n.end)})`);
    }
    assert.deepEqual(validateChart(base), []);
  });
});

describe("QA · remembered library choices", () => {
  it("saves and restores filter, sort and view, and rejects junk", () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const d = { filter: "all", sort: "recents", view: "grid" } as const;
    assert.deepEqual(loadLibraryPrefs("k", d), d);
    saveLibraryPrefs("k", { filter: "album", sort: "alpha", view: "list" });
    assert.deepEqual(loadLibraryPrefs("k", d), { filter: "album", sort: "alpha", view: "list" });
    mem.set("k", JSON.stringify({ filter: "<x>", sort: 5, view: "huge" }));
    assert.deepEqual(loadLibraryPrefs("k", d), d);
    mem.set("k", "{broken");
    assert.deepEqual(loadLibraryPrefs("k", d), d);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("an unavailable sort is skipped for the current view but never overwrites the choice", () => {
    assert.equal(effectiveSort("added", ["recents", "alpha"]), "recents");
    assert.equal(effectiveSort("alpha", ["recents", "alpha"]), "alpha");
    assert.equal(effectiveSort("added", []), "alpha");
  });
});

describe("QA · ending a run early", () => {
  it("a hold still held when the run ends early is dropped, not completed", () => {
    const g = new Game(chart([{ t: 500, lane: 2, end: 4000 }, { t: 6000, lane: 0 }], 8000), { clock: new SimulatedClock(), countdownMs: 0, endDelayMs: 200 });
    g.start(0);
    g.tick(0);
    g.input(2, true, 500, 500); // head
    g.end(1500); // song stops mid-hold
    assert.equal(g.phase, "finished");
    assert.equal(g.session.score.holds.completed, 0);
    assert.equal(g.session.score.holds.dropped, 1);
    assert.equal(g.session.state[0], NoteState.Dropped);
    assert.equal(g.session.state[1], NoteState.Done); // the unplayed tap counts as a miss
    assert.equal(g.session.score.counts.miss, 2); // dropped tail + unplayed tap
  });
});

describe("QA · long playlists", () => {
  const fake = (n: number, opts: { total?: boolean; ignoreOffset?: boolean; cap?: number } = {}) => {
    const calls: number[] = [];
    const fetchPage = async (offset: number, limit: number) => {
      calls.push(offset);
      const start = opts.ignoreOffset ? 0 : offset;
      const size = Math.min(limit, opts.cap ?? limit);
      const items = Array.from({ length: Math.max(0, Math.min(size, n - start)) }, (_, k) => ({ uri: `spotify:track:${start + k}` }));
      return opts.total ? { items, totalLength: n } : { items };
    };
    return { calls, fetchPage };
  };
  it("loads every page past 500 tracks", async () => {
    const { fetchPage, calls } = fake(1234, { total: true });
    const all = await fetchAllPages(fetchPage);
    assert.equal(all.length, 1234);
    assert.deepEqual(calls, [0, 500, 1000]);
  });
  it("works without a reported total, and when the API returns smaller pages than asked", async () => {
    const { fetchPage } = fake(730, { cap: 100 });
    assert.equal((await fetchAllPages(fetchPage)).length, 730);
  });
  it("stops if the API ignores the offset, and at the safety cap", async () => {
    const a = fake(800, { ignoreOffset: true });
    assert.equal((await fetchAllPages(a.fetchPage)).length, 500);
    const b = fake(50_000);
    assert.equal((await fetchAllPages(b.fetchPage)).length, MAX_LIST_TRACKS);
  });
});

describe("QA · startup screen setting", () => {
  it("defaults to full and only accepts full, quick or off", async () => {
    const { DEFAULT_SETTINGS, sanitizeSettings } = await import("../src/settings/settings.ts");
    assert.equal(DEFAULT_SETTINGS.bootScreen, "full");
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, bootScreen: "quick" }).bootScreen, "quick");
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, bootScreen: "always" }).bootScreen, "full");
  });
});

describe("QA · album colour and pulse fallback", () => {
  it("normalises any cover colour into a readable glow and finds the dominant vivid colour", async () => {
    const { glowColor, dominantColor } = await import("../src/shell/art-tint.ts");
    const lightness = (h: string) => { const n = parseInt(h.slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return (Math.max(...c) + Math.min(...c)) / 510; };
    for (const c of [[5, 5, 10], [250, 250, 250], [120, 0, 0], [30, 200, 90]] as [number, number, number][]) {
      const g = glowColor(c);
      assert.match(g, /^#[0-9a-f]{6}$/);
      assert.ok(lightness(g) >= 0.54 && lightness(g) <= 0.69, `${c} -> ${g}`);
    }
    // 70% dull grey, 30% vivid red: the vivid colour wins; near-black/white pixels are ignored.
    const px: number[] = [];
    for (let i = 0; i < 70; i++) px.push(128, 128, 128, 255);
    for (let i = 0; i < 30; i++) px.push(220, 30, 40, 255);
    for (let i = 0; i < 100; i++) px.push(0, 0, 0, 255);
    const d = dominantColor(new Uint8ClampedArray(px))!;
    assert.ok(d[0] > 200 && d[1] < 60, `got ${d}`);
    assert.equal(dominantColor(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255])), null);
  });

  it("builds a beat grid from a trusted chart tempo, and refuses an unsure one", async () => {
    const { pulseFromChart } = await import("../src/shell/music-pulse.ts");
    const notes: Note[] = [];
    for (let i = 0; i < 40; i++) notes.push({ t: 1000 + i * 500, lane: (i % 4) as 0 });
    const c = { ...chart(notes, 30_000), timing: { offsetMs: 20, bpm: [{ t: 1000, bpm: 120 }] } };
    const p = pulseFromChart(c)!;
    assert.equal(p.beats[0], 1020);
    assert.equal(p.beats[1]! - p.beats[0]!, 500);
    assert.ok(p.energy.values.some((v) => v === 1) && p.energy.values.every((v) => v >= 0 && v <= 1));
    const unsure = { ...c, meta: { ...c.meta, generator: { name: "g", version: "1", analysis: { bpm: 120, bpmConfidence: 0.3, onsets: 0, method: "x" } } } };
    assert.equal(pulseFromChart(unsure), null);
    assert.equal(pulseFromChart({ ...c, timing: { offsetMs: 0, bpm: [] } }), null);
  });
});
