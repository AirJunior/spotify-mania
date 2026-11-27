// Rhythm analysis of decoded audio (user-provided files only). Pure TS.
//
// Ported from librosa's algorithms (ISC licence), adapted:
// - log-power mel spectrogram (2048/512, 96 bands) + median-filter HPSS
// - superflux onset strength (lag 1, freq max-filter 3) on full, percussive,
//   harmonic and three band ranges; librosa peak picking (30/100 ms, δ 0.07)
// - tempo: windowed autocorrelation tempogram + log-normal prior (120 BPM,
//   1 octave), then half/double-tempo correction by beat-alignment evidence
// - beats: Ellis (2007) dynamic programming, tightness 100, edge trimming
// - bars (4/4 assumption), per-beat straight/triplet subdivision, energy,
//   and phrase boundaries from a beat-synchronous novelty curve.
// Everything here is an estimate; see docs/CHART_FORMAT.md for limits.

import { fft, hpss, melFilterbank, movingAverage, normalize01, peakPick, powerToDb, superflux } from "./dsp.ts";

export { fft };

export type Band = "low" | "mid" | "high";

export interface Onset {
  t: number; // ms
  /** Onset envelope peak, 0–1. */
  strength: number;
  band: Band;
  /** Share of the onset that is percussive (HPSS), 0–1. */
  perc?: number;
  /** Rough register of the harmonic content, 0 (low) – 1 (high). Not a pitch tracker. */
  pitch?: number;
  /** How long harmonic energy sustains after the onset (ms). */
  sustain?: number;
}

export interface Segment {
  start: number;
  end: number;
  /** Relative intensity within the song, 0–1. */
  intensity: number;
  /** Index of an earlier segment this one repeats (e.g. a second chorus); charted the same way. */
  repeatOf?: number;
}

/** Shared input of the chart generator (from local audio or Spotify's analysis). */
export interface RhythmAnalysis {
  durationMs: number;
  bpm: number | null;
  /** 0–1; below ~0.2 the tempo is a guess. */
  bpmConfidence: number;
  /** Beat times in ms (empty when no usable grid). */
  beats: number[];
  /** Beat indices that start a bar (4/4 assumed for local audio). */
  downbeats?: number[];
  /** Per beat: true when its subdivision looks like triplets. */
  triplet?: boolean[];
  onsets: Onset[];
  /** Loudness envelope normalised to 0–1, one value per hopMs. */
  energy: { hopMs: number; values: number[] };
  /** Phrase-like spans where texture/energy is consistent (not labelled verse/chorus). */
  segments?: Segment[];
  method: string;
}

const N_FFT = 2048;
const HOP = 512;
const N_MELS = 96;
/** Flux peaks precede the true attack by about 0.88 hop (measured on synthetic hits); compensate. */
const LATENCY_FRAMES = 0.88;

export interface AnalyzeOptions {
  onProgress?: (fraction: number) => void;
  /** Yield to the event loop every N frames (0 = never). */
  yieldEvery?: number;
}

const tempoPrior = (bpm: number) => -0.5 * Math.log2(bpm / 120) ** 2; // std 1 octave

