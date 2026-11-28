import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateChart, type Chart, type Note } from "../src/core/chart/chart.ts";
import { DEFAULT_WINDOWS, judgeOffset, validateWindows } from "../src/core/judgement/judgement.ts";
import { DEFAULT_RULES, ScoreKeeper, grade } from "../src/core/scoring/scoring.ts";
import { GameSession, NoteState } from "../src/core/gameplay/session.ts";
import { Game } from "../src/core/gameplay/game.ts";
import { SimulatedClock } from "../src/core/timing/clock.ts";
import { createTestChart, createTestCharts } from "../src/charts/test-chart.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings/settings.ts";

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
const session = (notes: Note[]) =>
  new GameSession(chart(notes), { windows: W, rules: DEFAULT_RULES, tailWindowScale: 1.5 });

describe("judgement", () => {
  it("classifies by window, inclusive edges, early/late", () => {
    assert.equal(judgeOffset(0, W), "perfect");
    assert.equal(judgeOffset(-25, W), "perfect");
    assert.equal(judgeOffset(26, W), "great");
    assert.equal(judgeOffset(-55, W), "great");
    assert.equal(judgeOffset(95, W), "good");
    assert.equal(judgeOffset(96, W), "miss"); // late
    assert.equal(judgeOffset(-140, W), "miss"); // early miss
    assert.equal(judgeOffset(-141, W), null); // ghost tap
  });
  it("validates window ordering", () => {
    assert.deepEqual(validateWindows(W), []);
    assert.equal(validateWindows({ perfect: 60, great: 50, good: 90, earlyMiss: 120 }).length, 1);
  });
});

describe("chart validation", () => {
  it("rejects unsorted, overlapping, bad holds and out-of-range lanes", () => {
    assert.deepEqual(validateChart(chart([{ t: 0, lane: 0 }, { t: 10, lane: 1 }])), []);
    assert.equal(validateChart(chart([{ t: 10, lane: 0 }, { t: 0, lane: 1 }])).length, 1);
    assert.equal(validateChart(chart([{ t: 0, lane: 0, end: 500 }, { t: 300, lane: 0 }])).length, 1);
    assert.equal(validateChart(chart([{ t: 100, lane: 0, end: 100 }])).length, 1);
    assert.equal(validateChart(chart([{ t: 0, lane: 4 as 0 }])).length, 1);
  });
});

describe("scoring", () => {
  it("tracks score, combo, max combo and accuracy", () => {
    const s = new ScoreKeeper(DEFAULT_RULES, 4);
    s.record("perfect");
    s.record("great");
    s.record("miss");
    s.record("good");
    assert.deepEqual(s.counts, { perfect: 1, great: 1, good: 1, miss: 1 });
    assert.equal(s.maxCombo, 2);
    assert.equal(s.combo, 1);
    assert.equal(s.score, Math.round((1_000_000 * 2.15) / 4));
    assert.ok(Math.abs(s.accuracy - 2.15 / 4) < 1e-9);
    assert.equal(s.progression.length, 4);
  });
});

describe("session: taps", () => {
  it("hits the right lane once; second press is a ghost tap", () => {
    const s = session([{ t: 1000, lane: 0 }]);
    s.press(1, 1000); // wrong lane
    assert.equal(s.score.judged, 0);
    s.press(0, 1010);
    s.press(0, 1020);
    assert.equal(s.score.counts.perfect, 1);
    assert.equal(s.score.judged, 1);
    assert.ok(s.complete);
  });
  it("misses notes that pass the window, exactly once", () => {
    const s = session([{ t: 1000, lane: 2 }]);
    s.update(1095);
    assert.equal(s.score.judged, 0);
    s.update(1096);
    s.update(2000);
    assert.equal(s.score.counts.miss, 1);
    assert.equal(s.score.judged, 1);
  });
  it("early press within earlyMiss misses; earlier is ignored", () => {
    const s = session([{ t: 1000, lane: 0 }, { t: 2000, lane: 1 }]);
    s.press(0, 800); // 200 ms early: ghost
    assert.equal(s.score.judged, 0);
    s.press(0, 880); // 120 ms early: miss
    assert.equal(s.score.counts.miss, 1);
    s.press(1, 2000);
    assert.equal(s.score.counts.perfect, 1);
  });
  it("a late press misses the old note and hits the next in that lane", () => {
    const s = session([{ t: 1000, lane: 0 }, { t: 1150, lane: 0 }]);
    s.press(0, 1140); // 140 late for #0, 10 early for #1
    assert.equal(s.score.counts.miss, 1);
    assert.equal(s.score.counts.perfect, 1);
  });
  it("judges simultaneous notes independently", () => {
    const s = session([{ t: 1000, lane: 0 }, { t: 1000, lane: 3 }]);
    s.press(0, 1000);
    s.press(3, 1040);
    assert.equal(s.score.counts.perfect, 1);
    assert.equal(s.score.counts.great, 1);
  });
});

