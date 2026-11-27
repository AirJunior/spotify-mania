// The neural analysis path (Beat This! + Basic Pitch) with the real ONNX models,
// run by onnxruntime-web in Node: the same TypeScript pre/post-processing the
// app uses. Synthetic audio with known beats and notes; deterministic.

import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import { resample } from "../src/analysis/ml/resample.ts";
import { beatLogits, beatsFromLogits, logMelSpect } from "../src/analysis/ml/beat-this.ts";
import { decodeNotes, pitchActivations } from "../src/analysis/ml/basic-pitch.ts";
import { enhanceAnalysis, type Models } from "../src/analysis/ml/enhance.ts";
import { MODEL_FILES, modelsFromSessions } from "../src/analysis/ml/ort-models.ts";
import { analyzePcm } from "../src/analysis/rhythm.ts";
import { generateChartSet } from "../src/analysis/chart-generator.ts";

let models: Models;
before(async () => {
  ort.env.wasm.numThreads = 1;
  const load = (f: string) => ort.InferenceSession.create(readFileSync(new URL(`../models/${f}`, import.meta.url)));
  models = modelsFromSessions(ort as never, (await load(MODEL_FILES.beats)) as never, (await load(MODEL_FILES.pitch)) as never);
});

/** Kick/snare at `bpm` plus a decaying melody (one note per beat), 44.1 kHz. */
function track(bpm: number, secs: number, melody: number[]): Float32Array {
  const sr = 44100;
  const x = new Float32Array(sr * secs);
  const beat = 60 / bpm;
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let k = 0; k * beat < secs - 1; k++) {
    const s = Math.round(k * beat * sr);
    for (let i = 0; i < 0.2 * sr; i++) {
      const e = Math.exp(-i / (0.03 * sr));
      x[s + i]! += k % 2 === 0 ? 0.7 * Math.sin((2 * Math.PI * 55 * i) / sr) * e : 0.3 * noise() * e;
    }
    const f0 = 440 * 2 ** ((melody[k % melody.length]! - 69) / 12);
    for (let i = 0; i < beat * sr * 0.9; i++) {
      let v = 0;
      for (let h = 1; h <= 4; h++) v += Math.sin((2 * Math.PI * f0 * h * i) / sr) / h;
      x[s + i]! += 0.12 * v * Math.exp(-i / (0.4 * sr));
    }
  }
  return x;
}

describe("neural analysis (Beat This!, Basic Pitch)", () => {
  it("resamples to 22 050 Hz without shifting pitch or level", () => {
    const sr = 44100;
    const x = new Float32Array(sr).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr));
    const y = resample(x, sr, 22050);
    assert.equal(y.length, 22050);
    let dot = 0;
    for (let i = 1000; i < 21000; i++) dot += y[i]! * Math.sin((2 * Math.PI * 1000 * i) / 22050);
    assert.ok(Math.abs(dot / 20000 - 0.25) < 0.01, `in-phase energy ${dot / 20000}`);
  });

  it("tracks beats and bars at 120 BPM", async () => {
    const x = resample(track(120, 20, [60, 64, 67, 72]), 44100, 22050);
    const s = logMelSpect(x);
    assert.equal(s.frames, 1 + Math.floor(x.length / 441));
    const { beats, downbeats } = beatsFromLogits(await beatLogits(s.data, s.frames, models.beats), s.frames);
    const truth = Array.from({ length: 38 }, (_, k) => k * 500);
    const hit = truth.filter((t) => beats.some((b) => Math.abs(b - t) <= 30)).length;
    assert.ok(hit / truth.length >= 0.9, `beat recall ${hit}/${truth.length}`);
    const gaps = downbeats.slice(1).map((d, i) => Math.round((d - downbeats[i]!) / 500));
    assert.ok(gaps.filter((g) => g === 4).length / gaps.length >= 0.8, `bar lengths ${gaps.join(",")}`);
  });

  it("transcribes a melody with the right pitches and timing", async () => {
    const sr = 22050;
    const melody = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60, 55];
    const x = new Float32Array(sr * 12);
    melody.forEach((m, k) => {
      const f0 = 440 * 2 ** ((m - 69) / 12);
      const s = Math.round((0.5 + k * 0.9) * sr);
      for (let i = 0; i < 0.7 * sr && s + i < x.length; i++) {
        let v = 0;
        for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * f0 * h * i) / sr) / h;
        x[s + i]! += 0.25 * Math.exp(-i / (0.5 * sr)) * Math.min(1, i / 50) * v;
      }
    });
    const notes = decodeNotes(await pitchActivations(x, models.pitch));
    melody.forEach((m, k) => {
      const t = (0.5 + k * 0.9) * 1000;
      assert.ok(notes.some((n) => n.midi === m && Math.abs(n.startMs - t) <= 30), `note ${m} at ${t} ms`);
    });
  });

  it("refines the built-in analysis and still generates valid charts", async () => {
    const x = track(112, 30, [60, 64, 67, 72, 71, 67, 64, 62]);
    const a = await analyzePcm(x, 44100, { yieldEvery: 0 });
    const { analysis, report } = await enhanceAnalysis(a, x, 44100, models);
    assert.ok(analysis.bpm !== null && Math.abs(analysis.bpm - 112) < 1, `bpm ${analysis.bpm}`);
    assert.match(analysis.method, /beat-this-small\+basic-pitch/);
    assert.ok(report.notes >= 40, `notes ${report.notes}`);
    assert.ok(analysis.onsets.some((o) => o.pitch !== undefined));
    const set = generateChartSet(analysis, { trackId: "file:ml", title: "ml", artist: "test", source: "audio-file" });
    assert.equal(set.length, 5);
  });
});
