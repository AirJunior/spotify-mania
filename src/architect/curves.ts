// Target curves for the Playlist Architect: a value 0–1 over the playlist's
// running time. A curve is a list of control points (x, y in 0–1) joined by a
// smooth monotone cubic; `smoothness` blends it toward a moving average.
// The optimiser reads exactly this function, so editing the curve changes the result.

export interface CurvePoint {
  x: number;
  y: number;
}

export type CurvePreset = "build" | "wave" | "high" | "relaxed" | "cooldown" | "custom";
export const CURVE_PRESETS: Record<Exclude<CurvePreset, "custom">, { label: string; points: CurvePoint[] }> = {
  build: { label: "Gradual build", points: [{ x: 0, y: 0.25 }, { x: 0.5, y: 0.55 }, { x: 0.85, y: 0.9 }, { x: 1, y: 0.95 }] },
  wave: { label: "Waves", points: [{ x: 0, y: 0.35 }, { x: 0.2, y: 0.75 }, { x: 0.4, y: 0.4 }, { x: 0.6, y: 0.85 }, { x: 0.8, y: 0.45 }, { x: 1, y: 0.8 }] },
  high: { label: "Constant high", points: [{ x: 0, y: 0.8 }, { x: 0.5, y: 0.88 }, { x: 1, y: 0.85 }] },
  relaxed: { label: "Relaxed", points: [{ x: 0, y: 0.3 }, { x: 0.5, y: 0.4 }, { x: 1, y: 0.3 }] },
  cooldown: { label: "Gradual cooldown", points: [{ x: 0, y: 0.9 }, { x: 0.4, y: 0.7 }, { x: 1, y: 0.15 }] },
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Valid, sorted control points with both ends present. */
export function cleanPoints(points: readonly CurvePoint[]): CurvePoint[] {
  const p = points.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).map((q) => ({ x: clamp01(q.x), y: clamp01(q.y) })).sort((a, b) => a.x - b.x);
  if (!p.length) return [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }];
  if (p[0]!.x > 0) p.unshift({ x: 0, y: p[0]!.y });
  if (p[p.length - 1]!.x < 1) p.push({ x: 1, y: p[p.length - 1]!.y });
  return p;
}

/** Monotone cubic (Fritsch–Carlson) through the points, sampled as a function of x. */
export function curveFn(points: readonly CurvePoint[], smoothness = 0): (x: number) => number {
  const p = cleanPoints(points);
  const n = p.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1]!.y - p[i]!.y) / Math.max(1e-6, p[i + 1]!.x - p[i]!.x));
  const m: number[] = [d[0] ?? 0];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2);
  m.push(d[n - 2] ?? 0);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) (m[i] = 0), (m[i + 1] = 0);
    else {
      const a = m[i]! / d[i]!;
      const b = m[i + 1]! / d[i]!;
      const s = a * a + b * b;
      if (s > 9) (m[i] = (3 * a * d[i]!) / Math.sqrt(s)), (m[i + 1] = (3 * b * d[i]!) / Math.sqrt(s));
    }
  }
  const raw = (x: number) => {
    const xx = clamp01(x);
    let i = 0;
    while (i < n - 2 && xx > p[i + 1]!.x) i++;
    const h = Math.max(1e-6, p[i + 1]!.x - p[i]!.x);
    const t = (xx - p[i]!.x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return clamp01((2 * t3 - 3 * t2 + 1) * p[i]!.y + (t3 - 2 * t2 + t) * h * m[i]! + (-2 * t3 + 3 * t2) * p[i + 1]!.y + (t3 - t2) * h * m[i + 1]!);
  };
  const s = clamp01(smoothness);
  if (!s) return raw;
  // Smoothness: average over a window up to ±25 % of the playlist.
  const w = 0.25 * s;
  return (x: number) => {
    let sum = 0;
    for (let k = -4; k <= 4; k++) sum += raw(x + (k / 4) * w);
    return clamp01(sum / 9);
  };
}
