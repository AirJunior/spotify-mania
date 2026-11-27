import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SyncedClock, SYNC } from "../src/core/timing/synced-clock.ts";
import { Game } from "../src/core/gameplay/game.ts";
import type { Chart, Note } from "../src/core/chart/chart.ts";
import { SpotifyPlayback, anchorFromState, endedNaturally, trackFromState } from "../src/integration/spicetify/spotify-playback.ts";
import type { PlaybackEvent } from "../src/platform/playback.ts";
import { wheelSteps } from "../src/ui/game-app.ts";

const adv = (positionMs: number, atPerfMs: number) => ({ positionMs, atPerfMs, advancing: true });

describe("SyncedClock", () => {
  it("free-runs the lead-in, holds at 0, then locks to the player", () => {
    const c = new SyncedClock();
    c.set(-3000, 0, true);
    assert.equal(c.time(1000), -2000);
    assert.equal(c.waitingForStart(2999), false);
    assert.equal(c.time(3500), 0); // held at 0 until the player starts
    assert.equal(c.waitingForStart(3500), true);
    assert.equal(c.ingest({ positionMs: 0, atPerfMs: 3500, advancing: false }, 3500).kind, "stopped"); // still paused: stay held
    assert.equal(c.time(3600), 0);
    assert.equal(c.ingest(adv(40, 3700), 3700).kind, "synced");
    assert.equal(c.time(3800), 140);
    assert.equal(c.running, true);
  });

  it("slews small errors, snaps moderate ones, reports jumps", () => {
    const c = new SyncedClock();
    c.set(0, 0, false);
    c.ingest(adv(1000, 0), 0);
    const ok = c.ingest(adv(1020, 0), 0); // +20 ms: slewed
    assert.equal(ok.kind, "ok");
    assert.ok(Math.abs(c.time(0) - (1000 + 20 * SYNC.slew)) < 1e-9);
    assert.equal(c.ingest(adv(1200, 0), 0).kind, "snap");
    assert.equal(c.time(0), 1200);
    const j = c.ingest(adv(9000, 0), 0);
    assert.equal(j.kind, "jump");
    assert.equal(c.time(0), 9000);
  });

  it("stops when the player stops and re-locks on resume", () => {
    const c = new SyncedClock();
    c.set(0, 0, false);
    c.ingest(adv(5000, 0), 0);
    c.ingest({ positionMs: 5400, atPerfMs: 400, advancing: false }, 400);
    assert.equal(c.running, false);
    assert.equal(c.time(9999), 5400);
    assert.equal(c.ingest(adv(5400, 10000), 10000).kind, "synced");
    assert.equal(c.time(10100), 5500);
  });
});

function chart(notes: Note[], durationMs = 10_000): Chart {
  return {
    format: "spotify-mania-chart",
    version: 1,
    meta: { trackId: "t", title: "t", artist: "a", durationMs, difficulty: "x", source: "synthetic" },
    timing: { offsetMs: 0, bpm: [] },
    notes,
  };
}

describe("Game with an external player clock", () => {
  it("judges against player time, ignores input while stopped, resumes without countdown", () => {
    const clock = new SyncedClock();
    const g = new Game(chart([{ t: 2000, lane: 0 }, { t: 3000, lane: 1 }]), { clock, countdownMs: 1000, resumeCountdown: false });
    g.start(0);
    g.tick(1000);
    assert.equal(g.phase, "playing"); // lead-in done; held at 0
    assert.equal(g.songTime(1500), 0);
    clock.ingest(adv(0, 1500), 1500); // Spotify starts
    g.input(0, true, 3500, 3500); // t = 2000
    assert.equal(g.session.score.counts.perfect, 1);
    // Spotify pauses at 2600: time freezes, no misses accrue, input ignored.
    clock.ingest({ positionMs: 2600, atPerfMs: 4100, advancing: false }, 4100);
    g.tick(20_000);
    assert.equal(g.session.score.counts.miss, 0);
    g.input(1, true, 20_000, 20_000);
    assert.equal(g.session.score.judged, 1);
    g.pause(20_000);
    g.resume(20_100);
    assert.equal(g.phase, "playing"); // no countdown in external mode
    clock.ingest(adv(2600, 20_100), 20_100);
    g.input(1, false, 20_200, 20_200);
    g.input(1, true, 20_500, 20_500); // t = 3000
    assert.equal(g.session.score.counts.perfect, 2);
  });

  it("end() finishes early and counts unplayed notes as misses", () => {
    const g = new Game(chart([{ t: 500, lane: 0 }, { t: 5000, lane: 1 }]), { countdownMs: 0 });
    g.start(0);
    g.tick(0);
    g.end(100);
    assert.equal(g.phase, "finished");
    assert.equal(g.session.score.counts.miss, 2);
    assert.ok(g.session.complete);
  });
});

