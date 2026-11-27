// Band-limited resampling (windowed sinc, Blackman window). Both models expect
// 22 050 Hz mono, as produced by soxr / librosa in their reference code; this is
// a close, dependency-free equivalent (not bit-identical to soxr).
// Common rate pairs (44.1/48/32 kHz → 22.05 kHz) use a precomputed polyphase
// table; unusual ones fall back to computing the kernel per sample.

const HALF_TAPS = 24; // zero crossings each side

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x.slice();
  const ratio = to / from;
  const outLen = Math.floor(x.length * ratio);
  const out = new Float32Array(outLen);
  // Low-pass at the lower Nyquist (slightly below, to keep aliasing out).
  const cutoff = Math.min(1, ratio) * 0.97;
  const width = HALF_TAPS / cutoff; // half-width in input samples
  const kernel = (d: number) => {
    if (Math.abs(d) >= width) return 0;
    const arg = Math.PI * d * cutoff;
    const sinc = arg === 0 ? 1 : Math.sin(arg) / arg;
    return sinc * (0.42 + 0.5 * Math.cos((Math.PI * d) / width) + 0.08 * Math.cos((2 * Math.PI * d) / width)) * cutoff;
  };
  const g = Number.isInteger(from) && Number.isInteger(to) ? gcd(from, to) : 0;
  const phases = g ? to / g : Infinity;
  const step = g ? from / g : 0;
  if (phases <= 4096) {
    // Output i sits at input position (i·step)/phases = base + phase/phases.
    const W = Math.ceil(width) + 1;
    const taps = 2 * W + 1;
    const table = new Float32Array(phases * taps);
    for (let p = 0; p < phases; p++) for (let j = -W; j <= W; j++) table[p * taps + j + W] = kernel(j - p / phases);
    for (let i = 0; i < outLen; i++) {
      const pos = i * step;
      const base = Math.floor(pos / phases);
      const p = pos - base * phases;
      const row = p * taps;
      const lo = Math.max(-W, -base);
      const hi = Math.min(W, x.length - 1 - base);
      let acc = 0;
      for (let j = lo; j <= hi; j++) acc += x[base + j]! * table[row + j + W]!;
      out[i] = acc;
    }
    return out;
  }
  for (let i = 0; i < outLen; i++) {
    const c = i / ratio;
    const lo = Math.max(0, Math.ceil(c - width));
    const hi = Math.min(x.length - 1, Math.floor(c + width));
    let acc = 0;
    for (let k = lo; k <= hi; k++) acc += x[k]! * kernel(k - c);
    out[i] = acc;
  }
  return out;
}
