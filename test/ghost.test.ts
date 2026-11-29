// Ghost rival: recordings are real judged runs; replaying them must reproduce
// the run exactly, line up with lane mods and offsets, and storage must label
// ghosts honestly and only for the exact chart version.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

const { GameSession } = await import("../src/core/gameplay/session.ts");
const { DEFAULT_RULES } = await import("../src/core/scoring/scoring.ts");
const { DEFAULT_WINDOWS } = await import("../src/core/judgement/judgement.ts");
const { buildTimeline, decodeEvents, encodeEvents, ghostAt, LeadTracker } = await import("../src/core/gameplay/ghost.ts");
const { transformChart } = await import("../src/core/mods/transforms.ts");
const { sanitizeSelection } = await import("../src/core/mods/registry.ts");
const { ghostsFor, pickGhost, saveGhost, setGhostChoice } = await import("../src/ui/ghosts.ts");
const { recordRun } = await import("../src/ui/best-scores.ts");
type Chart = import("../src/core/chart/chart.ts").Chart;
type GhostEvent = import("../src/core/gameplay/ghost.ts").GhostEvent;

const chart = (offsetMs = 0, id = "ghost-test"): Chart => ({
  format: "spotify-mania-chart",
  version: 2,
  id,
  meta: { trackId: null, title: "G", artist: "A", durationMs: 20000, difficulty: "Normal", source: "builtin" },
  timing: { offsetMs, bpm: [{ t: 0, bpm: 120 }] },
  notes: [
    ...Array.from({ length: 24 }, (_, i) => ({ t: 1000 + i * 250, lane: (i % 4) as 0 | 1 | 2 | 3 })),
    { t: 8000, lane: 1 as const, end: 9000 },
  ],
} as Chart);

/** Plays a chart with real presses (offsets per note, some skipped) and records it as the game screen does. */
function play(c: Chart, offsets: (i: number) => number | null, origIndex?: Int32Array) {
  const events: GhostEvent[] = [];
  const s = new GameSession(c, { windows: DEFAULT_WINDOWS, rules: DEFAULT_RULES, tailWindowScale: 1.5, onJudgement: (_l, j, part, delta, i) => events.push({ note: origIndex ? origIndex[i]! : i, part, j, delta }) });
  const off = c.timing.offsetMs;
  c.notes.forEach((n, i) => {
    const d = offsets(i);
    if (d === null) return;
    s.update(n.t + off + d);
    s.press(n.lane, n.t + off + d);
    if (n.end !== undefined) s.release(n.lane, n.end + off + d);
    else s.release(n.lane, n.t + off + d + 40);
  });
  s.update(Infinity);
  return { session: s, events };
}

