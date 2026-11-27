import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DIFFICULTIES, parseChart, serializeChart, validateChart, type Chart } from "../src/core/chart/chart.ts";
import { analyzePcm, type RhythmAnalysis } from "../src/analysis/rhythm.ts";
import { PROFILES, estimateLevel, generateChart, generateChartSet } from "../src/analysis/chart-generator.ts";
import { rhythmFromSpotifyAnalysis } from "../src/integration/spicetify/spotify-analysis.ts";
import { ChartLibrary, groupBySong } from "../src/charts/chart-library.ts";
import { MemoryChartStore } from "../src/charts/chart-store.ts";
import { createTestCharts } from "../src/charts/test-chart.ts";

const v2 = (over: Partial<Chart> = {}, meta: Partial<Chart["meta"]> = {}): Record<string, unknown> => ({
  format: "spotify-mania-chart",
  version: 2,
  id: "c1",
  meta: { trackId: null, title: "T", artist: "A", durationMs: 10_000, difficulty: "Normal", source: "import", ...meta },
  timing: { offsetMs: 0, bpm: [{ t: 0, bpm: 120 }] },
  notes: [{ t: 1000, lane: 0 }],
  ...over,
});

describe("chart parsing and validation", () => {
  it("rejects corrupt, foreign and unsupported files", () => {
    assert.match((parseChart("{nope") as { errors: string[] }).errors[0]!, /not valid JSON/);
    assert.match((parseChart({ format: "osu" }) as { errors: string[] }).errors[0]!, /Not a Spotify Mania chart/);
    assert.match((parseChart({ ...v2(), version: 3 }) as { errors: string[] }).errors[0]!, /Unsupported chart version 3/);
    assert.equal(parseChart("[1,2]").ok, false);
  });

  it("migrates version 1, assigns an id and sorts notes with a warning", () => {
    const res = parseChart(JSON.stringify({ ...v2({ notes: [{ t: 2000, lane: 1 }, { t: 1000, lane: 0 }] }), version: 1, id: undefined }));
    assert.ok(res.ok);
    assert.equal(res.chart.version, 2);
    assert.ok(res.chart.id);
    assert.ok(res.warnings.some((w) => /sorted/.test(w)));
    assert.ok(res.warnings.some((w) => /version 1/.test(w)));
    assert.equal(res.chart.notes[0]!.t, 1000);
  });

  it("reports each class of invalid content", () => {
    const errs = (c: Record<string, unknown>) => validateChart(c as unknown as Chart);
    assert.ok(errs(v2({}, { title: "" })).some((e) => /Missing metadata: title/.test(e)));
    assert.ok(errs(v2({ id: "" })).some((e) => /Missing chart id/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: -5, lane: 0 }] })).some((e) => /non-negative/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 0, lane: 7 as 0 }] })).some((e) => /lane must be 0–3/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 100, lane: 0, end: 90 }] })).some((e) => /hold end must be after/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 100, lane: 0, end: 110 }] })).some((e) => /too short/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 100, lane: 0 }, { t: 100, lane: 0 }] })).some((e) => /duplicate note/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 100, lane: 2, end: 900 }, { t: 500, lane: 2, end: 1200 }] })).some((e) => /starts inside the hold/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 100, lane: 0, type: "hold" }] })).some((e) => /doesn't match/.test(e)));
    assert.ok(errs(v2({ events: [{ t: -1, type: "" }] })).some((e) => /Event 0/.test(e)));
    assert.ok(errs(v2({ notes: [{ t: 20_000, lane: 0 }] })).some((e) => /after the chart duration/.test(e)));
    assert.deepEqual(errs(v2({ notes: [{ t: 100, lane: 0, end: 500, type: "hold" }, { t: 600, lane: 0, type: "tap" }], events: [{ t: 0, type: "section" }] })), []);
  });

  it("round-trips through serialisation", () => {
    const c = createTestCharts()[0]!;
    const res = parseChart(serializeChart(c));
    assert.ok(res.ok);
    assert.equal(serializeChart(res.chart), serializeChart(c));
  });
});

