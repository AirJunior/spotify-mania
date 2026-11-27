// Refines the built-in analysis of a local audio file with two neural models:
// Beat This! (beats, downbeats) and Basic Pitch (notes → melody register,
// sustained notes, melodic onsets without a drum hit, repeated sections).
// Pure logic: the models are passed in, so this runs the same in tests (Node)
// and in Spotify (onnxruntime-web).

import type { Band, Onset, RhythmAnalysis, Segment } from "../rhythm.ts";
import { BT_SR, beatLogits, beatsFromLogits, logMelSpect, type BeatModel } from "./beat-this.ts";
import { BP_SR, decodeNotes, pitchActivations, type PitchModel, type PitchNote } from "./basic-pitch.ts";
import { resample } from "./resample.ts";

export interface Models {
  beats: BeatModel;
  pitch: PitchModel;
}

export interface EnhanceReport {
  beats: number;
  downbeats: number;
  notes: number;
  addedOnsets: number;
  repeats: number;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1]! : 0;
};

export async function enhanceAnalysis(a: RhythmAnalysis, samples: Float32Array, sampleRate: number, models: Models, onProgress?: (fraction: number, stage: string) => void): Promise<{ analysis: RhythmAnalysis; report: EnhanceReport }> {
  const x = resample(samples, sampleRate, BT_SR); // both models use 22 050 Hz
  if (BP_SR !== BT_SR) throw new Error("model sample rates differ");

  // ---- Beats and downbeats ----
  const spect = logMelSpect(x);
  const logits = await beatLogits(spect.data, spect.frames, models.beats, (f) => onProgress?.(0.55 * f, "beats"));
  const bt = beatsFromLogits(logits, spect.frames);
  const out: RhythmAnalysis = { ...a, onsets: a.onsets.map((o) => ({ ...o })) };
  const methods = [a.method];
  if (bt.beats.length >= 8) {
    const ibi = bt.beats.slice(1).map((b, i) => b - bt.beats[i]!);
    const med = median(ibi);
    const steady = ibi.filter((d) => Math.abs(d / med - 1) < 0.08).length / ibi.length;
    const downSet = new Set(bt.downbeats.map((d) => Math.round(d)));
    const oldBeats = a.beats;
    out.beats = bt.beats.map((b) => Math.round(b));
    out.downbeats = out.beats.flatMap((b, i) => (downSet.has(b) ? [i] : []));
    // Beat times come in 20 ms frames, so one gap is coarse; when the tempo is steady,
    // the average over the whole run is exact.
    const span = (bt.beats[bt.beats.length - 1]! - bt.beats[0]!) / (bt.beats.length - 1);
    out.bpm = Math.round((60000 / (steady >= 0.8 ? span : med)) * 10) / 10;
    out.bpmConfidence = Math.round(Math.max(a.bpmConfidence, steady) * 100) / 100;
    // Keep the built-in triplet detection, mapped onto the new beats.
    if (a.triplet && oldBeats.length) {
      out.triplet = out.beats.map((b) => {
        let k = 0;
        while (k + 1 < oldBeats.length && Math.abs(oldBeats[k + 1]! - b) < Math.abs(oldBeats[k]! - b)) k++;
        return a.triplet![k] ?? false;
      });
    }
    methods.push("beat-this-small");
  }

  // ---- Notes ----
  const act = await pitchActivations(x, models.pitch, (f) => onProgress?.(0.55 + 0.4 * f, "notes"));
  const notes = decodeNotes(act).filter((n) => n.amp >= 0.3);
  let added = 0;
  if (notes.length) {
    methods.push("basic-pitch");
    // Sustain: a confident note starting at an onset holds as long as the note.
    for (const o of out.onsets) {
      const n = notes.find((q) => Math.abs(q.startMs - o.t) <= 50 && q.amp >= 0.4);
      if (n) o.sustain = Math.max(o.sustain ?? 0, n.endMs - n.startMs);
    }
    // Melodic onsets the spectral-flux detector missed (soft vocal or synth entries).
    const sorted = [...out.onsets].sort((p, q) => p.t - q.t);
    for (const n of notes) {
      if (n.amp < 0.5) continue;
      if (sorted.some((o) => Math.abs(o.t - n.startMs) <= 60)) continue;
      const band: Band = n.midi < 48 ? "low" : n.midi > 72 ? "high" : "mid";
      out.onsets.push({ t: Math.round(n.startMs), strength: Math.min(1, 0.15 + 0.35 * n.amp), band, perc: 0.1, sustain: n.endMs - n.startMs });
      added++;
    }
    out.onsets.sort((p, q) => p.t - q.t);
    applyMelodicRegister(out.onsets, notes);
    if (out.segments?.length) out.segments = markRepeats(out.segments, notes);
  }
  onProgress?.(1, "done");
  out.method = methods.join("+");
  return {
    analysis: out,
    report: { beats: out.beats.length, downbeats: out.downbeats?.length ?? 0, notes: notes.length, addedOnsets: added, repeats: out.segments?.filter((s) => s.repeatOf !== undefined).length ?? 0 },
  };
}

