// Generator v4: difficulty potential, styles, variations and the quality report,
// on synthetic Spotify-style songs whose musical content is known by construction.
// These check measurable behaviour; whether charts are fun still needs playing.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SPOTIFY_FIXTURES } from "./gen-fixtures.ts";
import { rhythmFromSpotifyAnalysis } from "../src/integration/spicetify/spotify-analysis.ts";
import { generateChart, generateChartSet, type ChartStyle } from "../src/analysis/chart-generator.ts";
import { buildSlots, segmenting } from "../src/analysis/generator/rhythm-select.ts";
import { estimatePotential } from "../src/analysis/generator/potential.ts";
import { evaluateChart } from "../src/analysis/generator/evaluate.ts";
import { chartStars } from "../src/charts/rating.ts";
import type { Lane, Note } from "../src/core/chart/chart.ts";

const analysis = (name: string) => rhythmFromSpotifyAnalysis(SPOTIFY_FIXTURES[name]!)!;
const song = (name: string) => ({ trackId: `spotify:track:${name}`, title: name, artist: "fixture", source: "spotify-analysis" as const });
const potential = (name: string) => {
  const a = analysis(name);
  const seg = segmenting(a);
  return estimatePotential(a, seg, buildSlots(a, seg).slots);
};

describe("generator v4: difficulty potential", () => {
  it("ranks songs by musical material, not loudness", () => {
    const v = (n: string) => potential(n).value;
    assert.ok(v("ambient70") < v("ballad76") && v("ballad76") < v("pop110"), "sparse < ballad < pop");
    assert.ok(v("pop110") < v("edm128") && v("pop110") < v("dnb174"), "pop < dense, syncopated drums");
    assert.equal(potential("ambient70").label, "low");
    assert.ok(["high", "very high"].includes(potential("dnb174").label));
    // The quiet breakdown inside edm128 is a low-potential section between busy ones.
    const s = potential("edm128").sections.map((x) => x.value);
    assert.ok(s[2]! < s[1]! * 0.5 && s[2]! < s[3]! * 0.5, s.map((x) => x.toFixed(2)).join(" "));
  });

  it("keeps low-potential songs easy and gives rich songs a higher ceiling", () => {
    const expert = (n: string) => chartStars(generateChart(analysis(n), "Expert", song(n)));
    assert.ok(expert("ambient70") < 1, `ambient Expert ★${expert("ambient70")}`);
    assert.ok(expert("dnb174") > 2.5 * expert("ambient70"), "a rich song's Expert is far harder than a sparse one's");
    assert.ok(expert("edm128") > expert("pop110"));
  });

  it("makes every difficulty at least as hard as the one below (stars or density)", () => {
    for (const name of Object.keys(SPOTIFY_FIXTURES)) {
      const set = generateChartSet(analysis(name), song(name));
      for (let i = 1; i < set.length; i++) {
        const [a, b] = [set[i - 1]!, set[i]!];
        assert.ok(chartStars(b) >= chartStars(a) * 0.97 || b.notes.length >= a.notes.length, `${name} ${b.meta.difficulty}`);
      }
      assert.ok(chartStars(set[4]!) > chartStars(set[0]!), `${name} Expert above Beginner`);
    }
  });

  it("puts more notes where the music has more to play", () => {
    const c = generateChart(analysis("edm128"), "Expert", song("edm128"));
    const q = evaluateChart(c.notes, analysis("edm128"), potential("edm128").sections.map((x) => x.value));
    assert.ok(q.potentialFollow !== null && q.potentialFollow > 0.8, `follow ${q.potentialFollow}`);
    assert.ok(q.sectionNps[2]! < q.sectionNps[1]! * 0.5, "the breakdown is much sparser than the drop");
  });
});