/** Ellis (2007) DP beat tracker, as in librosa.beat.beat_track. Returns beat frames. */
export function trackBeats(env: Float64Array, fps: number, bpm: number, tightness = 100, localBpm?: Float64Array): number[] {
  const n = env.length;
  if (n < 4) return [];
  const fpb = (fps * 60) / bpm;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= n;
  let sd = 0;
  for (const v of env) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / Math.max(1, n - 1)) || 1;
  const w = Math.round(fpb);
  const kernel = Array.from({ length: 2 * w + 1 }, (_, i) => Math.exp(-0.5 * (((i - w) * 32) / fpb) ** 2));
  const local = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -w; k <= w; k++) {
      const j = i + k;
      if (j >= 0 && j < n) s += (env[j]! / sd) * kernel[k + w]!;
    }
    local[i] = s;
  }
  const cum = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  let maxLocal = 0;
  for (const v of local) maxLocal = Math.max(maxLocal, v);
  let first = true;
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    let arg = -1;
    // Expected period at this frame (follows tempo changes when a local curve is given).
    const fpbI = localBpm ? (fps * 60) / localBpm[i]! : fpb;
    const lo = Math.max(1, Math.round(fpbI / 2));
    const hi = Math.round(2 * fpbI);
    for (let d = lo; d <= hi; d++) {
      const loc = i - d;
      if (loc < 0) break;
      const s = cum[loc]! - tightness * (Math.log(d) - Math.log(fpbI)) ** 2;
      if (s > best) (best = s), (arg = loc);
    }
    cum[i] = arg < 0 || (first && local[i]! < 0.01 * maxLocal) ? local[i]! : local[i]! + best;
    if (first && local[i]! >= 0.01 * maxLocal) first = false;
    back[i] = arg < 0 ? -1 : arg;
  }
  // Last beat: last local maximum of cum above half the median of maxima.
  const maxima: number[] = [];
  for (let i = 1; i < n - 1; i++) if (cum[i]! > cum[i - 1]! && cum[i]! >= cum[i + 1]!) maxima.push(i);
  if (!maxima.length) return [];
  const med = [...maxima.map((i) => cum[i]!)].sort((a, b) => a - b)[maxima.length >> 1]!;
  let last = maxima[maxima.length - 1]!;
  for (let k = maxima.length - 1; k >= 0; k--) if (cum[maxima[k]!]! * 2 > med) (last = maxima[k]!), (k = -1);
  const beats: number[] = [];
  for (let i = last; i >= 0; i = back[i]!) {
    beats.push(i);
    if (back[i]! < 0) break;
  }
  beats.reverse();
  // Trim weak beats at both ends (librosa __trim_beats).
  const sm = beats.map((b, i) => {
    let s = 0;
    let c = 0;
    for (let k = -2; k <= 2; k++) {
      const bb = beats[i + k];
      if (bb !== undefined) (s += local[bb]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 3)) / 6))), c++;
    }
    return c ? s : 0;
  });
  const thr = 0.5 * Math.sqrt(sm.reduce((a, v) => a + v * v, 0) / Math.max(1, sm.length));
  let s0 = 0;
  let s1 = beats.length;
  while (s0 < s1 && sm[s0]! <= thr) s0++;
  while (s1 > s0 && sm[s1 - 1]! <= thr) s1--;
  return beats.slice(s0, s1);
}

/** Beat-alignment evidence for a tempo hypothesis. */
function beatEvidence(env: Float64Array, beats: number[], low: Float64Array, mid: Float64Array) {
  const at = (x: Float64Array, f: number) => {
    let m = 0;
    for (let k = -1; k <= 1; k++) m = Math.max(m, x[Math.round(f) + k] ?? 0);
    return m;
  };
  const meanOf = (x: Float64Array) => x.reduce((a, v) => a + v, 0) / (x.length || 1);
  const stats = (x: Float64Array) => {
    let on = 0;
    let off = 0;
    const par = [0, 0];
    for (let i = 0; i < beats.length; i++) {
      const v = at(x, beats[i]!);
      on += v;
      par[i % 2]! += v;
      if (i + 1 < beats.length) off += at(x, (beats[i]! + beats[i + 1]!) / 2);
    }
    on /= beats.length;
    return { on, off: off / Math.max(1, beats.length - 1), alt: Math.min(par[0]!, par[1]!) / (Math.max(par[0]!, par[1]!) || 1) };
  };
  if (beats.length < 4) return { align: 0, offRatio: 1, alternation: 1, lowLevel: 0, lowOff: 0, lowAlt: 1, backbeat: 0 };
  const e = stats(env);
  const l = stats(low);
  // Backbeat: bass on one beat parity AND midrange (snare) on the other, as in
  // kick-snare alternation. At a double-time hypothesis the off parity holds
  // neither, so this only rewards the true beat level.
  const lo = [0, 0];
  const mi = [0, 0];
  const cnt = [0, 0];
  for (let i = 0; i < beats.length; i++) {
    lo[i % 2]! += at(low, beats[i]!);
    mi[i % 2]! += at(mid, beats[i]!);
    cnt[i % 2]!++;
  }
  const L = lo.map((v, i) => v / Math.max(1, cnt[i]!));
  const M = mi.map((v, i) => v / Math.max(1, cnt[i]!));
  const scale = (L[0]! + L[1]! + M[0]! + M[1]!) / 4 || 1;
  const ks = (a: number, b: number) => Math.min(L[a]! - L[b]!, M[b]! - M[a]!) / scale;
  const backbeat = Math.max(0, Math.min(1, Math.max(ks(0, 1), ks(1, 0))));
  return {
    align: e.on / (meanOf(env) || 1),
    offRatio: e.off / (e.on || 1),
    alternation: e.alt,
    lowLevel: l.on / (meanOf(low) || 1),
    lowOff: l.off / (l.on || 1),
    lowAlt: l.alt,
    backbeat,
  };
}

