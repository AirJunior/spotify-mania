// Generator behaviour on Spotify-style analysis data (synthetic, built here):
// melody-following lanes, repeated sections charted the same, sustained notes
// merged across segments, and non-4/4 bars. These check the mechanics, not
// whether a chart is fun; that still needs playing.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rhythmFromSpotifyAnalysis } from "../src/integration/spicetify/spotify-analysis.ts";
import { generateChart } from "../src/analysis/chart-generator.ts";
import { buildSlots, segmenting } from "../src/analysis/generator/rhythm-select.ts";
import { generateChartSet } from "../src/analysis/chart-generator.ts";
import { chartStars } from "../src/charts/rating.ts";

const BEAT = 0.5; // 120 BPM
const oneHot = (pc: number) => Array.from({ length: 12 }, (_, k) => (k === pc ? 1 : 0.05));
const timbre = (bright: number, attack: number) => [0, bright, 0, attack, 0, 0, 0, 0, 0, 0, 0, 0];

/** Verse (A) and chorus (B), 16 s each, played A B A B. Eighth-note segments. */
function song(opts: { meter?: number } = {}) {
  const meter = opts.meter ?? 4;
  const secs = 64;
  const beats = Array.from({ length: secs / BEAT }, (_, i) => ({ start: i * BEAT }));
  const bars = beats.filter((_, i) => i % meter === 0);
  const verse = [0, 2, 4, 5, 7, 9, 11, 0]; // rising scale
  const chorus = [7, 7, 4, 4, 2, 2, 0, 0]; // falling
  const segments = [];
  for (let t = 0; t < secs; t += BEAT / 2) {
    const sec = Math.floor(t / 16);
    const inSec = t - sec * 16;
    const step = Math.floor(inSec / BEAT) % 8;
    const onBeat = Math.abs(inSec / BEAT - Math.round(inSec / BEAT)) < 1e-6;
    const isChorus = sec % 2 === 1;
    const pc = (isChorus ? chorus : verse)[step]!;
    segments.push({
      start: t,
      duration: BEAT / 2,
      confidence: 0.9,
      loudness_start: onBeat ? -30 : -14,
      loudness_max: onBeat ? (isChorus ? -4 : -8) : -12,
      pitches: oneHot(pc),
      timbre: timbre(onBeat ? 20 : 60, onBeat ? 80 : 10),
    });
  }
  const sections = [0, 1, 2, 3].map((k) => ({ start: k * 16, duration: 16, loudness: k % 2 ? -6 : -10, key: k % 2 ? 7 : 0, key_confidence: 0.8 }));
  return { track: { duration: secs, tempo: 120, tempo_confidence: 0.9 }, beats, bars, tatums: beats.flatMap((b) => [{ start: b.start }, { start: b.start + BEAT / 2 }]), segments, sections };
}

describe("Spotify analysis → generator", () => {
  it("marks repeated sections (second verse, second chorus)", () => {
    const a = rhythmFromSpotifyAnalysis(song())!;
    assert.deepEqual(a.segments!.map((s) => s.repeatOf), [undefined, undefined, 0, 1]);
  });

  it("follows the melody's contour, not brightness", () => {
    const a = rhythmFromSpotifyAnalysis(song())!;
    // Off-beat tonal segments of the rising verse scale: register should rise.
    const verse = a.onsets.filter((o) => o.t >= 0 && o.t < 3500);
    const firstHalf = verse.slice(0, 4).reduce((x, o) => x + o.pitch!, 0) / 4;
    const secondHalf = verse.slice(-4).reduce((x, o) => x + o.pitch!, 0) / 4;
    assert.ok(secondHalf > firstHalf + 0.1, `rising melody: ${firstHalf.toFixed(2)} → ${secondHalf.toFixed(2)}`);
  });

  it("charts a repeated section the same way as its first occurrence", () => {
    const a = rhythmFromSpotifyAnalysis(song())!;
    for (const d of ["Normal", "Hard", "Expert"] as const) {
      const c = generateChart(a, d, { trackId: "spotify:track:test", title: "t", artist: "a", source: "spotify-analysis" });
      const key = (n: { t: number; lane: number }, shift: number) => `${Math.round((n.t - shift) / 10)}:${n.lane}`;
      const first = new Set(c.notes.filter((n) => n.t >= 16000 && n.t < 32000).map((n) => key(n, 16000)));
      const again = c.notes.filter((n) => n.t >= 48000 && n.t < 64000).map((n) => key(n, 48000));
      const same = again.filter((k) => first.has(k)).length / Math.max(1, again.length);
      assert.ok(again.length > 0 && same >= 0.85, `${d}: ${Math.round(same * 100)}% of the second chorus matches the first`);
    }
  });

  it("merges a sustained note split across segments into one hold-length sustain", () => {
    const raw = song();
    // Four soft segments with the same harmony from 8 s: one held note.
    for (const s of raw.segments.filter((x) => x.start >= 8 && x.start < 9)) Object.assign(s, { loudness_start: -12, loudness_max: -11, pitches: oneHot(4), timbre: timbre(50, 0) });
    const a = rhythmFromSpotifyAnalysis(raw)!;
    const head = a.onsets.find((o) => o.t === 8000)!;
    assert.ok((head.sustain ?? 0) >= 800, `sustain ${head.sustain}`);
  });

  it("uses the real bar length (3/4) for bar positions", () => {
    const a = rhythmFromSpotifyAnalysis(song({ meter: 3 }))!;
    const { slots } = buildSlots(a, segmenting(a));
    const beatInBar = new Set(slots.filter((s) => s.level === 0).map((s) => Number(s.barPos.split(":")[0])));
    assert.deepEqual([...beatInBar].sort(), [0, 1, 2]);
    assert.equal(slots.filter((s) => s.level === 0 && s.metric === 1).length, a.downbeats!.length);
  });

  it("rates harder difficulties at least as high in stars", () => {
    const set = generateChartSet(rhythmFromSpotifyAnalysis(song())!, { trackId: "spotify:track:t", title: "t", artist: "a", source: "spotify-analysis" });
    const stars = set.map(chartStars);
    for (let i = 1; i < stars.length; i++) assert.ok(stars[i]! >= stars[i - 1]!, stars.join(" ≤ "));
    assert.ok(stars[4]! > stars[0]!);
  });
});