describe("generator v4: styles and variations", () => {
  const gen = (style: ChartStyle, d: "Hard" | "Expert" = "Expert", name = "edm128") => generateChart(analysis(name), d, song(name), { style });
  const chords = (notes: Note[]) => {
    const times = new Map<number, number>();
    for (const n of notes) times.set(n.t, (times.get(n.t) ?? 0) + 1);
    return [...times.values()].filter((v) => v > 1).length / times.size;
  };
  const fam = (c: ReturnType<typeof gen>) => (c.meta.generator!.params as { families: Record<string, number> }).families;

  it("styles change the chart, not just a label", () => {
    const bal = gen("balanced");
    const tech = gen("technical");
    const mel = gen("melodic", "Expert", "pianoMelodic96");
    const melBal = gen("balanced", "Expert", "pianoMelodic96");
    const flow = gen("flow");
    // Aggregate over several songs: single-song pattern draws are few and partly random.
    const songs = ["edm128", "dnb174", "syncFunk116", "pianoMelodic96"];
    const times = (c: ReturnType<typeof gen>) => new Set(c.notes.map((n) => n.t)).size;
    const sum = (st: ChartStyle, d: "Hard" | "Expert", f: (c: ReturnType<typeof gen>) => number) => songs.reduce((x, n) => x + f(gen(st, d, n)), 0);
    assert.ok(sum("technical", "Hard", times) > sum("balanced", "Hard", times), "technical uses more of the rhythm where there is headroom (Hard)");
    const demanding = (c: ReturnType<typeof gen>) => ["anchor", "jumpstream", "jumptrill", "roll", "split", "zigzag"].reduce((x, k) => x + (fam(c)[k] ?? 0), 0) / c.notes.length;
    assert.ok(sum("technical", "Expert", demanding) > sum("balanced", "Expert", demanding), "technical leans on demanding pattern families");
    assert.ok(chords(mel.notes) <= chords(melBal.notes), "melodic has no more chords");
    assert.ok(mel.notes.filter((n) => n.end !== undefined).length >= melBal.notes.filter((n) => n.end !== undefined).length, "melodic has at least as many holds");
    const jumps = (notes: Note[]) => {
      const s = notes.filter((n, i, all) => all.filter((m) => m.t === n.t).length === 1);
      let big = 0;
      for (let i = 1; i < s.length; i++) if (Math.abs(s[i]!.lane - s[i - 1]!.lane) >= 2) big++;
      return big / Math.max(1, s.length);
    };
    assert.ok(jumps(flow.notes) < jumps(bal.notes), `flow has fewer wide jumps (${jumps(flow.notes).toFixed(2)} vs ${jumps(bal.notes).toFixed(2)})`);
    assert.equal((flow.meta.generator!.params as { style: string }).style, "flow");
  });

  it("variations are reproducible, different, and keep the chart id", () => {
    const a = analysis("syncFunk116");
    const v0 = generateChart(a, "Hard", song("syncFunk116"));
    const v1 = generateChart(a, "Hard", song("syncFunk116"), { variation: 1 });
    const v1b = generateChart(a, "Hard", song("syncFunk116"), { variation: 1 });
    assert.deepEqual(v1.notes, v1b.notes, "same variation, same chart");
    assert.ok(JSON.stringify(v1.notes.map((n) => n.lane)) !== JSON.stringify(v0.notes.map((n) => n.lane)), "another variation differs");
    assert.equal(v1.id, v0.id, "a variation replaces the song's chart, not a duplicate");
    assert.equal((v1.meta.generator!.params as { variation: number }).variation, 1);
  });

  it("records the potential and a quality report in the chart", () => {
    const c = gen("balanced");
    const p = c.meta.generator!.params as { potential: { song: number; label: string }; quality: { onsetAlignment: number; patternVariety: number }; utilization: number };
    assert.ok(p.potential.song > 0 && typeof p.potential.label === "string");
    assert.ok(p.quality.onsetAlignment > 0.8, `alignment ${p.quality.onsetAlignment}`);
    assert.ok(p.quality.patternVariety > 0.6);
    assert.ok(p.utilization > 0 && p.utilization <= 1.5);
  });
});

describe("chart quality evaluation", () => {
  const a = analysis("pop110");
  it("measures repetition, balance and alignment as defined", () => {
    const beats = a.beats;
    const roll: Note[] = beats.slice(0, 64).map((t, i) => ({ t, lane: (i % 4) as Lane, type: "tap" }));
    const q = evaluateChart(roll, a);
    assert.equal(q.laneImbalance, 1);
    assert.equal(q.topPatternShare !== null && q.topPatternShare >= 0.24, true, "a pure roll is one repeating shape (4 rotations)");
    const oneLane: Note[] = beats.slice(0, 64).map((t) => ({ t, lane: 0 as Lane, type: "tap" }));
    assert.equal(evaluateChart(oneLane, a).laneImbalance, Infinity);
    const offGrid: Note[] = beats.slice(0, 64).map((t, i) => ({ t: t + 120, lane: (i % 4) as Lane, type: "tap" }));
    assert.ok(evaluateChart(offGrid, a).onsetAlignment < q.onsetAlignment);
    assert.equal(evaluateChart(roll.slice(0, 5), a).patternVariety, null, "too few notes: not applicable");
  });
});