/** Averaged windowed autocorrelation (tempogram, librosa-style), indexed by lag. */
function tempogram(env: Float64Array, fps: number): Float64Array {
  const frames = env.length;
  const winLen = Math.min(384, frames);
  const maxLag = Math.min(winLen - 1, Math.round((fps * 60) / 40));
  const tg = new Float64Array(maxLag + 1);
  let windows = 0;
  for (let s = 0; s + winLen <= frames; s += Math.max(1, winLen >> 1)) {
    const ac = new Float64Array(maxLag + 1);
    for (let lag = 0; lag <= maxLag; lag++) {
      let v = 0;
      for (let i = s; i + lag < s + winLen; i++) v += env[i]! * env[i + lag]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i - s)) / winLen));
      ac[lag] = v;
    }
    const norm = ac[0] || 1;
    for (let lag = 0; lag <= maxLag; lag++) tg[lag] = tg[lag]! + ac[lag]! / norm;
    windows++;
  }
  if (windows) for (let lag = 0; lag < tg.length; lag++) tg[lag] = tg[lag]! / windows;
  return tg;
}

/**
 * Tempo for an onset envelope: tempogram peak with a log-normal prior gives a
 * candidate; its metrical relatives (×2, ×½, and 3:2 / 4:3 relations) are
 * refined on the tempogram, beat-tracked and scored by beat alignment, a
 * tighter prior, the backbeat and bass-aware half/double evidence.
 */
export function estimateTempo(env: Float64Array, low: Float64Array, mid: Float64Array, fps: number): { bpm: number; confidence: number } | null {
  const tg = tempogram(env, fps);
  let bpm0 = 0;
  let best0 = -Infinity;
  let tgMax = 0;
  let tgSum = 0;
  let tgN = 0;
  for (let lag = 1; lag < tg.length; lag++) {
    const b = (60 * fps) / lag;
    if (b > 300 || b < 40) continue;
    tgMax = Math.max(tgMax, tg[lag]!);
    tgSum += tg[lag]!;
    tgN++;
    const sc = Math.log1p(1e6 * tg[lag]!) + tempoPrior(b);
    if (sc > best0) (best0 = sc), (bpm0 = b);
  }
  if (!bpm0) return null;
  /** Re-fit a candidate to the tempogram peak within ±6 % (parabolic). */
  const refine = (b: number) => {
    const l0 = (60 * fps) / b;
    let best = Math.round(l0);
    for (let l = Math.floor(l0 * 0.94); l <= Math.ceil(l0 * 1.06); l++) if (l > 1 && l < tg.length - 1 && tg[l]! > (tg[best] ?? -Infinity)) best = l;
    if (best <= 1 || best >= tg.length - 1) return b;
    const [a, c, e] = [tg[best - 1]!, tg[best]!, tg[best + 1]!];
    const sh = a - 2 * c + e !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - e)) / (a - 2 * c + e))) : 0;
    return (60 * fps) / (best + sh);
  };
  const score = (c: number) => {
    const bt = trackBeats(env, fps, c);
    const ev = beatEvidence(env, bt, low, mid);
    let sc = Math.log(Math.max(1e-3, ev.align)) - 0.5 * (Math.log2(c / 120) / 0.6) ** 2 + 1.5 * ev.backbeat;
    const bass = ev.lowLevel > 1.5;
    // Half-beats as strong as beats → too slow, unless a clear backbeat proves this is the beat level.
    if (ev.backbeat < 0.4 && ev.offRatio > 0.85 && (!bass || ev.lowOff > 0.85) && c * 2 <= 230) sc -= 0.6;
    if (ev.alternation < 0.5 && (!bass || ev.lowAlt < 0.5) && ev.backbeat < 0.3) sc -= 0.6; // every other beat empty: too fast
    return { sc, ev };
  };
  const family = [1, 2, 0.5].map((r) => refine(bpm0 * r)).filter((b) => b >= 55 && b <= 230);
  const alts = [1.5, 2 / 3, 4 / 3, 0.75].map((r) => refine(bpm0 * r)).filter((b) => b >= 55 && b <= 230);
  let best: { bpm: number; sc: number; align: number } | null = null;
  for (const c of family) {
    const { sc, ev } = score(c);
    if (!best || sc > best.sc) best = { bpm: c, sc, align: ev.align };
  }
  // Non-octave relations must clearly beat the octave family (avoids spurious 3:2 picks).
  for (const c of alts) {
    const { sc, ev } = score(c);
    if (best && sc > best.sc + 0.25 && ev.align > best.align * 0.9) best = { bpm: c, sc, align: ev.align };
  }
  if (!best) return null;
  const peakness = tgMax > 0 ? Math.max(0, (tgMax - tgSum / Math.max(1, tgN)) / tgMax) : 0;
  return { bpm: best.bpm, confidence: Math.max(0, Math.min(1, 0.5 * peakness + 0.5 * Math.min(1, (best.align - 1) / 2))) };
}

