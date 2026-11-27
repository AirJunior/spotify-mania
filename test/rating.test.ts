// Star rating: deterministic, and ordered the way the patterns are hard.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { starRating, starBand } from "../src/charts/rating.ts";
import type { Lane, Note } from "../src/core/chart/chart.ts";

const stream = (gapMs: number, secs: number, lane: (i: number) => number, chord = 1): Note[] => {
  const out: Note[] = [];
  for (let i = 0, t = 0; t < secs * 1000; i++, t += gapMs) for (let c = 0; c < chord; c++) out.push({ t, lane: ((lane(i) + c * 2) % 4) as Lane, type: "tap" });
  return out;
};
const roll = (i: number) => i % 4;

describe("star rating", () => {
  it("is 0 for no notes and deterministic", () => {
    assert.equal(starRating([]), 0);
    const n = stream(250, 30, roll);
    assert.equal(starRating(n), starRating([...n].reverse()));
  });

  it("rises with density", () => {
    const r = [500, 250, 125, 83].map((g) => starRating(stream(g, 30, roll)));
    for (let i = 1; i < r.length; i++) assert.ok(r[i]! > r[i - 1]!, r.join(" < "));
  });

  it("rates jacks (same column) above the same density spread over columns", () => {
    assert.ok(starRating(stream(150, 30, () => 0)) > starRating(stream(150, 30, roll)));
  });

  it("rates chords above single notes at the same rhythm", () => {
    assert.ok(starRating(stream(250, 30, roll, 2)) > starRating(stream(250, 30, roll)));
  });

  it("is driven by the hardest part, not diluted by a long easy intro", () => {
    const hard = stream(100, 20, roll);
    const withIntro = [...stream(1000, 60, roll), ...hard.map((n) => ({ ...n, t: n.t + 61_000 }))];
    assert.ok(starRating(withIntro) >= starRating(hard) * 0.95);
  });

  it("maps ratings to bands", () => {
    assert.equal(starBand(0.8), "easy");
    assert.equal(starBand(3), "hard");
    assert.equal(starBand(7), "extreme");
  });
});
