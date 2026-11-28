// Resume countdown: after un-pausing, the song stays frozen for the chosen time, then continues.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Game } from "../src/core/gameplay/game.ts";
import { SimulatedClock } from "../src/core/timing/clock.ts";
import { createTestCharts } from "../src/charts/test-chart.ts";

describe("resume countdown", () => {
  const chart = createTestCharts()[0]!;
  const run = (resumeCountdownMs?: number) => {
    const g = new Game(chart, { clock: new SimulatedClock(), countdownMs: 3000, ...(resumeCountdownMs !== undefined ? { resumeCountdownMs } : {}) });
    g.start(0);
    g.tick(3000); // lead-in over
    g.tick(5000);
    g.pause(5000);
    const t = g.songTime(5000);
    g.resume(9000);
    return { g, t };
  };

  it("rewinds by the countdown so notes scroll back in, and arrives exactly where you paused", () => {
    const { g, t } = run(1500);
    assert.equal(g.phase, "countdown");
    assert.equal(g.countdownRemaining(9500), 1000);
    assert.equal(g.songTime(9000), t - 1500, "rewound by the countdown");
    assert.equal(g.songTime(9750), t - 750, "notes move during the countdown");
    const judged = g.session.score.judged;
    g.tick(10400);
    assert.equal(g.phase, "countdown");
    assert.equal(g.session.score.judged, judged, "nothing is judged (or missed) during the countdown");
    g.tick(10500);
    assert.equal(g.phase, "playing");
    assert.equal(g.songTime(10500), t, "back exactly at the pause point");
    assert.equal(g.songTime(10600), t + 100);
  });

  it("pausing again mid-countdown returns to the real pause point (no creeping backwards)", () => {
    const { g, t } = run(2000);
    g.pause(9500);
    assert.equal(g.phase, "paused");
    assert.equal(g.songTime(9500), t);
    g.resume(12000);
    assert.equal(g.songTime(12000), t - 2000);
    g.tick(14000);
    assert.equal(g.songTime(14000), t);
  });

  it("0 resumes at once; unset falls back to the lead-in length", () => {
    const now = run(0);
    assert.equal(now.g.phase, "playing");
    const dflt = run();
    assert.equal(dflt.g.countdownRemaining(9000), 3000);
  });
});

describe("end of a Spotify song", () => {
  it("the synced clock can finish the last notes on its own after the player stops", async () => {
    const { SyncedClock } = await import("../src/core/timing/synced-clock.ts");
    const c = new SyncedClock();
    c.set(0, 0, false);
    c.ingest({ positionMs: 200000, atPerfMs: 0, advancing: true }, 0); // locked near the end of a song
    assert.equal(Math.round(c.time(1000)), 201000);
    // Spotify stops and reports position 0 (track finished): following it would rewind the run…
    c.ingest({ positionMs: 0, atPerfMs: 1000, advancing: false }, 1000);
    assert.equal(c.time(1500), 0, "this is what made runs restart instead of ending");
    // …so the game coasts from where it was instead.
    const d = new SyncedClock();
    d.set(0, 0, false);
    d.ingest({ positionMs: 200000, atPerfMs: 0, advancing: true }, 0);
    d.coast(1000);
    assert.equal(Math.round(d.time(3000)), 203000, "keeps counting from the furthest point");
  });
});