describe("session: holds", () => {
  const hold = [{ t: 1000, lane: 1 as const, end: 2000 }, { t: 2500, lane: 1 as const }];
  it("judges release timing at the hold end (windows x1.5)", () => {
    const s = session(hold);
    s.press(1, 1000);
    assert.equal(s.state[0], NoteState.Holding);
    s.update(2000);
    assert.equal(s.state[0], NoteState.Holding);
    s.release(1, 2010); // +10 ms: perfect (<= 37.5)
    assert.equal(s.state[0], NoteState.Done);
    assert.equal(s.score.holds.completed, 1);
    assert.equal(s.score.counts.perfect, 2); // head + tail
  });
  it("early and late releases get timing judgements", () => {
    const early = session(hold);
    early.press(1, 1000);
    early.release(1, 1950); // -50: great (<= 82.5)
    assert.equal(early.score.counts.great, 1);
    const late = session(hold);
    late.press(1, 1000);
    late.release(1, 2120); // +120: good (<= 142.5)
    assert.equal(late.score.counts.good, 1);
    const veryLate = session(hold);
    veryLate.press(1, 1000);
    veryLate.release(1, 2400); // input arrived after auto-complete point: still a late good
    assert.equal(veryLate.score.counts.good, 1);
    assert.equal(veryLate.score.holds.completed, 1);
  });
  it("holding far past the end resolves as a late Good", () => {
    const s = session(hold);
    s.press(1, 1000);
    s.update(2143);
    assert.equal(s.score.counts.good, 1);
    assert.equal(s.score.holds.completed, 1);
    s.release(1, 2200); // no extra judgement
    assert.equal(s.score.judged, 2);
  });
  it("detects early release", () => {
    const s = session(hold);
    s.press(1, 1000);
    s.release(1, 1500);
    assert.equal(s.state[0], NoteState.Dropped);
    assert.equal(s.score.holds.dropped, 1);
    assert.equal(s.score.counts.miss, 1);
    assert.equal(s.score.combo, 0);
    s.press(1, 2500); // next note still works
    assert.equal(s.score.counts.perfect, 2);
  });
  it("detects a missed hold start (head + tail miss)", () => {
    const s = session(hold);
    s.update(1200);
    assert.equal(s.score.holds.missed, 1);
    assert.equal(s.score.counts.miss, 2);
    s.press(1, 1300); // pressing during the dead body does nothing
    assert.equal(s.score.judged, 2);
  });
  it("lane presses during another lane's hold are unaffected", () => {
    const s = session([{ t: 1000, lane: 0, end: 2000 }, { t: 1500, lane: 1 }]);
    s.press(0, 1000);
    s.press(1, 1500);
    s.release(0, 2000);
    assert.equal(s.score.counts.perfect, 3);
    assert.ok(s.complete);
  });
});

describe("game state machine", () => {
  const notes: Note[] = [{ t: 500, lane: 0 }, { t: 1000, lane: 1, end: 1500 }];
  it("idle → countdown → playing → finished, with timestamp-driven time", () => {
    const phases: string[] = [];
    const g = new Game(chart(notes, 2000), { countdownMs: 1000, endDelayMs: 200, onPhaseChange: (p) => phases.push(p) });
    g.start(0);
    assert.equal(g.phase, "countdown");
    assert.equal(g.songTime(500), -500);
    g.tick(1000);
    assert.equal(g.phase, "playing");
    g.input(0, true, 1500, 1500); // song time 500
    g.input(0, false, 1520, 1520);
    g.input(1, true, 2000, 2000);
    g.input(1, false, 2500, 2500); // release exactly at hold end (t=1500)
    g.tick(3100); // > durationMs (2000)
    assert.equal(g.phase, "finished");
    assert.deepEqual(phases, ["countdown", "playing", "finished"]);
    assert.equal(g.session.score.counts.perfect, 3);
  });
  it("pause freezes song time; resume rewinds by the countdown and continues from the pause point", () => {
    const g = new Game(chart(notes, 2000), { countdownMs: 1000 });
    g.start(0);
    g.tick(1100); // playing, t=100
    g.pause(1200);
    assert.equal(g.songTime(5000), 200);
    g.resume(5000);
    assert.equal(g.phase, "countdown");
    g.tick(5500);
    assert.equal(g.songTime(5500), -300, "notes scroll back in during the countdown");
    g.tick(6000);
    assert.equal(g.phase, "playing");
    assert.equal(g.songTime(6100), 300);
  });
  it("releasing a hold while paused drops it on resume", () => {
    const g = new Game(chart(notes, 2000), { countdownMs: 1000 });
    g.start(0);
    g.tick(1000);
    g.input(1, true, 2000, 2000); // hold head at t=1000
    g.pause(2100);
    g.input(1, false, 2200, 2200);
    g.resume(3000);
    g.tick(4000);
    assert.equal(g.session.score.holds.dropped, 1);
  });
  it("restart resets the session and ignores input outside playing", () => {
    const g = new Game(chart(notes, 2000), { countdownMs: 1000 });
    g.input(0, true, 0, 0); // idle: ignored
    g.start(0);
    g.tick(1000);
    g.input(0, true, 1500, 1500);
    assert.equal(g.session.score.judged, 1);
    g.restart(2000);
    assert.equal(g.phase, "countdown");
    assert.equal(g.session.score.judged, 0);
  });
});

