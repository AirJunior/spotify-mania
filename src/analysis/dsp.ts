// Signal-processing helpers for rhythm analysis (pure TypeScript).
// Algorithms follow librosa (ISC licence): mel spectrogram, superflux onset
// strength, median-filter HPSS, peak picking.

/** In-place iterative radix-2 FFT (length must be a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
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
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const hzToMel = (f: number) => 2595 * Math.log10(1 + f / 700);
const melToHz = (m: number) => 700 * (10 ** (m / 2595) - 1);

/** Triangular mel filterbank: filters[m] = { start bin, weights }. Also returns centre frequencies. */
export function melFilterbank(nFft: number, sr: number, nMels: number, fmin: number, fmax: number): { start: number; weights: Float64Array }[] & { centers: number[] } {
  const bins = nFft / 2 + 1;
  const mMin = hzToMel(fmin);
  const mMax = hzToMel(fmax);
  const pts = Array.from({ length: nMels + 2 }, (_, i) => melToHz(mMin + ((mMax - mMin) * i) / (nMels + 1)));
  const binHz = sr / nFft;
  const filters = [] as unknown as { start: number; weights: Float64Array }[] & { centers: number[] };
  filters.centers = [];
  for (let m = 0; m < nMels; m++) {
    const [lo, c, hi] = [pts[m]!, pts[m + 1]!, pts[m + 2]!];
    const start = Math.max(0, Math.floor(lo / binHz));
    const end = Math.min(bins - 1, Math.ceil(hi / binHz));
    const w = new Float64Array(end - start + 1);
    for (let k = start; k <= end; k++) {
      const f = k * binHz;
      w[k - start] = f < c ? (f - lo) / (c - lo || 1) : (hi - f) / (hi - c || 1);
      if (w[k - start]! < 0) w[k - start] = 0;
    }
    filters.push({ start, weights: w });
    filters.centers.push(c);
  }
  return filters;
}

/** Median of a small window (copy + sort; windows here are ≤ 31 values). */
function median(buf: Float64Array, n: number): number {
  const a = buf.subarray(0, n).slice().sort();
  return n % 2 ? a[n >> 1]! : 0.5 * (a[(n >> 1) - 1]! + a[n >> 1]!);
}

/**
 * Harmonic/percussive separation on a (frames × bands) power spectrogram:
 * harmonic = median along time, percussive = median along frequency,
 * soft masks with power 2 (Fitzgerald 2010; librosa.decompose.hpss).
 */
export function hpss(spec: Float64Array[], timeKernel = 17, freqKernel = 9): { harmonic: Float64Array[]; percussive: Float64Array[] } {
  const frames = spec.length;
  const bands = spec[0]?.length ?? 0;
  const H: Float64Array[] = Array.from({ length: frames }, () => new Float64Array(bands));
  const P: Float64Array[] = Array.from({ length: frames }, () => new Float64Array(bands));
  const tw = timeKernel >> 1;
  const fw = freqKernel >> 1;
  const buf = new Float64Array(Math.max(timeKernel, freqKernel));
  for (let b = 0; b < bands; b++) {
    for (let t = 0; t < frames; t++) {
      let n = 0;
      for (let k = Math.max(0, t - tw); k <= Math.min(frames - 1, t + tw); k++) buf[n++] = spec[k]![b]!;
      H[t]![b] = median(buf, n);
    }
  }
  for (let t = 0; t < frames; t++) {
    const row = spec[t]!;
    for (let b = 0; b < bands; b++) {
      let n = 0;
      for (let k = Math.max(0, b - fw); k <= Math.min(bands - 1, b + fw); k++) buf[n++] = row[k]!;
      P[t]![b] = median(buf, n);
    }
  }
  for (let t = 0; t < frames; t++) {
    for (let b = 0; b < bands; b++) {
      const h2 = H[t]![b]! ** 2;
      const p2 = P[t]![b]! ** 2;
      const tot = h2 + p2 || 1e-20;
      const s = spec[t]![b]!;
      H[t]![b] = (s * h2) / tot;
      P[t]![b] = (s * p2) / tot;
    }
  }
  return { harmonic: H, percussive: P };
}

/** Power → dB, clipped to `topDb` below the global maximum (librosa.power_to_db). */
export function powerToDb(spec: Float64Array[], topDb = 80): Float64Array[] {
  let max = 1e-10;
  for (const row of spec) for (const v of row) if (v > max) max = v;
  const floor = 10 * Math.log10(max) - topDb;
  return spec.map((row) => row.map((v) => Math.max(floor, 10 * Math.log10(Math.max(1e-10, v)))));
}

/**
 * Superflux onset strength (Böck & Widmer 2013, as in librosa.onset.onset_strength
 * with max_size): mean over bands of max(0, S[t] − maxfilter_f(S[t − lag])).
 * Optionally restricted to a band range.
 */
export function superflux(db: Float64Array[], lag = 1, maxSize = 3, from = 0, to = Infinity): Float64Array {
  const frames = db.length;
  const out = new Float64Array(frames);
  const half = maxSize >> 1;
  for (let t = lag; t < frames; t++) {
    const cur = db[t]!;
    const ref = db[t - lag]!;
    const hi = Math.min(cur.length, to);
    let sum = 0;
    for (let b = from; b < hi; b++) {
      let m = -Infinity;
      for (let k = Math.max(0, b - half); k <= Math.min(cur.length - 1, b + half); k++) if (ref[k]! > m) m = ref[k]!;
      const d = cur[b]! - m;
      if (d > 0) sum += d;
    }
    out[t] = sum / Math.max(1, hi - from);
  }
  return out;
}

export function normalize01(x: Float64Array): Float64Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of x) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const r = hi - lo || 1;
  return x.map((v) => (v - lo) / r);
}

export function movingAverage(x: ArrayLike<number>, radius: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < Math.min(radius, n); i++) (sum += x[i]!), count++;
  for (let i = 0; i < n; i++) {
    if (i + radius < n) (sum += x[i + radius]!), count++;
    if (i - radius - 1 >= 0) (sum -= x[i - radius - 1]!), count--;
    out[i] = sum / count;
  }
  return out;
}

/**
 * librosa.util.peak_pick: x[n] is the max of x[n−preMax … n+postMax], at
 * least mean(x[n−preAvg … n+postAvg]) + delta, and `wait` frames after the
 * previous peak.
 */
export function peakPick(x: Float64Array, preMax: number, postMax: number, preAvg: number, postAvg: number, delta: number, wait: number): number[] {
  const peaks: number[] = [];
  let last = -Infinity;
  for (let n = 0; n < x.length; n++) {
    const v = x[n]!;
    let isMax = true;
    for (let k = Math.max(0, n - preMax); k <= Math.min(x.length - 1, n + postMax); k++) if (x[k]! > v) isMax = false;
    if (!isMax) continue;
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, n - preAvg); k <= Math.min(x.length - 1, n + postAvg); k++) (s += x[k]!), c++;
    if (v < s / c + delta) continue;
    if (n - last <= wait) continue;
    peaks.push(n);
    last = n;
  }
  return peaks;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
