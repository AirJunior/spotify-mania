// Technical checks for analysis + generation on synthetic music.
// These verify correctness (tempo, timing, validity, playability, progression,
// reproducibility). They do NOT measure whether a chart is fun or musical;
// that needs listening/playing (use the Charts screen's Inspect view).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzePcm, type RhythmAnalysis } from "../src/analysis/rhythm.ts";
import { PROFILES, generateChart, generateChartSet } from "../src/analysis/chart-generator.ts";
import { validateChart, type Chart } from "../src/core/chart/chart.ts";
import { SR, allHits, render, type Spec, type Track } from "./synth.ts";

const STYLES: Record<string, Spec> = {
  rock90: { bpm: 90, bars: 16, kick: "x.......x.x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
  house128: { bpm: 128, bars: 16, kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...x." },
  fast160: { bpm: 160, bars: 20, kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
  shuffle100: { bpm: 100, bars: 12, steps: 3, kick: "x.....x.....", snare: "...x.....x..", hat: "x.xx.xx.xx.x" },
  syncop110: { bpm: 110, bars: 12, kick: "x..x..x...x..x..", snare: "....x.......x...", hat: "xxxxxxxxxxxxxxxx", pluck: "x..x..x.x.x..x.." },
  sparse80: { bpm: 80, bars: 10, kick: "x...............", pads: [[220, 277, 330], [175, 220, 262]] },
  ballad72: { bpm: 72, bars: 10, kick: "x.......x.......", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", pads: [[220, 277, 330], [196, 247, 294]] },
  tempoChange: { bpm: (b) => (b < 10 ? 100 : 125), bars: 20, kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
};

const cache = new Map<string, { tr: Track; a: RhythmAnalysis; set: Chart[] }>();
async function get(name: string) {
  let c = cache.get(name);
  if (!c) {
    const tr = render(STYLES[name]!);
    const a = await analyzePcm(tr.samples, SR, { yieldEvery: 0 });
    c = { tr, a, set: generateChartSet(a, { trackId: `file:${name}`, title: name, artist: "synthetic", source: "audio-file" }) };
    cache.set(name, c);
  }
  return c;
}
const near = (x: number, target: number, tol: number) => Math.abs(x / target - 1) <= tol;

describe("analysis: tempo, onsets, subdivision", () => {
  it("finds the right tempo across styles (no half/double errors)", async () => {
    for (const [name, bpm] of [["rock90", 90], ["house128", 128], ["fast160", 160], ["shuffle100", 100], ["syncop110", 110], ["sparse80", 80]] as const) {
      const { a } = await get(name);
      assert.ok(a.bpm !== null && near(a.bpm, bpm, 0.04), `${name}: ${a.bpm}`);
    }
  });

  it("slow ballad: tempo is the true value or its double (known octave ambiguity)", async () => {
    const { a } = await get("ballad72");
    assert.ok(a.bpm !== null && (near(a.bpm, 72, 0.04) || near(a.bpm, 144, 0.04)), `ballad: ${a.bpm}`);
  });

  it("detects onsets accurately (recall ≥ 95 %, mean error < 10 ms)", async () => {
    for (const name of ["rock90", "house128", "syncop110"]) {
      const { tr, a } = await get(name);
      const hits = allHits(tr);
      const errs = hits.map((h) => Math.min(...a.onsets.map((o) => Math.abs(o.t - h))));
      const recall = errs.filter((e) => e < 30).length / hits.length;
      const mae = errs.filter((e) => e < 30).reduce((x, y) => x + y, 0) / Math.max(1, errs.filter((e) => e < 30).length);
      assert.ok(recall >= 0.95, `${name} recall ${recall}`);
      assert.ok(mae < 10, `${name} MAE ${mae}`);
    }
  });

  it("tells triplet feel from straight subdivisions", async () => {
    const share = (a: RhythmAnalysis) => (a.triplet ?? []).filter(Boolean).length / Math.max(1, a.triplet?.length ?? 0);
    assert.ok(share((await get("shuffle100")).a) > 0.8);
    assert.ok(share((await get("rock90")).a) < 0.2);
  });

  it("follows a tempo change (100 → 125 BPM)", async () => {
    const { a } = await get("tempoChange");
    const gaps = a.beats.slice(1).map((b, i) => b - a.beats[i]!);
    const q = Math.floor(gaps.length / 4);
    const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
    assert.ok(near(mean(gaps.slice(2, q)), 600, 0.05), `first part ${mean(gaps.slice(2, q))}`);
    assert.ok(near(mean(gaps.slice(-q, -2)), 480, 0.05), `last part ${mean(gaps.slice(-q, -2))}`);
  });

  it("finds phrase boundaries and bar positions", async () => {
    const { a } = await get("rock90");
    assert.ok((a.segments?.length ?? 0) >= 2);
    assert.ok((a.downbeats?.length ?? 0) >= 12);
  });
});

describe("generation: validity, playability, progression", () => {
  const names = Object.keys(STYLES);

  it("every chart is valid and on the music's rhythm", async () => {
    for (const name of names) {
      const { a, set } = await get(name);
      const anchors = [...a.onsets.map((o) => o.t), ...a.beats].sort((x, y) => x - y);
      for (const c of set) {
        assert.deepEqual(validateChart(c), [], `${name} ${c.meta.difficulty}`);
        const onRhythm = c.notes.filter((n) => anchors.some((t) => Math.abs(t - n.t) < 30)).length / Math.max(1, c.notes.length);
        assert.ok(onRhythm > 0.9, `${name} ${c.meta.difficulty} on-rhythm ${onRhythm.toFixed(2)}`);
      }
    }
  });

  it("respects playability rules", async () => {
    for (const name of names) {
      for (const c of (await get(name)).set) {
        const p = PROFILES[c.meta.difficulty as keyof typeof PROFILES];
        const tag = `${name} ${c.meta.difficulty}`;
        for (let lane = 0; lane < 4; lane++) {
          const ln = c.notes.filter((n) => n.lane === lane);
          for (let i = 1; i < ln.length; i++) assert.ok(ln[i]!.t - (ln[i - 1]!.end ?? ln[i - 1]!.t) >= Math.min(p.jackMinMs, 40), `${tag}: jack in lane ${lane}`);
        }
        const holds = c.notes.filter((n) => n.end !== undefined);
        for (const h of holds) assert.ok(holds.filter((o) => o !== h && o.t <= h.t && o.end! > h.t).length < p.maxSimultaneousHolds, `${tag}: too many holds at once`);
        const times = new Map<number, number>();
        for (const n of c.notes) times.set(n.t, (times.get(n.t) ?? 0) + 1);
        const chordShare = [...times.values()].filter((v) => v > 1).length / Math.max(1, times.size);
        if (c.meta.difficulty === "Beginner") assert.equal(chordShare, 0, tag);
        if (c.meta.difficulty === "Easy") assert.ok(chordShare <= 0.06, `${tag} chords ${chordShare}`);
        assert.ok(chordShare <= 0.4, `${tag} chords ${chordShare}`);
        const singles = c.notes.filter((n) => times.get(n.t) === 1);
        for (let i = 2; i < singles.length; i++) {
          assert.ok(!(singles[i]!.lane === singles[i - 1]!.lane && singles[i - 1]!.lane === singles[i - 2]!.lane), `${tag}: 3 in a row on one lane`);
        }
      }
    }
  });

  it("keeps lanes balanced", async () => {
    for (const name of names) {
      for (const c of (await get(name)).set) {
        if (c.notes.length < 40) continue;
        const share = [0, 1, 2, 3].map((l) => c.notes.filter((n) => n.lane === l).length / c.notes.length);
        assert.ok(Math.min(...share) >= 0.1 && Math.max(...share) <= 0.42, `${name} ${c.meta.difficulty} ${share.map((s) => s.toFixed(2))}`);
      }
    }
  });

  it("difficulties progress in density and rating", async () => {
    for (const name of ["rock90", "house128", "fast160", "syncop110", "tempoChange"]) {
      const set = (await get(name)).set;
      const counts = set.map((c) => c.notes.length);
      const levels = set.map((c) => c.meta.level!);
      for (let i = 1; i < set.length; i++) {
        assert.ok(counts[i]! >= counts[i - 1]!, `${name} counts ${counts}`);
        assert.ok(levels[i]! >= levels[i - 1]! - 0.2, `${name} levels ${levels}`);
      }
      // The music limits how many meaningful events exist; no padding with random notes.
      assert.ok(counts[4]! >= counts[1]! * 1.5, `${name} Expert vs Easy ${counts}`);
    }
  });

  it("uses varied, repeating patterns at higher difficulties", async () => {
    for (const name of ["rock90", "house128", "fast160"]) {
      for (const c of (await get(name)).set.slice(3)) {
        const p = c.meta.generator!.params as { families: Record<string, number>; motifReuse: number };
        const patterned = Object.keys(p.families).filter((f) => f !== "walk" && f !== "chord");
        assert.ok(patterned.length >= 2, `${name} ${c.meta.difficulty}: ${JSON.stringify(p.families)}`);
      }
    }
    const house = (await get("house128")).set[3]!.meta.generator!.params as { motifReuse: number };
    assert.ok(house.motifReuse > 0, "repetitive music reuses motifs");
  });

  it("places holds on sustained sounds, not on drums", async () => {
    const ballad = (await get("ballad72")).set;
    assert.ok(ballad.slice(0, 2).some((c) => c.notes.some((n) => n.end !== undefined)), "pads give holds at low difficulty");
    for (const name of ["house128", "rock90", "fast160"]) {
      for (const c of (await get(name)).set) assert.equal(c.notes.filter((n) => n.end !== undefined).length, 0, `${name} ${c.meta.difficulty} fake holds`);
    }
  });

  it("is reproducible, and seeds give different valid mappings", async () => {
    const { a } = await get("rock90");
    const song = { trackId: "file:rock90", title: "rock90", artist: "synthetic", source: "audio-file" as const };
    const x = generateChart(a, "Hard", song, { seed: 1 });
    const y = generateChart(a, "Hard", song, { seed: 1 });
    const z = generateChart(a, "Hard", song, { seed: 2 });
    assert.equal(JSON.stringify(x.notes), JSON.stringify(y.notes));
    assert.ok(JSON.stringify(x.notes.map((n) => n.lane)) !== JSON.stringify(z.notes.map((n) => n.lane)), "seed changes lanes");
    assert.deepEqual(validateChart(z), []);
    assert.ok(x.id !== generateChart(a, "Hard", song).id, "seeded ids are distinct");
  });

  it("records analysis markers and a QC report for inspection", async () => {
    const c = (await get("rock90")).set[2]!;
    assert.ok(c.events?.some((e) => e.type === "downbeat") && c.events.some((e) => e.type === "onset") && c.events.some((e) => e.type === "phrase"));
    assert.ok((c.meta.generator!.params as { qc: object }).qc);
  });
});
