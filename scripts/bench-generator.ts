// Generator benchmark on synthetic fixtures (test/gen-fixtures.ts).
//   node scripts/bench-generator.ts [--baseline <dir of an older checkout>] [--json out.json]
// Prints, per fixture and difficulty: stars, average/peak notes per second,
// onset alignment, pattern variety, top-pattern share, lane imbalance, chord
// ratio, sixteenth/triplet share, section contrast, potential follow, time.
// With --baseline, the same fixtures go through that checkout's generator,
// and both are scored by THIS checkout's evaluateChart (same definitions).

import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIO_FIXTURES, SPOTIFY_FIXTURES } from "../test/gen-fixtures.ts";
import { SR, render } from "../test/synth.ts";
import { analyzePcm, type RhythmAnalysis } from "../src/analysis/rhythm.ts";
import { evaluateChart } from "../src/analysis/generator/evaluate.ts";
import { estimatePotential } from "../src/analysis/generator/potential.ts";
import { buildSlots, segmenting } from "../src/analysis/generator/rhythm-select.ts";
import * as cur from "../src/analysis/chart-generator.ts";
import * as curSpotify from "../src/integration/spicetify/spotify-analysis.ts";

const args = process.argv.slice(2);
const baseDir = args.includes("--baseline") ? args[args.indexOf("--baseline") + 1] : null;
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const imp = (dir: string, p: string) => import(pathToFileURL(join(dir, p)).href);

type Gen = { generateChartSet: typeof cur.generateChartSet };
type Map = { rhythmFromSpotifyAnalysis: typeof curSpotify.rhythmFromSpotifyAnalysis };
const engines: { name: string; gen: Gen; map: Map }[] = [];
if (baseDir) engines.push({ name: "before", gen: await imp(baseDir, "src/analysis/chart-generator.ts"), map: await imp(baseDir, "src/integration/spicetify/spotify-analysis.ts") });
engines.push({ name: baseDir ? "after" : "current", gen: cur, map: curSpotify });

const inputs: { name: string; kind: string; analysis: (m: Map) => RhythmAnalysis }[] = [];
for (const [name, raw] of Object.entries(SPOTIFY_FIXTURES)) inputs.push({ name, kind: "spotify", analysis: (m) => m.rhythmFromSpotifyAnalysis(raw)! });
const audioCache = new globalThis.Map<string, RhythmAnalysis>();
for (const [name, spec] of Object.entries(AUDIO_FIXTURES)) {
  const tr = render(spec);
  audioCache.set(name, await analyzePcm(tr.samples, SR, { yieldEvery: 0 }));
  inputs.push({ name, kind: "audio", analysis: () => audioCache.get(name)! });
}

const rows: Record<string, unknown>[] = [];
const f2 = (x: number | null | undefined) => (x === null || x === undefined ? "  -  " : x.toFixed(2).padStart(5));
console.log("fixture            engine  diff      ★     nps  peak  align  vari  top%  imbal chord  16/3  contr follow   ms  pot");
for (const inp of inputs) {
  for (const e of engines) {
    const a = inp.analysis(e.map);
    // Potential is measured on the CURRENT analysis of the same fixture, as a common reference.
    const ref = inp.analysis(curSpotify);
    const seg = segmenting(ref);
    const pot = estimatePotential(ref, seg, buildSlots(ref, seg).slots);
    const t0 = performance.now();
    const set = e.gen.generateChartSet(a, { trackId: `bench:${inp.name}`, title: inp.name, artist: "bench", source: inp.kind === "spotify" ? "spotify-analysis" : "audio-file" });
    const ms = (performance.now() - t0) / set.length;
    for (const c of set) {
      const q = evaluateChart(c.notes, ref, ref.segments?.length === pot.sections.length ? pot.sections.map((s) => s.value) : undefined);
      const fine = q.subdivisions ? q.subdivisions.sixteenth + q.subdivisions.triplet : null;
      rows.push({ fixture: inp.name, kind: inp.kind, engine: e.name, difficulty: c.meta.difficulty, potential: pot.value, ms, ...q });
      console.log(
        `${inp.name.padEnd(18)} ${e.name.padEnd(7)} ${c.meta.difficulty.padEnd(8)} ${f2(q.stars)} ${f2(q.avgNps)} ${String(q.peakNps).padStart(4)} ${f2(q.onsetAlignment)} ${f2(q.patternVariety)} ${f2(q.topPatternShare)} ${f2(Number.isFinite(q.laneImbalance) ? q.laneImbalance : 99)} ${f2(q.chordRatio)} ${f2(fine)} ${f2(q.sectionContrast)} ${f2(q.potentialFollow)} ${ms.toFixed(0).padStart(4)} ${pot.value.toFixed(2)}`,
      );
    }
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