// ---- Synthetic audio: a 120 BPM click track (kick on beats, hat on off-beats). ----
function clickTrack(seconds: number, bpm: number, sr = 22050): { samples: Float32Array; clicks: number[]; sr: number } {
  const samples = new Float32Array(Math.round(seconds * sr));
  const beat = 60 / bpm;
  const clicks: number[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let t = 0.5, k = 0; t < seconds - 0.2; t += beat / 2, k++) {
    const start = Math.round(t * sr);
    const kick = k % 2 === 0;
    clicks.push(t * 1000);
    for (let i = 0; i < sr * (kick ? 0.3 : 0.08) && start + i < samples.length; i++) {
      const env = Math.exp(-i / (sr * (kick ? 0.03 : 0.008)));
      samples[start + i] = samples[start + i]! + (kick ? 0.9 * env * Math.sin((2 * Math.PI * 60 * i) / sr) : 0.35 * env * rnd());
    }
  }
  return { samples, clicks, sr };
}

let cached: { a: RhythmAnalysis; clicks: number[] } | null = null;
async function analysis() {
  if (cached) return cached;
  const { samples, clicks, sr } = clickTrack(24, 120);
  cached = { a: await analyzePcm(samples, sr, { yieldEvery: 0 }), clicks };
  return cached;
}

describe("local audio analysis (synthetic click track)", () => {
  it("estimates the tempo and finds the onsets", async () => {
    const { a, clicks } = await analysis();
    assert.ok(a.bpm !== null && Math.abs(a.bpm - 120) < 3, `bpm ${a.bpm}`);
    const found = clicks.filter((c) => a.onsets.some((o) => Math.abs(o.t - c) < 35)).length;
    assert.ok(found / clicks.length > 0.9, `recall ${found}/${clicks.length}`);
    assert.ok(a.bpmConfidence > 0, "tempo confidence reported");
    assert.ok(a.onsets.length < clicks.length * 1.3, `few false positives (${a.onsets.length})`);
    const gaps = a.beats.slice(1).map((b, i) => b - a.beats[i]!);
    const meanGap = gaps.reduce((x, y) => x + y, 0) / gaps.length;
    assert.ok(Math.abs(meanGap - 500) < 15, `beat spacing ${meanGap}`);
    assert.ok(a.energy.values.length > 0 && Math.max(...a.energy.values) <= 1);
  });
});

describe("chart generator", () => {
  const song = { trackId: "file:test", title: "Clicks", artist: "Test", source: "audio-file" as const };

  it("produces valid, deterministic charts for all five difficulties", async () => {
    const { a } = await analysis();
    const set = generateChartSet(a, song);
    assert.deepEqual(set.map((c) => c.meta.difficulty), [...DIFFICULTIES]);
    for (const c of set) {
      assert.deepEqual(validateChart(c), [], c.meta.difficulty);
      assert.equal(c.meta.generated, true);
      assert.equal(c.meta.creator, "Spotify Mania auto-generator");
    }
    assert.equal(serializeChart(generateChartSet(a, song)[2]!), serializeChart(set[2]!));
  });

  it("scales density, chords and rating with difficulty and respects jack limits", async () => {
    const { a, clicks } = await analysis();
    const set = generateChartSet(a, song);
    const counts = set.map((c) => c.notes.length);
    for (let i = 1; i < counts.length; i++) assert.ok(counts[i]! >= counts[i - 1]!, `density ${counts.join(",")}`);
    assert.ok(counts[4]! > counts[0]! * 2);
    const chordsIn = (c: Chart) => c.notes.filter((n, i) => i > 0 && n.t === c.notes[i - 1]!.t).length;
    assert.equal(chordsIn(set[0]!), 0);
    assert.ok(chordsIn(set[1]!) <= set[1]!.notes.length * 0.05, "Easy: limited chords");
    const levels = set.map((c) => c.meta.level!);
    assert.ok(levels[4]! > levels[0]!, `levels ${levels.join(",")}`);
    for (const c of set) {
      const jack = PROFILES[c.meta.difficulty as keyof typeof PROFILES].jackMinMs;
      for (let lane = 0; lane < 4; lane++) {
        const ln = c.notes.filter((n) => n.lane === lane);
        for (let i = 1; i < ln.length; i++) assert.ok(ln[i]!.t - (ln[i - 1]!.end ?? ln[i - 1]!.t) >= Math.min(jack, 60), `${c.meta.difficulty} lane ${lane}`);
      }
    }
    // Beginner notes sit on detected rhythm, not at random times.
    const onRhythm = set[0]!.notes.filter((n) => clicks.some((t) => Math.abs(t - n.t) < 40)).length;
    assert.ok(onRhythm / set[0]!.notes.length > 0.9);
  });

  it("still produces a valid chart without a beat grid", () => {
    const a: RhythmAnalysis = {
      durationMs: 8000,
      bpm: null,
      bpmConfidence: 0,
      beats: [],
      onsets: Array.from({ length: 20 }, (_, i) => ({ t: 300 + i * 370, strength: 0.6, band: i % 2 ? "high" : "low" })),
      energy: { hopMs: 50, values: new Array(160).fill(0.8) },
      method: "test",
    };
    const c = generateChart(a, "Normal", song);
    assert.deepEqual(validateChart(c), []);
    assert.ok(c.notes.length > 5);
    assert.equal((c.meta.generator?.params as { gridded: boolean }).gridded, false);
  });

  it("rates the built-in charts sensibly", () => {
    const [easy, normal] = createTestCharts();
    assert.ok(estimateLevel(easy!) < estimateLevel(normal!));
  });
});

