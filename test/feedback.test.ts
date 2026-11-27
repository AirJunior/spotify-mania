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

describe("best scores", () => {
  it("records only improvements, per chart, and survives broken storage", async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    const { bestScore, recordScore } = await import("../src/ui/best-scores.ts");
    assert.equal(bestScore("a"), 0);
    assert.equal(recordScore("a", 500_000), true);
    assert.equal(recordScore("a", 400_000), false);
    assert.equal(bestScore("a"), 500_000);
    assert.equal(bestScore("b"), 0);
    assert.equal(recordScore(undefined, 1), false);
    mem.set("spotify-mania:best-scores", "{not json");
    assert.equal(bestScore("a"), 0);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});