describe("test chart", () => {
  const c = createTestChart();
  it("is valid and about 60 s long", () => {
    assert.deepEqual(validateChart(c), []);
    const last = Math.max(...c.notes.map((n) => n.end ?? n.t));
    assert.ok(last > 55_000 && last <= 60_000, `last note at ${last}`);
  });
  it("covers all lanes, chords, repeated notes and holds", () => {
    assert.deepEqual(new Set(c.notes.map((n) => n.lane)), new Set([0, 1, 2, 3]));
    assert.ok(c.notes.some((n, i) => i > 0 && n.t === c.notes[i - 1]!.t), "has simultaneous notes");
    assert.ok(c.notes.filter((n) => n.end !== undefined).length >= 10, "has holds");
    const byLane = [0, 1, 2, 3].map((l) => c.notes.filter((n) => n.lane === l));
    assert.ok(byLane.some((l) => l.some((n, i) => i > 0 && n.t - l[i - 1]!.t < 300)), "has repeated notes");
  });
  it("plays to completion with perfect inputs", () => {
    const s = new GameSession(c, { windows: W, rules: DEFAULT_RULES, tailWindowScale: 1.5 });
    const events = c.notes.flatMap((n) => [
      { t: n.t, lane: n.lane, down: true },
      ...(n.end !== undefined ? [{ t: n.end, lane: n.lane, down: false }] : []),
    ]);
    events.sort((a, b) => a.t - b.t || Number(a.down) - Number(b.down)); // releases first
    for (const e of events) {
      s.update(e.t); // as the frame loop would
      if (e.down) s.press(e.lane, e.t);
      else s.release(e.lane, e.t);
    }
    s.update(60_000);
    assert.ok(s.complete);
    assert.equal(s.score.counts.miss, 0);
    assert.equal(s.score.score, 1_000_000);
  });
});

describe("phase 3 additions", () => {
  it("easy chart is valid and lighter", () => {
    const [easy, normal] = createTestCharts();
    assert.deepEqual(validateChart(easy!), []);
    assert.ok(easy!.notes.length < normal!.notes.length * 0.7);
    assert.ok(!easy!.notes.some((n, i) => i > 0 && n.t === easy!.notes[i - 1]!.t), "no chords");
  });
  it("grades accuracy and tracks timing offsets", () => {
    assert.equal(grade(1), "SS");
    assert.equal(grade(0.951), "S");
    assert.equal(grade(0.5), "D");
    const k = new ScoreKeeper(DEFAULT_RULES, 3);
    k.record("perfect", -10);
    k.record("great", 40);
    k.record("miss", 200);
    assert.equal(k.meanOffset, 15);
    assert.equal(k.late, 1);
    assert.equal(k.early, 0);
    assert.equal(k.fullCombo, false);
  });
  it("sanitises stored settings", () => {
    assert.deepEqual(sanitizeSettings(null), { ...DEFAULT_SETTINGS, windows: { ...DEFAULT_SETTINGS.windows } });
    const s = sanitizeSettings({ scrollSpeed: 99, effects: "loud", windows: { perfect: 90, great: 50, good: 95, earlyMiss: 140 }, practiceRate: 0.3 });
    assert.equal(s.scrollSpeed, 3);
    assert.equal(s.effects, "full");
    assert.deepEqual(s.windows, DEFAULT_SETTINGS.windows);
    assert.equal(s.practiceRate, DEFAULT_SETTINGS.practiceRate);
  });
  it("practice rate slows song time and keeps a 3 s real-time lead-in", () => {
    const clock = new SimulatedClock();
    clock.rate = 0.5;
    const g = new Game(chart([{ t: 500, lane: 0 }], 2000), { clock, countdownMs: 3000 });
    g.start(0);
    assert.equal(g.countdownRemaining(1000), 2000);
    g.tick(3000);
    assert.equal(g.phase, "playing");
    assert.equal(g.songTime(4000), 500);
  });
});
