// Beat and downbeat tracking with Beat This! (Foscarin, Schlüter & Widmer,
// ISMIR 2024; code and weights MIT, github.com/CPJKU/beat_this), small model,
// converted to ONNX (scripts/models/export_beat_this.py).
//
// This file ports the model's input and output stages from the reference code:
// - LogMelSpect: torchaudio MelSpectrogram(22050 Hz, n_fft 1024, hop 441 → 50 fps,
//   30–11000 Hz, 128 Slaney mels, no filter norm, power 1, frame-length
//   normalisation = 1/√n_fft), then log1p(1000·x).
// - split_piece / aggregate_prediction: 1500-frame chunks, 6-frame borders,
//   "keep_first" overlap.
// - Postprocessor "minimal": peaks of a 7-frame max filter with logit > 0,
//   adjacent peaks merged, downbeats snapped to the nearest beat.

export const BT_SR = 22050;
export const BT_FPS = 50;
const N_FFT = 1024;
const HOP = 441;
const N_MELS = 128;
const CHUNK = 1500;
const BORDER = 6;

/** Runs the model on one chunk: input (1, T, 128) → logits (1, T, 2) [beat, downbeat]. */
export type BeatModel = (spect: Float32Array, frames: number) => Promise<Float32Array>;

// Slaney mel scale (torchaudio mel_scale="slaney").
const F_SP = 200 / 3;
const MIN_LOG_MEL = 1000 / F_SP;
const LOGSTEP = Math.log(6.4) / 27;
const hzToMel = (f: number) => (f >= 1000 ? MIN_LOG_MEL + Math.log(f / 1000) / LOGSTEP : f / F_SP);
const melToHz = (m: number) => (m >= MIN_LOG_MEL ? 1000 * Math.exp(LOGSTEP * (m - MIN_LOG_MEL)) : F_SP * m);

/** torchaudio.functional.melscale_fbanks(norm=None, mel_scale="slaney"), as [mel][bin]. */
function melBank(): Float32Array[] {
  const nFreqs = N_FFT / 2 + 1;
  const allFreqs = Array.from({ length: nFreqs }, (_, i) => ((BT_SR / 2) * i) / (nFreqs - 1));
  const mMin = hzToMel(30);
  const mMax = hzToMel(11000);
  const fPts = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(mMin + ((mMax - mMin) * i) / (N_MELS + 1)));
  const bank: Float32Array[] = [];
  for (let m = 0; m < N_MELS; m++) {
    const w = new Float32Array(nFreqs);
    for (let k = 0; k < nFreqs; k++) {
      const down = (allFreqs[k]! - fPts[m]!) / (fPts[m + 1]! - fPts[m]!);
      const up = (fPts[m + 2]! - allFreqs[k]!) / (fPts[m + 2]! - fPts[m + 1]!);
      w[k] = Math.max(0, Math.min(down, up));
    }
    bank.push(w);
  }
  return bank;
}

let fftTables: { cos: Float64Array; sin: Float64Array; rev: Uint32Array } | null = null;
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (!fftTables) {
    const cos = new Float64Array(n / 2);
    const sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) (cos[i] = Math.cos((-2 * Math.PI * i) / n)), (sin[i] = Math.sin((-2 * Math.PI * i) / n));
    const rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    fftTables = { cos, sin, rev };
  }
  const { cos, sin, rev } = fftTables;
  for (let i = 0; i < n; i++) {
    const j = rev[i]!;
    if (i < j) {
      let t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
      t = im[i]!;
      im[i] = im[j]!;
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]!;
        const wi = sin[k * step]!;
        const a = i + k;
        const b = a + half;
        const tr = re[b]! * wr - im[b]! * wi;
        const ti = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
    }
  }
}

