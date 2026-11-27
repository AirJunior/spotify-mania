// Colour helpers for the look system: parsing (HEX / RGB / HSL), conversion,
// lightness/alpha adjustment, mixing and WCAG contrast.

export type Rgba = [number, number, number, number]; // 0-255 ×3, alpha 0-1

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const h2 = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");

/** "#rrggbb" or "#rrggbbaa" (alpha written only when < 1). */
export function toHex([r, g, b, a]: Rgba): string {
  return `#${h2(r)}${h2(g)}${h2(b)}${a < 0.999 ? h2(a * 255) : ""}`;
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/** Parses #rgb, #rrggbb, #rrggbbaa, rgb()/rgba() and hsl()/hsla(). Null when invalid. */
export function parseColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let hex = m[1]!;
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), hex.length === 8 ? n(6) / 255 : 1];
  }
  // rgb()/rgba()/hsl()/hsla(): commas, spaces or "/" between values; % allowed.
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(s);
  if (!fn) return null;
  const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const val = (p: string, scale: number) => {
    const m2 = /^(-?\d*\.?\d+)(%|deg)?$/.exec(p);
    if (!m2) return NaN;
    return m2[2] === "%" ? (Number(m2[1]) / 100) * scale : Number(m2[1]);
  };
  const alpha = parts[3] === undefined ? 1 : val(parts[3], 1);
  let rgb: [number, number, number];
  if (fn[1]!.startsWith("rgb")) rgb = [val(parts[0]!, 255), val(parts[1]!, 255), val(parts[2]!, 255)];
  else {
    const pc = (p: string) => (p.endsWith("%") ? val(p, 1) : NaN);
    rgb = hslToRgb(val(parts[0]!, 360), clamp(pc(parts[1]!), 0, 1), clamp(pc(parts[2]!), 0, 1));
  }
  if (![...rgb, alpha].every(Number.isFinite)) return null;
  return [clamp(rgb[0], 0, 255), clamp(rgb[1], 0, 255), clamp(rgb[2], 0, 255), clamp(alpha, 0, 1)];
}

/** Shifts lightness by `dl` (-1..1) and multiplies alpha by `a`. */
export function adjust(c: Rgba, dl = 0, a = 1): Rgba {
  if (!dl && a === 1) return c;
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  const [r, g, b] = hslToRgb(h, s, clamp(l + dl, 0, 1));
  return [r, g, b, clamp(c[3] * a, 0, 1)];
}

export function rotateHue(c: Rgba, deg: number): Rgba {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  const [r, g, b] = hslToRgb(h + deg, s, l);
  return [r, g, b, c[3]];
}

/** Composites a (possibly translucent) colour over an opaque background. */
export function over(c: Rgba, bg: Rgba): Rgba {
  const a = c[3];
  return [c[0] * a + bg[0] * (1 - a), c[1] * a + bg[1] * (1 - a), c[2] * a + bg[2] * (1 - a), 1];
}

function luminance([r, g, b]: Rgba): number {
  const f = (v: number) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio (1–21) of a foreground over an opaque background. */
export function contrast(fg: Rgba, bg: Rgba): number {
  const a = luminance(over(fg, bg));
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export const rgbString = (c: Rgba) => `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}${c[3] < 1 ? ` / ${Math.round(c[3] * 100)}%` : ""})`;
export const hslString = (c: Rgba) => {
  const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%${c[3] < 1 ? ` / ${Math.round(c[3] * 100)}%` : ""})`;
};