/**
 * Local tempo per frame: the same estimator on 12 s windows (6 s hop), each
 * folded into the octave of the global tempo and median-smoothed. Null when
 * the tempo is steady (all windows within 4 %).
 */
function localTempoCurve(env: Float64Array, low: Float64Array, mid: Float64Array, fps: number, bpm: number): Float64Array | null {
  const frames = env.length;
  const win = Math.round(12 * fps);
  const hop = Math.round(6 * fps);
  if (frames < win + hop) return null;
  const centers: number[] = [];
  const local: number[] = [];
  for (let s = 0; s + win <= frames; s += hop) {
    const est = estimateTempo(env.subarray(s, s + win), low.subarray(s, s + win), mid.subarray(s, s + win), fps);
    let b = est?.bpm ?? bpm;
    while (b > bpm * 1.41) b /= 2;
    while (b < bpm / 1.41) b *= 2;
    // Metrical-relation jumps (3:2, 4:3) are almost always misdetections, and
    // changes beyond ±30 % are not followed.
    const r = b / bpm;
    if ([1.5, 2 / 3, 4 / 3, 0.75].some((q) => Math.abs(r / q - 1) < 0.03) || Math.abs(Math.log2(r)) > 0.38) b = bpm;
    centers.push(s + win / 2);
    local.push(b);
  }
  const sm = local.map((_, i) => [local[i - 1] ?? local[i]!, local[i]!, local[i + 1] ?? local[i]!].sort((a, b) => a - b)[1]!);
  if (sm.every((b) => Math.abs(b / bpm - 1) < 0.04)) return null;
  const curve = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let w = 0;
    while (w < centers.length - 1 && centers[w + 1]! < f) w++;
    const a = centers[w]!;
    const b = centers[Math.min(centers.length - 1, w + 1)]!;
    const x = b > a ? Math.max(0, Math.min(1, (f - a) / (b - a))) : 0;
    curve[f] = sm[w]! * (1 - x) + sm[Math.min(sm.length - 1, w + 1)]! * x;
  }
  return curve;
}

