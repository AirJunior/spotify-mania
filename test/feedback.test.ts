import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings/settings.ts";

describe("gameplay feedback settings", () => {
  it("clamps text positions and validates the score panel placement", () => {
    const s = sanitizeSettings({ ...DEFAULT_SETTINGS, judgementY: 5, comboY: -1, scoreSide: "middle", scoreAlign: "top", beatPulse: "yes" });
    assert.equal(s.judgementY, 0.85);
    assert.equal(s.comboY, 0.1);
    assert.equal(s.scoreSide, DEFAULT_SETTINGS.scoreSide);
    assert.equal(s.scoreAlign, "top");
    assert.equal(s.beatPulse, DEFAULT_SETTINGS.beatPulse);
  });
});

describe("personal bests", () => {
  it("keeps one record per chart version, compares runs and survives broken storage", async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    const pb = await import("../src/ui/best-scores.ts");
    const { createTestCharts } = await import("../src/charts/test-chart.ts");
    const [easy, normal] = createTestCharts();
    const run = (score: number, accuracy: number, maxCombo: number) => ({ score, accuracy, maxCombo, grade: "A" as const, fullCombo: false });
    assert.equal(pb.bestFor(easy!), null);
    const first = pb.recordRun(easy!, run(500_000, 0.9, 50), 1)!;
    assert.equal(first.isNew, true);
    assert.equal(first.previous, null);
    // A worse run is not a PB, but its higher combo is still kept as the best combo.
    const worse = pb.recordRun(easy!, run(400_000, 0.8, 80), 2)!;
    assert.equal(worse.isNew, false);
    assert.equal(worse.previous!.score, 500_000);
    assert.equal(pb.bestFor(easy!)!.best.score, 500_000);
    assert.equal(pb.bestFor(easy!)!.bestCombo, 80);
    assert.equal(pb.bestFor(easy!)!.plays, 2);
    assert.deepEqual(pb.bestFor(easy!)!.history.map((h) => h.score), [400_000, 500_000]);
    const better = pb.recordRun(easy!, run(600_000, 0.95, 60), 3)!;
    assert.equal(better.isNew, true);
    assert.equal(better.previous!.score, 500_000);
    // Other difficulties are separate.
    assert.equal(pb.bestFor(normal!), null);
    // The same chart id with different notes (regenerated) is a different record.
    const changed = { ...easy!, notes: easy!.notes.slice(1) };
    assert.equal(pb.bestFor(changed), null);
    assert.equal(pb.hasOlderRecord(changed), true);
    const { id: _id, ...noId } = easy!;
    assert.equal(pb.recordRun(noId, run(1, 0, 0)), null);
    assert.equal(pb.allRecords().length, 1);
    mem.set("spotify-mania:personal-bests", "{not json");
    assert.equal(pb.bestFor(easy!), null);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});