/** Log-mel spectrogram of 22 050 Hz mono audio: frames × 128, row-major. */
export function logMelSpect(x: Float32Array): { data: Float32Array; frames: number } {
  const pad = N_FFT / 2;
  // Reflect padding (torch.stft center=True, pad_mode="reflect").
  const n = x.length;
  const at = (i: number): number => {
    if (n === 1) return x[0]!;
    let k = i - pad;
    while (k < 0 || k >= n) k = k < 0 ? -k : 2 * (n - 1) - k;
    return x[k]!;
  };
  const frames = 1 + Math.floor(n / HOP);
  const win = new Float64Array(N_FFT).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT)); // periodic Hann (torch default)
  // normalized="frame_length" → torch.stft(normalized=True): scale by 1/√n_fft.
  const winNorm = Math.sqrt(N_FFT);
  const bank = melBank();
  // Only non-zero filter ranges are summed.
  const ranges = bank.map((w) => {
    let a = 0;
    while (a < w.length && w[a] === 0) a++;
    let b = w.length - 1;
    while (b > a && w[b] === 0) b--;
    return [a, b] as const;
  });
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const mag = new Float64Array(N_FFT / 2 + 1);
  const out = new Float32Array(frames * N_MELS);
  for (let f = 0; f < frames; f++) {
    const s = f * HOP;
    for (let i = 0; i < N_FFT; i++) {
      re[i] = at(s + i) * win[i]!;
      im[i] = 0;
    }
    fftInPlace(re, im);
    for (let k = 0; k <= N_FFT / 2; k++) mag[k] = Math.hypot(re[k]!, im[k]!) / winNorm;
    for (let m = 0; m < N_MELS; m++) {
      const w = bank[m]!;
      const [a, b] = ranges[m]!;
      let acc = 0;
      for (let k = a; k <= b; k++) acc += w[k]! * mag[k]!;
      out[f * N_MELS + m] = Math.log1p(1000 * acc);
    }
  }
  return { data: out, frames };
}

/** Runs the model over the whole piece in overlapping chunks; returns logits (frames × 2). */
export async function beatLogits(spect: Float32Array, frames: number, model: BeatModel, onProgress?: (f: number) => void): Promise<Float32Array> {
  // split_piece(avoid_short_end=True)
  const starts: number[] = [];
  for (let s = -BORDER; s < frames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (frames > CHUNK - 2 * BORDER) starts[starts.length - 1] = frames - (CHUNK - BORDER);
  const out = new Float32Array(frames * 2);
  // keep_first: later chunks are written first, so earlier ones win the overlap.
  const results: { start: number; logits: Float32Array; len: number }[] = [];
  for (let c = 0; c < starts.length; c++) {
    const start = starts[c]!;
    const from = Math.max(start, 0);
    const to = Math.min(start + CHUNK, frames);
    const left = Math.max(0, -start);
    const right = Math.max(0, Math.min(BORDER, start + CHUNK - frames));
    const len = left + (to - from) + right;
    const x = new Float32Array(len * N_MELS);
    x.set(spect.subarray(from * N_MELS, to * N_MELS), left * N_MELS);
    results.push({ start, logits: await model(x, len), len });
    onProgress?.((c + 1) / starts.length);
  }
  for (let c = results.length - 1; c >= 0; c--) {
    const { start, logits, len } = results[c]!;
    for (let i = BORDER; i < len - BORDER; i++) {
      const t = start + i;
      if (t < 0 || t >= frames) continue;
      out[t * 2] = logits[i * 2]!;
      out[t * 2 + 1] = logits[i * 2 + 1]!;
    }
  }
  return out;
}

function peaks(logits: Float32Array, frames: number, ch: number): number[] {
  const idx: number[] = [];
  for (let t = 0; t < frames; t++) {
    const v = logits[t * 2 + ch]!;
    if (v <= 0) continue;
    let max = -Infinity;
    for (let k = Math.max(0, t - 3); k <= Math.min(frames - 1, t + 3); k++) max = Math.max(max, logits[k * 2 + ch]!);
    if (v === max) idx.push(t);
  }
  // deduplicate_peaks(width=1): runs of adjacent frames become their mean.
  const out: number[] = [];
  let p = -10;
  let c = 0;
  for (const q of idx) {
    if (c && q - p <= 1) {
      c++;
      p += (q - p) / c;
    } else {
      if (c) out.push(p);
      p = q;
      c = 1;
    }
  }
  if (c) out.push(p);
  return out;
}

/** Postprocessor "minimal": beat and downbeat times in ms. */
export function beatsFromLogits(logits: Float32Array, frames: number): { beats: number[]; downbeats: number[] } {
  const beats = peaks(logits, frames, 0).map((f) => (f / BT_FPS) * 1000);
  const downs = peaks(logits, frames, 1).map((f) => (f / BT_FPS) * 1000);
  const snapped = beats.length ? downs.map((d) => beats.reduce((best, b) => (Math.abs(b - d) < Math.abs(best - d) ? b : best), beats[0]!)) : downs;
  return { beats, downbeats: [...new Set(snapped)].sort((a, b) => a - b) };
}