describe("Spotify adapter", () => {
  const state = (over: Record<string, unknown> = {}) => ({
    timestamp: 1000,
    positionAsOfTimestamp: 0,
    isPaused: true,
    isBuffering: false,
    duration: 180_000,
    item: { uri: "spotify:track:a", name: "Song A", artists: [{ name: "X" }], album: { name: "Al" }, metadata: { image_url: "spotify:image:ab12" } },
    ...over,
  });

  it("reads track metadata and tolerates missing fields", () => {
    const t = trackFromState(state());
    assert.equal(t?.title, "Song A");
    assert.equal(t?.artUrl, "https://i.scdn.co/image/ab12");
    const bare = trackFromState({ item: { uri: "spotify:track:b" } });
    assert.deepEqual([bare?.title, bare?.artists, bare?.album, bare?.artUrl, bare?.durationMs], ["Unknown track", "Unknown artist", null, null, 0]);
    assert.equal(trackFromState({}), null);
  });

  it("converts wall-clock anchors to performance time and detects natural ends", () => {
    assert.deepEqual(anchorFromState({ timestamp: 9000, positionAsOfTimestamp: 400 }, 10_000, 50_000), { positionMs: 400, atPerfMs: 49_000 });
    assert.equal(endedNaturally(178_500, 180_000), true);
    assert.equal(endedNaturally(60_000, 180_000), false);
  });

  it("hooks Spotify once for many subscribers and emits track/state/availability changes", () => {
    const listeners: Record<string, number> = {};
    const fake = {
      Player: {
        origin: { _state: state() as Record<string, unknown> },
        addEventListener: (t: string) => (listeners[t] = (listeners[t] ?? 0) + 1),
        removeEventListener: (t: string) => (listeners[t] = (listeners[t] ?? 0) - 1),
      },
    };
    (globalThis as Record<string, unknown>)["Spicetify"] = fake;
    try {
      const pb = new SpotifyPlayback();
      const events: PlaybackEvent[] = [];
      const off1 = pb.subscribe((e) => events.push(e));
      const off2 = pb.subscribe(() => {});
      assert.equal(listeners["songchange"], 1);
      const poll = () => (pb as unknown as { poll(): void }).poll();
      fake.Player.origin._state = state({ isPaused: false, timestamp: 2000 });
      poll();
      assert.ok(events.some((e) => e.type === "state" && e.playing));
      fake.Player.origin._state = state({ isPaused: false, isBuffering: true, timestamp: 2000 });
      poll();
      assert.ok(events.some((e) => e.type === "state" && e.buffering));
      fake.Player.origin._state = state({ item: { uri: "spotify:track:b", name: "B" }, timestamp: 3000 });
      poll();
      const tr = events.find((e) => e.type === "track");
      assert.ok(tr && tr.type === "track" && tr.track?.uri === "spotify:track:b" && tr.previous?.uri === "spotify:track:a");
      (fake.Player.origin as { _state: unknown })._state = undefined;
      (fake.Player as { data?: unknown }).data = undefined;
      poll();
      assert.ok(events.some((e) => e.type === "availability" && !e.available));
      off1();
      off2();
      assert.equal(listeners["songchange"], 0);
    } finally {
      delete (globalThis as Record<string, unknown>)["Spicetify"];
    }
  });
});

describe("song wheel stepping", () => {
  it("moves one row per mouse notch, accumulates touchpad deltas", () => {
    assert.deepEqual(wheelSteps(100, 0, 0, 1000), { move: 1, carry: 0 });
    assert.deepEqual(wheelSteps(-120, 0, 0, 10), { move: -1, carry: 0 });
    assert.deepEqual(wheelSteps(3, 1, 0, 10), { move: 1, carry: 0 }); // line mode
    let r = wheelSteps(20, 0, 0, 1000);
    assert.equal(r.move, 0);
    r = wheelSteps(20, 0, r.carry, 16);
    assert.equal(r.move, 0);
    r = wheelSteps(20, 0, r.carry, 16);
    assert.equal(r.move, 1);
    assert.deepEqual(wheelSteps(-20, 0, 40, 16), { move: 0, carry: -20 }); // direction change resets
  });
});
