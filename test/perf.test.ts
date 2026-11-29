// Performance helpers: chart lookup by track (indexed), shared chart parts.

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { chartsFor } = await import("../src/ui/app/context.ts");
const { shareParts } = await import("../src/charts/chart-library.ts");
type ChartRecord = import("../src/charts/chart-library.ts").ChartRecord;
type Chart = import("../src/core/chart/chart.ts").Chart;

const rec = (trackId: string | null, diff: string): ChartRecord => ({ chart: { meta: { trackId, difficulty: diff } } as unknown as Chart, origin: "stored", kind: "generated", addedAt: 0 }) as ChartRecord;

describe("chart lookup by track", () => {
  it("returns the same charts as a full scan, as a fresh array", () => {
    const records = [rec("a", "Easy"), rec("b", "Easy"), rec("a", "Hard"), rec(null, "Easy")];
    const a = chartsFor(records, "a");
    assert.deepEqual(a.map((r) => r.chart.meta.difficulty), ["Easy", "Hard"]);
    a.pop();
    assert.equal(chartsFor(records, "a").length, 2, "callers can't change the index");
    assert.deepEqual(chartsFor(records, "zzz"), []);
    assert.deepEqual(chartsFor(records, null), []);
    const changed = [...records, rec("a", "Expert")];
    assert.equal(chartsFor(changed, "a").length, 3, "a new list gets a new index");
  });
  it("is much faster than scanning every chart per song on big lists", () => {
    const records = Array.from({ length: 1000 }, (_, i) => rec(`t${i}`, "Normal"));
    const tracks = Array.from({ length: 10000 }, (_, i) => `t${i}`);
    let t0 = performance.now();
    for (const t of tracks) records.filter((r) => r.chart.meta.trackId === t);
    const scan = performance.now() - t0;
    t0 = performance.now();
    for (const t of tracks) chartsFor(records, t);
    const indexed = performance.now() - t0;
    assert.ok(indexed * 5 < scan, `indexed ${indexed.toFixed(1)} ms vs scan ${scan.toFixed(1)} ms`);
  });
});

describe("shared chart parts", () => {
  it("difficulties of one song share identical events and tempo; different ones stay separate", () => {
    const ev = () => [{ t: 0, type: "downbeat" }, { t: 500, type: "beat" }];
    const mk = (events: unknown[], bpm: number) => ({ events, timing: { offsetMs: 0, bpm: [{ t: 0, bpm }] } }) as unknown as Chart;
    const a = mk(ev(), 120), b = mk(ev(), 120), c = mk([{ t: 9, type: "beat" }], 90);
    shareParts([a, b, c]);
    assert.equal(a.events, b.events);
    assert.equal(a.timing.bpm, b.timing.bpm);
    assert.notEqual(a.events, c.events);
    assert.deepEqual(b.events, ev(), "content unchanged");
  });
});
