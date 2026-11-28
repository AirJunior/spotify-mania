// Music-reactive environment: each signal must follow its real input
// (Spotify-style analysis, the chart's grid, or the audio itself).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analysisSignal, BANDS, chartSignal, computeSpectrogram, emptyFrame, liveSignal, parseColour } from "../src/render/environment.ts";
import { envConfig } from "../src/ui/environment-setup.ts";
import { sanitizeSettings } from "../src/settings/settings.ts";
import type { RhythmAnalysis } from "../src/analysis/rhythm.ts";
import type { Chart } from "../src/core/chart/chart.ts";

const analysis = (): RhythmAnalysis => ({
  durationMs: 10000,
  bpm: 120,
  bpmConfidence: 0.9,
  beats: Array.from({ length: 20 }, (_, i) => i * 500),
  downbeats: [0, 4, 8, 12, 16],
  onsets: [{ t: 2000, strength: 0.9 }, { t: 2600, strength: 0.1 }] as RhythmAnalysis["onsets"],
  // Quiet first half, loud second half.
  energy: { hopMs: 100, values: Array.from({ length: 100 }, (_, i) => (i < 50 ? 0.1 : 0.9)) },
  segments: [{ start: 0, end: 5000 }, { start: 5000, end: 10000 }] as NonNullable<RhythmAnalysis["segments"]>,
  method: "test",
});

describe("environment signals", () => {
  it("analysis: beats, bars, accents and phrases decay from their real times; loudness follows the envelope", () => {
    const s = analysisSignal(analysis());
    const f = emptyFrame();
    assert.equal(s.kind, "analysis");
    s.sample(1000, f);
    assert.ok(f.beat > 0.95 && f.bar < 0.01, "beat 2 is not a bar start");
    s.sample(1100, f);
    assert.ok(f.beat > 0.4 && f.beat < 0.7);
    s.sample(1400, f);
    assert.equal(f.beat, 0);
    s.sample(2000, f);
    assert.ok(f.bar > 0.95 && f.accent > 0.95);
    s.sample(2600, f);
    assert.equal(f.accent, 0, "weak onsets are not accents");
    s.sample(3000, f);
    const quiet = f.energy;
    assert.equal(f.phrase, 0);
    s.sample(5000, f);
    assert.ok(f.phrase > 0.95, "section change");
    s.sample(7000, f);
    assert.ok(f.energy > quiet + 0.5);
    assert.equal(f.bands, null, "Spotify's analysis has no spectrum");
    // Bass stand-in: beat strength scaled by loudness (louder section → bigger pulse on the same beat).
    s.sample(3000, f);
    const qb = f.bass;
    s.sample(7000, f);
    assert.ok(f.bass > qb);
    // Seeking back works.
    s.sample(1000, f);
    assert.ok(f.beat > 0.95);
  });

  it("chart: beat grid from BPM points, events from generated charts, density as loudness", () => {
    const chart = {
      meta: { durationMs: 8000 },
      timing: { offsetMs: 0, bpm: [{ t: 0, bpm: 120 }] },
      events: [{ t: 0, type: "phrase" }, { t: 4000, type: "phrase" }, { t: 2000, type: "downbeat" }],
      notes: Array.from({ length: 16 }, (_, i) => ({ t: 4000 + i * 250, lane: i % 4 })),
    } as unknown as Chart;
    const s = chartSignal(chart)!;
    const f = emptyFrame();
    assert.equal(s.kind, "chart");
    s.sample(1500, f);
    assert.ok(f.beat > 0.95);
    s.sample(2000, f);
    assert.ok(f.bar > 0.95);
    s.sample(1000, f);
    assert.equal(f.energy, 0, "no notes yet");
    s.sample(4000, f);
    assert.ok(f.phrase > 0.95, "the first phrase marker (song start) is skipped, the second counts");
    s.sample(5500, f);
    assert.ok(f.energy > 0.5);
  });

  it("live audio: bass, bands and accents are measured from the sound", async () => {
    const sr = 22050;
    const pcm = new Float32Array(sr * 2);
    for (let i = 0; i < sr; i++) pcm[i] = 0.6 * Math.sin((2 * Math.PI * 60 * i) / sr); // 1 s of 60 Hz
    for (let i = sr; i < 2 * sr; i++) pcm[i] = 0.6 * Math.sin((2 * Math.PI * 4000 * i) / sr); // then 1 s of 4 kHz
    const spec = await computeSpectrogram(pcm, sr, { yieldEvery: 0 });
    assert.equal(spec.fps, 30);
    assert.ok(Math.abs(spec.frames - 60) <= 1);
    const s = liveSignal(spec, null);
    const f = emptyFrame();
    s.sample(500, f);
    const low = f.bass;
    const hiBand = spec.centers.findIndex((c) => c > 3500);
    const lowFrameHigh = f.bands![hiBand]!;
    s.sample(1500, f);
    assert.equal(s.kind, "live");
    assert.equal(f.bands!.length, BANDS);
    assert.ok(low > 0.6, `bass during 60 Hz: ${low}`);
    assert.ok(f.bass < 0.3, `bass during 4 kHz: ${f.bass}`);
    assert.ok(f.bands![hiBand]! > lowFrameHigh + 0.4, "the 4 kHz band rises");

    // A kick after silence is an accent.
    const kick = new Float32Array(sr);
    for (let i = sr / 2; i < sr / 2 + 2000; i++) kick[i] = Math.sin((2 * Math.PI * 55 * i) / sr) * (1 - (i - sr / 2) / 2000);
    const ks = liveSignal(await computeSpectrogram(kick, sr, { yieldEvery: 0 }), null);
    let accent = 0;
    for (let t = 0; t < 1000; t += 33) {
      ks.sample(t, f);
      if (t < 400) assert.equal(f.accent, 0, "silence has no accents");
      accent = Math.max(accent, f.accent);
    }
    assert.ok(accent > 0.5);
  });

  it("settings: effects off disables it, reduced effects reduce motion, colours parse", () => {
    const d = sanitizeSettings(null);
    assert.equal(envConfig(d).style, "glow");
    assert.equal(envConfig({ ...d, effects: "off" }).style, "off");
    assert.equal(envConfig({ ...d, effects: "reduced" }).reduced, true);
    assert.equal(envConfig({ ...d, envMotion: "reduced" }).reduced, true);
    assert.equal(envConfig({ ...d, particles: false }).particles, 0);
    assert.equal(sanitizeSettings({ envStyle: "lasers", envIntensity: 9 } as never).envStyle, "glow");
    assert.equal(sanitizeSettings({ envIntensity: 9 } as never).envIntensity, 1);
    assert.deepEqual(parseColour("#ffb43d"), [255, 180, 61]);
    assert.deepEqual(parseColour("rgb(10, 20, 30)"), [10, 20, 30]);
    assert.equal(parseColour("nope"), null);
  });
});
