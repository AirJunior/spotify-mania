// Note transcription with Basic Pitch (Spotify, ICASSP 2022; Apache-2.0,
// github.com/spotify/basic-pitch), using its official ONNX export (nmp.onnx).
//
// Ports the reference windowing and decoding:
// - inference.py: 22 050 Hz audio, left-padded by half the overlap, cut into
//   43 844-sample windows (172 frames at 86 fps) with 30 overlapping frames;
//   15 frames trimmed from each side of every window, then concatenated.
// - note_creation.output_to_notes_polyphonic (defaults: onset 0.5, frame 0.3,
//   min length 11 frames, inferred onsets, energy tolerance 11), without the
//   "melodia trick" (we only need notes that start with a detected onset).

export const BP_SR = 22050;
export const BP_FPS = 86; // AUDIO_SAMPLE_RATE // FFT_HOP
const HOP = 256;
const N_SAMPLES = BP_SR * 2 - HOP; // 43 844
const WIN_FRAMES = 172;
const OVERLAP_FRAMES = 30;
const OVERLAP_LEN = OVERLAP_FRAMES * HOP;
const WIN_HOP = N_SAMPLES - OVERLAP_LEN;
const BINS = 88;
const MIDI_OFFSET = 21;

/** Runs the model on a batch of windows (n, 43844, 1) → [note (n,172,88), onset (n,172,88)]. */
export type PitchModel = (windows: Float32Array, n: number) => Promise<{ note: Float32Array; onset: Float32Array }>;

export interface PitchNote {
  startMs: number;
  endMs: number;
  midi: number;
  /** Mean frame activation over the note, 0–1. */
  amp: number;
}

/** Frame activations for the whole piece (frames × 88 each). */
export async function pitchActivations(x: Float32Array, model: PitchModel, onProgress?: (f: number) => void, batch = 8): Promise<{ note: Float32Array; onset: Float32Array; frames: number }> {
  const padded = new Float32Array(x.length + OVERLAP_LEN / 2);
  padded.set(x, OVERLAP_LEN / 2);
  const starts: number[] = [];
  for (let i = 0; i < padded.length; i += WIN_HOP) starts.push(i);
  const keep = WIN_FRAMES - OVERLAP_FRAMES; // frames kept per window
  const half = OVERLAP_FRAMES / 2;
  const total = Math.floor((x.length / WIN_HOP) * keep);
  const note = new Float32Array(starts.length * keep * BINS);
  const onset = new Float32Array(starts.length * keep * BINS);
  for (let b = 0; b < starts.length; b += batch) {
    const n = Math.min(batch, starts.length - b);
    const win = new Float32Array(n * N_SAMPLES);
    for (let k = 0; k < n; k++) win.set(padded.subarray(starts[b + k]!, Math.min(padded.length, starts[b + k]! + N_SAMPLES)), k * N_SAMPLES);
    const out = await model(win, n);
    for (let k = 0; k < n; k++) {
      const dst = (b + k) * keep * BINS;
      const src = (k * WIN_FRAMES + half) * BINS;
      note.set(out.note.subarray(src, src + keep * BINS), dst);
      onset.set(out.onset.subarray(src, src + keep * BINS), dst);
    }
    onProgress?.((b + n) / starts.length);
  }
  const frames = Math.min(total, starts.length * keep);
  return { note: note.subarray(0, frames * BINS), onset: onset.subarray(0, frames * BINS), frames };
}

/**
 * Time of an output frame. Each window keeps 142 frames but advances only
 * 36 164 samples (≈141.3 frames), so frame index × hop drifts; this maps a
 * frame through its window instead (and undoes the left padding).
 */
export function frameToMs(j: number): number {
  const keep = WIN_FRAMES - OVERLAP_FRAMES;
  const w = Math.floor(j / keep);
  const r = j - w * keep;
  return Math.max(0, ((w * WIN_HOP + (r + OVERLAP_FRAMES / 2) * HOP - OVERLAP_LEN / 2) / BP_SR) * 1000);
}

/** Decodes activations into notes (onset-anchored, polyphonic). */
export function decodeNotes(act: { note: Float32Array; onset: Float32Array; frames: number }, onsetThresh = 0.5, frameThresh = 0.3, minLen = 11, energyTol = 11): PitchNote[] {
  const { note, frames } = act;
  // get_infered_onsets: max of predicted onsets and rescaled positive frame differences (n_diff 2).
  let onMax = 0;
  for (const v of act.onset) if (v > onMax) onMax = v;
  const diff = new Float32Array(frames * BINS);
  let dMax = 0;
  for (let t = 2; t < frames; t++) {
    for (let f = 0; f < BINS; f++) {
      const v = note[t * BINS + f]!;
      const d = Math.max(0, Math.min(v - note[(t - 1) * BINS + f]!, v - note[(t - 2) * BINS + f]!));
      diff[t * BINS + f] = d;
      if (d > dMax) dMax = d;
    }
  }
  const onsets = new Float32Array(frames * BINS);
  for (let i = 0; i < onsets.length; i++) onsets[i] = Math.max(act.onset[i]!, dMax > 0 ? (onMax * diff[i]!) / dMax : 0);
  // Peaks along time (scipy argrelmax: strictly greater than both neighbours) above the onset threshold.
  const cands: [number, number][] = [];
  for (let t = 1; t < frames - 1; t++) {
    for (let f = 0; f < BINS; f++) {
      const v = onsets[t * BINS + f]!;
      if (v >= onsetThresh && v > onsets[(t - 1) * BINS + f]! && v > onsets[(t + 1) * BINS + f]!) cands.push([t, f]);
    }
  }
  // Backwards in time (as the reference: np.where order reversed).
  cands.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const energy = note.slice();
  const out: PitchNote[] = [];
  for (const [start, f] of cands) {
    if (start >= frames - 1) continue;
    let i = start + 1;
    let k = 0;
    while (i < frames - 1 && k < energyTol) {
      k = energy[i * BINS + f]! < frameThresh ? k + 1 : 0;
      i++;
    }
    i -= k;
    if (i - start <= minLen) continue;
    let sum = 0;
    for (let t = start; t < i; t++) {
      sum += note[t * BINS + f]!;
      energy[t * BINS + f] = 0;
      if (f < BINS - 1) energy[t * BINS + f + 1] = 0;
      if (f > 0) energy[t * BINS + f - 1] = 0;
    }
    out.push({ startMs: frameToMs(start), endMs: frameToMs(i), midi: f + MIDI_OFFSET, amp: sum / (i - start) });
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
}