/**
 * Register 0–1 from the melody: the highest confident note sounding at each
 * onset, scaled within ±6 s so lanes follow local rises and falls.
 */
function applyMelodicRegister(onsets: Onset[], notes: PitchNote[]): void {
  const mel = onsets.map((o) => {
    let best = -1;
    for (const n of notes) {
      if (n.startMs > o.t + 40) break;
      if (n.endMs >= o.t - 20 && n.amp >= 0.35 && n.midi > best) best = n.midi;
    }
    return best;
  });
  for (let i = 0; i < onsets.length; i++) {
    if (mel[i]! < 0) continue;
    let mn = Infinity;
    let mx = -Infinity;
    for (let k = 0; k < onsets.length; k++) {
      if (mel[k]! < 0 || Math.abs(onsets[k]!.t - onsets[i]!.t) > 6000) continue;
      mn = Math.min(mn, mel[k]!);
      mx = Math.max(mx, mel[k]!);
    }
    const range = Math.max(5, mx - mn);
    const reg = Math.max(0, Math.min(1, 0.5 + (mel[i]! - (mx + mn) / 2) / range));
    const o = onsets[i]!;
    o.pitch = o.pitch === undefined ? reg : 0.75 * reg + 0.25 * o.pitch;
  }
}

/** Marks a section as repeating an earlier one when their pitch-class content and length match. */
function markRepeats(segments: Segment[], notes: PitchNote[]): Segment[] {
  const prof = segments.map((s) => {
    const h = new Array<number>(12).fill(0);
    for (const n of notes) {
      const a = Math.max(s.start, n.startMs);
      const b = Math.min(s.end, n.endMs);
      if (b > a) h[n.midi % 12]! += (b - a) * n.amp;
    }
    return h;
  });
  const cos = (p: number[], q: number[]) => {
    let pq = 0;
    let pp = 0;
    let qq = 0;
    for (let i = 0; i < 12; i++) (pq += p[i]! * q[i]!), (pp += p[i]! * p[i]!), (qq += q[i]! * q[i]!);
    return pp && qq ? pq / Math.sqrt(pp * qq) : 0;
  };
  const out = segments.map((s) => ({ ...s }));
  for (let i = 0; i < out.length; i++) {
    const di = out[i]!.end - out[i]!.start;
    if (di < 6000) continue;
    for (let k = 0; k < i; k++) {
      const dk = out[k]!.end - out[k]!.start;
      if (di / dk > 0.8 && di / dk < 1.25 && Math.abs(out[i]!.intensity - out[k]!.intensity) < 0.2 && cos(prof[i]!, prof[k]!) > 0.95) {
        out[i]!.repeatOf = out[k]!.repeatOf ?? k;
        break;
      }
    }
  }
  return out;
}