describe("Spotify analysis mapping", () => {
  it("maps beats, segments and loudness", () => {
    const a = rhythmFromSpotifyAnalysis({
      track: { duration: 3, tempo: 128, tempo_confidence: 0.7 },
      beats: [{ start: 0.5 }, { start: 0.97 }],
      segments: [
        { start: 0.5, duration: 0.4, loudness_start: -30, loudness_max: -6, confidence: 1, timbre: [0, -20] },
        { start: 0.97, duration: 0.5, loudness_start: -12, loudness_max: -9, confidence: 0.5, timbre: [0, 80] },
      ],
    });
    assert.ok(a);
    assert.equal(a.bpm, 128);
    assert.deepEqual(a.beats, [500, 970]);
    assert.equal(a.onsets[0]!.strength, 1);
    assert.ok(a.onsets[1]!.strength < 0.2);
    assert.equal(a.onsets[0]!.band, "low");
    assert.equal(rhythmFromSpotifyAnalysis({}), null);
  });
});

describe("chart library", () => {
  it("stores, groups, imports, exports and deletes", async () => {
    const builtins = createTestCharts();
    const lib = new ChartLibrary(new MemoryChartStore(), builtins);
    const { a } = await analysis();
    const set = generateChartSet(a, { trackId: "spotify:track:abc", title: "Song", artist: "Band", source: "spotify-analysis" });
    await lib.save(set);
    const all = await lib.all();
    assert.equal(all.length, builtins.length + 5);
    assert.equal((await lib.forSong("spotify:track:abc")).length, 5);
    const groups = groupBySong(all);
    assert.equal(groups.length, 2);
    assert.deepEqual(groups.find((g) => g.trackId === "spotify:track:abc")!.records.map((r) => r.chart.meta.difficulty), [...DIFFICULTIES]);
    assert.ok(all.filter((r) => r.kind === "generated").length === 5 && all.filter((r) => r.kind === "built-in").length === 2);

    const exported = lib.export(set[2]!);
    assert.match(exported.filename, /Song - Normal\.smchart\.json/);
    const again = await lib.import(exported.json);
    assert.ok(again.ok, "re-import ok");
    assert.ok(again.warnings.some((w) => /already in your library/.test(w)), again.warnings.join("; "));
    const edited = JSON.parse(exported.json);
    edited.notes = edited.notes.slice(0, 5);
    const clash = await lib.import(JSON.stringify(edited));
    assert.ok(clash.ok && clash.chart.id !== set[2]!.id);
    assert.equal((await lib.all()).length, builtins.length + 6);
    const bad = await lib.import("{broken");
    assert.equal(bad.ok, false);

    assert.equal(await lib.remove(builtins[0]!.id!), false);
    assert.equal(await lib.remove(set[0]!.id!), true);
    assert.equal((await lib.all()).length, builtins.length + 5);
    await assert.rejects(lib.save([builtins[0]!]));
  });
});