export async function analyzePcm(samples: Float32Array, sampleRate: number, opts: AnalyzeOptions = {}): Promise<RhythmAnalysis> {
  const sr = sampleRate;
  const fps = sr / HOP;
  const frameMs = 1000 / fps;
  const durationMs = (samples.length / sr) * 1000;
  // Centre-padded frames (librosa center=True): frame f is centred at f·HOP.
  const padded = new Float32Array(samples.length + N_FFT);
  padded.set(samples, N_FFT / 2);
  const frames = Math.max(1, Math.floor((padded.length - N_FFT) / HOP) + 1);
  const mel = melFilterbank(N_FFT, sr, N_MELS, 30, Math.min(sr / 2, 11025));
  const win = new Float64Array(N_FFT).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const power = new Float64Array(N_FFT / 2 + 1);
  const melPow: Float64Array[] = [];
  const yieldEvery = opts.yieldEvery ?? 300;
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < N_FFT; i++) {
      re[i] = (padded[off + i] ?? 0) * win[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= N_FFT / 2; k++) power[k] = re[k]! * re[k]! + im[k]! * im[k]!;
    const row = new Float64Array(N_MELS);
    for (let m = 0; m < N_MELS; m++) {
      const { start, weights } = mel[m]!;
      let s = 0;
      for (let k = 0; k < weights.length; k++) s += power[start + k]! * weights[k]!;
      row[m] = s;
    }
    melPow.push(row);
    if (yieldEvery && f % yieldEvery === yieldEvery - 1) {
      opts.onProgress?.(0.7 * (f / frames));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Harmonic/percussive separation and log-power spectra.
  const { harmonic, percussive } = hpss(melPow);
  opts.onProgress?.(0.8);
  const dbFull = powerToDb(melPow);
  const dbPerc = powerToDb(percussive);
  const dbHarm = powerToDb(harmonic);
  const lowEnd = mel.centers.findIndex((c) => c > 150);
  const midEnd = mel.centers.findIndex((c) => c > 2000);
  const fluxFull = superflux(dbFull);
  const fluxPerc = superflux(dbPerc);
  const fluxHarm = superflux(dbHarm);
  const bandFlux = [superflux(dbPerc, 1, 3, 0, lowEnd), superflux(dbPerc, 1, 3, lowEnd, midEnd), superflux(dbPerc, 1, 3, midEnd)];
  const env = normalize01(fluxFull.map((v, i) => 0.5 * v + 0.5 * fluxPerc[i]!));

  // Onsets (librosa.onset.onset_detect defaults).
  const fr = (s: number) => Math.max(1, Math.round(s * fps));
  const peaks = peakPick(env, fr(0.03), 1, fr(0.1), fr(0.1) + 1, 0.07, fr(0.03));
  const pct = (x: Float64Array, q: number) => [...x].sort((a, b) => a - b)[Math.floor(x.length * q)] || 1;
  const bandRef = bandFlux.map((b) => pct(b, 0.9));
  const harmEnergy = harmonic.map((row) => row.reduce((a, v) => a + v, 0));
  // Only clearly tonal events can sustain: dense repetitive percussion leaks into
  // the harmonic part, so require energy well above the song's typical level.
  const harmMedian = [...harmEnergy].sort((a, b) => a - b)[harmEnergy.length >> 1] ?? 0;
  const onsets: Onset[] = peaks.map((p) => {
    const a = env[p - 1] ?? env[p]!;
    const b = env[p]!;
    const c = env[p + 1] ?? env[p]!;
    const shift = a - 2 * b + c !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / (a - 2 * b + c))) : 0;
    const bands = bandFlux.map((bf, i) => bf[p]! / bandRef[i]!);
    const band = (["low", "mid", "high"] as const)[bands.indexOf(Math.max(...bands))]!;
    const perc = fluxPerc[p]! / (fluxPerc[p]! + fluxHarm[p]! + 1e-9);
    // Register: harmonic power centroid just after the attack.
    const h = harmonic[Math.min(frames - 1, p + 2)]!;
    let num = 0;
    let den = 0;
    for (let m = 0; m < N_MELS; m++) (num += m * h[m]!), (den += h[m]!);
    const pitch = den > 0 ? num / den / (N_MELS - 1) : 0.5;
    // Sustain: a NEW tonal event (harmonic energy jumps above what was sounding
    // just before) that then stays above half its peak. Steady leakage from
    // dense percussion has no jump, so drums do not produce sustains.
    const before = harmEnergy[Math.max(0, p - 3)]!;
    let peakE = 0;
    for (let q = p; q <= Math.min(frames - 1, p + 8); q++) peakE = Math.max(peakE, harmEnergy[q]!);
    let k = p + 1;
    while (k < frames && k - p < 4 * fps && harmEnergy[k]! >= 0.5 * peakE) k++;
    const tonal = peakE > 1.6 * before && peakE > 0.5 * harmMedian;
    return { t: (p + shift + LATENCY_FRAMES) * frameMs, strength: b, band, perc, pitch, sustain: tonal ? (k - p) * frameMs : 0 };
  });

  // Tempo: tempogram + prior, then metrical-level selection (see estimateTempo),
  // then a local tempo curve so the beat tracker can follow tempo changes.
  const lowNorm = normalize01(bandFlux[0]!);
  const highNorm = normalize01(bandFlux[2]!);
  const midNorm = normalize01(bandFlux[1]!).map((v, i) => Math.max(0, v - 0.6 * highNorm[i]!));
  const global = estimateTempo(env, lowNorm, midNorm, fps);
  let bpm: number | null = null;
  let bpmConfidence = 0;
  let beatFrames: number[] = [];
  if (global && frames > fps * 4) {
    const curve = localTempoCurve(env, lowNorm, midNorm, fps, global.bpm);
    beatFrames = trackBeats(env, fps, global.bpm, 100, curve ?? undefined);
    if (beatFrames.length >= 4) {
      const ivals = beatFrames.slice(1).map((b, i) => b - beatFrames[i]!).sort((a, b) => a - b);
      bpm = Math.round(((60 * fps) / ivals[ivals.length >> 1]!) * 10) / 10;
      bpmConfidence = global.confidence;
    }
  }
  const beats = beatFrames.map((f) => (f + LATENCY_FRAMES) * frameMs);

  // Bars: choose the 4-beat phase with the strongest low/percussive accents.
  const lowEnv = lowNorm;
  let downbeats: number[] | undefined;
  if (beatFrames.length >= 8) {
    let bestPhase = 0;
    let bestVal = -Infinity;
    for (let p = 0; p < 4; p++) {
      let s = 0;
      let c = 0;
      for (let i = p; i < beatFrames.length; i += 4) (s += lowEnv[beatFrames[i]!]! + 0.5 * env[beatFrames[i]!]!), c++;
      if (c && s / c > bestVal) (bestVal = s / c), (bestPhase = p);
    }
    downbeats = [];
    for (let i = bestPhase; i < beatFrames.length; i += 4) downbeats.push(i);
  }

  // Per-beat subdivision: straight vs triplet by quantisation error, smoothed.
  let triplet: boolean[] | undefined;
  if (beats.length >= 4) {
    const votes = beats.map((b, i) => {
      const len = (beats[i + 1] ?? b + (b - (beats[i - 1] ?? b - 500))) - b;
      const inside = onsets.filter((o) => o.t > b + len * 0.12 && o.t < b + len * 0.88).map((o) => (o.t - b) / len);
      if (!inside.length) return 0;
      const e4 = inside.reduce((a, x) => a + Math.min(...[0.25, 0.5, 0.75].map((q) => Math.abs(x - q))), 0);
      const e3 = inside.reduce((a, x) => a + Math.min(...[1 / 3, 2 / 3].map((q) => Math.abs(x - q))), 0);
      return e3 < e4 * 0.6 ? 1 : -1;
    });
    triplet = votes.map((_, i) => {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += votes[i + k] ?? 0;
      return s > 0;
    });
  }

  // Energy (dB, smoothed ~0.5 s, normalised to the 5th–95th percentile).
  const loud = melPow.map((row) => 10 * Math.log10(Math.max(1e-10, row.reduce((a, v) => a + v, 0))));
  const smooth = movingAverage(loud, Math.max(1, Math.round(0.25 * fps)));
  const sortedL = [...smooth].sort((a, b) => a - b);
  const p5 = sortedL[Math.floor(sortedL.length * 0.05)] ?? 0;
  const p95 = sortedL[Math.floor(sortedL.length * 0.95)] ?? 1;
  const step = Math.max(1, Math.round(50 / frameMs));
  const values: number[] = [];
  for (let f = 0; f < frames; f += step) values.push(Math.max(0, Math.min(1, (smooth[f]! - p5) / (p95 - p5 || 1))));
  const energy = { hopMs: step * frameMs, values };

  const segments = beats.length >= 16 ? segmentByNovelty(beats, durationMs, dbFull, onsets, energy, frameMs, downbeats) : undefined;
  opts.onProgress?.(1);
  return {
    durationMs,
    bpm,
    bpmConfidence,
    beats,
    ...(downbeats ? { downbeats } : {}),
    ...(triplet ? { triplet } : {}),
    onsets,
    energy,
    ...(segments ? { segments } : {}),
    method: "mel-superflux+hpss+dp-beats v2 (local file)",
  };
}