describe("ghost recording and replay", () => {
  it("replaying a recorded run reproduces its score, combo and judgements exactly", () => {
    const c = chart();
    const { session, events } = play(c, (i) => (i % 7 === 3 ? null : [0, 18, -35, 60, -80][i % 5]!));
    const tl = buildTimeline(c, { events: decodeEvents(encodeEvents(events)) }, DEFAULT_RULES);
    assert.equal(tl.score[tl.score.length - 1], session.score.score);
    assert.equal(tl.maxCombo, session.score.maxCombo);
    assert.deepEqual({ ...tl.counts }, { ...session.score.counts });
    assert.equal(tl.complete, true);
    assert.ok(session.score.counts.miss > 0, "the run really has misses");
    // At any time the ghost's state is the state the run had then (monotone, starts at zero).
    assert.equal(ghostAt(tl, 0).score, 0);
    let last = 0;
    for (let t = 0; t < 10000; t += 250) {
      const g = ghostAt(tl, t);
      assert.ok(g.score >= last);
      last = g.score;
    }
  });

  it("ghost times are chart time: a chart offset shifts them, timing deltas keep their sign", () => {
    const a = buildTimeline(chart(0), { events: play(chart(0), () => -20).events }, DEFAULT_RULES);
    const b = buildTimeline(chart(150), { events: play(chart(150), () => -20).events }, DEFAULT_RULES);
    assert.equal(b.times[0]! - a.times[0]!, 150);
    assert.equal(a.times[0], 1000 - 20, "pressed 20 ms early");
  });

  it("with Mirror, Shuffle or Switcheroo the recording still refers to the original notes", () => {
    const c = chart();
    for (const mods of [["mirror"], ["shuffle"], ["switcheroo"]]) {
      const t = transformChart(c, sanitizeSelection({ seed: 7, mods }));
      const played = t.chart;
      const orig = t.index;
      assert.ok([...orig].every((i) => i >= 0), "every played note maps back");
      const { session, events } = play(played, () => 0, orig);
      // Replaying against the ORIGINAL chart gives the same result.
      const tl = buildTimeline(c, { events }, DEFAULT_RULES);
      assert.equal(tl.score[tl.score.length - 1], session.score.score);
      for (const e of events) assert.ok(c.notes[e.note], "index exists in the original chart");
    }
  });

  it("events that don't fit the chart are dropped; a cut-short run is flagged", () => {
    const c = chart();
    const { events } = play(c, () => 0);
    const tl = buildTimeline(c, { events: [...events.slice(0, 10), { note: 999, part: "tap", j: "perfect", delta: 0 }, { note: 0, part: "tail", j: "perfect", delta: 0 }] }, DEFAULT_RULES);
    assert.equal(tl.times.length, 10);
    assert.equal(tl.complete, false);
    assert.deepEqual(decodeEvents("1.0.0.5;bad;2.9.0.1;-3.0.0.0;4.0.3.120"), [{ note: 1, part: "tap", j: "perfect", delta: 5 }, { note: 4, part: "tap", j: "miss", delta: 120 }]);
  });

  it("lead changes need a real margin; falling behind at the start isn't reported", () => {
    const l = new LeadTracker(1_000_000);
    assert.equal(l.update(0, -10000), null);
    assert.equal(l.update(100, 1000), null, "within the margin: no change");
    assert.equal(l.update(200, 9000), "ahead");
    assert.equal(l.update(300, 8000), null);
    assert.equal(l.update(400, -6000), "behind");
    assert.deepEqual(l.changes.map((c) => c.to), ["ahead", "behind"]);
    assert.equal(l.biggestLead, 9000);
    assert.equal(l.biggestDeficit, -10000);
  });
});

describe("ghost storage", () => {
  it("keeps the best and recent runs, labels them honestly, and only for this chart version", () => {
    mem.clear();
    const c = chart();
    const ev = play(c, () => 0).events;
    const mk = (score: number, at: number) => saveGhost(c, { score, accuracy: 0.9, maxCombo: 10, fullCombo: false, mods: [], events: ev }, at)!;
    // A PB set before ghosts existed: no ghost may claim to be it.
    recordRun(c, { score: 990000, accuracy: 0.99, maxCombo: 25, grade: "S", fullCombo: true }, 1);
    mk(500000, 1000);
    mk(800000, 2000);
    for (let i = 0; i < 5; i++) mk(600000 + i, 3000 + i);
    const all = ghostsFor(c);
    assert.equal(all.length, 5, "best + 4 most recent");
    assert.ok(all.some((g) => g.run.score === 800000 && g.isBest));
    assert.equal(all.find((g) => g.isBest)!.label, "Best recorded run", "the real PB (990,000) has no ghost");
    assert.equal(all[0]!.label, "Previous attempt");
    assert.equal(ghostsFor({ ...c, notes: c.notes.slice(1) }).length, 0, "a different chart version has no ghosts");
    // When the PB run itself was recorded, it is labelled as the personal best.
    const pbAt = 9_000_000;
    recordRun(c, { score: 999000, accuracy: 1, maxCombo: 25, grade: "SS", fullCombo: true }, pbAt);
    mk(999000, pbAt + 3);
    assert.equal(ghostsFor(c).find((g) => g.isBest)!.label, "Personal best");
    // Choosing: setting, explicit choice, off.
    assert.equal(pickGhost(c, "pb")!.run.score, 999000);
    assert.equal(pickGhost(c, "last")!.isLast, true);
    assert.equal(pickGhost(c, "off"), null);
    const older = ghostsFor(c)[3]!;
    setGhostChoice(c, older.run.id);
    assert.equal(pickGhost(c, "pb")!.run.id, older.run.id);
    setGhostChoice(c, "off");
    assert.equal(pickGhost(c, "pb"), null);
    setGhostChoice(c, null);
    assert.equal(pickGhost(c, "pb")!.run.score, 999000);
    // Nothing recorded → nothing to race.
    assert.equal(pickGhost(chart(0, "other"), "pb"), null);
  });
});