/** Phrase boundaries from a checkerboard novelty curve over beat-synchronous features (Foote 2000). */
function segmentByNovelty(beats: number[], durationMs: number, db: Float64Array[], onsets: Onset[], energy: RhythmAnalysis["energy"], frameMs: number, downbeats?: number[]): Segment[] {
  const B = beats.length;
  const groups = 8;
  const per = Math.floor(N_MELS / groups);
  const feats: number[][] = [];
  for (let i = 0; i < B; i++) {
    const f0 = Math.floor(beats[i]! / frameMs);
    const f1 = Math.max(f0 + 1, Math.floor((beats[i + 1] ?? beats[i]! + 500) / frameMs));
    const v = new Array(groups + 2).fill(0);
    let n = 0;
    for (let f = f0; f < f1 && f < db.length; f++, n++) for (let g = 0; g < groups; g++) for (let m = g * per; m < (g + 1) * per; m++) v[g] += db[f]![m]!;
    for (let g = 0; g < groups; g++) v[g] /= Math.max(1, n * per);
    const inBeat = onsets.filter((o) => o.t >= beats[i]! && o.t < (beats[i + 1] ?? Infinity));
    v[groups] = inBeat.length * 3;
    v[groups + 1] = inBeat.reduce((a, o) => a + (o.perc ?? 0.5), 0);
    feats.push(v);
  }
  // z-normalise each dimension, then cosine similarity.
  const D = feats[0]!.length;
  for (let d = 0; d < D; d++) {
    const m = feats.reduce((a, v) => a + v[d]!, 0) / B;
    const s = Math.sqrt(feats.reduce((a, v) => a + (v[d]! - m) ** 2, 0) / B) || 1;
    for (const v of feats) v[d] = (v[d]! - m) / s;
  }
  const norm = feats.map((v) => Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1);
  const sim = (i: number, j: number) => feats[i]!.reduce((a, x, d) => a + x * feats[j]![d]!, 0) / (norm[i]! * norm[j]!);
  const L = 8;
  const nov = new Float64Array(B);
  for (let i = L; i < B - L; i++) {
    let s = 0;
    for (let a = -L; a < L; a++) for (let b = -L; b < L; b++) s += (a < 0 === b < 0 ? 1 : -1) * Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * (L / 2) ** 2)) * sim(i + a, i + b);
    nov[i] = s;
  }
  const mean = nov.reduce((a, v) => a + v, 0) / B;
  const sd = Math.sqrt(nov.reduce((a, v) => a + (v - mean) ** 2, 0) / B);
  const bars = new Set(downbeats ?? []);
  const bounds: number[] = [0];
  for (let i = L; i < B - L; i++) {
    let isMax = nov[i]! > mean + 0.5 * sd;
    for (let k = -L; k <= L && isMax; k++) if (nov[i + k]! > nov[i]!) isMax = false;
    if (!isMax) continue;
    let snap = i;
    if (bars.size) for (let d = 0; d <= 2; d++) if (bars.has(i - d)) ((snap = i - d), (d = 9)); else if (bars.has(i + d)) ((snap = i + d), (d = 9));
    if (snap - bounds[bounds.length - 1]! >= 8) bounds.push(snap);
  }
  // Split very long spans every 16 beats so density can follow the music.
  const all: number[] = [];
  for (let k = 0; k < bounds.length; k++) {
    const a = bounds[k]!;
    const b = bounds[k + 1] ?? B;
    for (let x = a; x < b; x += b - a > 32 ? 16 : b - a) all.push(x);
  }
  const energyAtT = (t: number) => energy.values[Math.min(energy.values.length - 1, Math.max(0, Math.floor(t / energy.hopMs)))] ?? 0;
  const segs = all.map((a, k) => {
    const start = k === 0 ? 0 : beats[a]!;
    const end = all[k + 1] !== undefined ? beats[all[k + 1]!]! : durationMs;
    let s = 0;
    let c = 0;
    for (let t = start; t < end; t += 100) (s += energyAtT(t)), c++;
    return { start, end, intensity: c ? s / c : 0 };
  });
  const lo = Math.min(...segs.map((s) => s.intensity));
  const hi = Math.max(...segs.map((s) => s.intensity));
  return segs.map((s) => ({ ...s, intensity: hi > lo ? 0.15 + (0.85 * (s.intensity - lo)) / (hi - lo) : 0.7 }));
}

/** Energy (0–1) at time t. */
export function energyAt(a: RhythmAnalysis, t: number): number {
  const i = Math.floor(t / a.energy.hopMs);
  return a.energy.values[Math.max(0, Math.min(a.energy.values.length - 1, i))] ?? 0;
}
