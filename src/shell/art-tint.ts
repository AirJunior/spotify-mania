// Album-colour glow: a colour from the playing song's cover, used only in the
// shell's faint background glows (never buttons, text or accents), so the
// purple / pink / orange identity stays.
//
// Source: Spicetify.colorExtractor (Spotify's own extractor), else our own
// cover sampling (colour buckets weighted by saturation; the approach follows
// Osutify's colorExtract, MIT). The result is normalised into a glow-friendly
// range so dark or washed-out covers still read well.

import type { PlaybackSource } from "../platform/playback.ts";
import { loadSettings } from "../settings/settings.ts";

type Rgb = [number, number, number];

const hex = (c: Rgb) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
const parseHex = (h: string): Rgb | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Clamps saturation and lightness so the colour works as a soft glow on the dark ground. */
export function glowColor(c: Rgb): string {
  const [r, g, b] = c.map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  const d = max - min;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const l0 = (max + min) / 2;
  const s0 = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0;
  const s = Math.min(0.85, Math.max(0.45, s0));
  const l = Math.min(0.68, Math.max(0.55, l0));
  const C = (1 - Math.abs(2 * l - 1)) * s;
  const X = C * (1 - Math.abs((h % 2) - 1));
  const m = l - C / 2;
  const [r1, g1, b1] = h < 1 ? [C, X, 0] : h < 2 ? [X, C, 0] : h < 3 ? [0, C, X] : h < 4 ? [0, X, C] : h < 5 ? [X, 0, C] : [C, 0, X];
  return hex([(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255]);
}

/** Dominant vivid colour of RGBA pixel data (4-bit buckets, weighted by saturation). */
export function dominantColor(data: Uint8ClampedArray): Rgb | null {
  const buckets = new Map<number, { r: number; g: number; b: number; w: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (data[i + 3]! < 128) continue;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 25 || min > 235) continue; // near-black / near-white
    const w = 0.25 + (max ? (max - min) / max : 0);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key) ?? { r: 0, g: 0, b: 0, w: 0 };
    k.r += r * w;
    k.g += g * w;
    k.b += b * w;
    k.w += w;
    buckets.set(key, k);
  }
  let best: { r: number; g: number; b: number; w: number } | null = null;
  for (const k of buckets.values()) if (!best || k.w > best.w) best = k;
  return best ? [best.r / best.w, best.g / best.w, best.b / best.w] : null;
}

async function fromSpotify(uri: string): Promise<Rgb | null> {
  const ex = (globalThis as { Spicetify?: { colorExtractor?: (u: string) => Promise<Record<string, string>> } }).Spicetify?.colorExtractor;
  if (typeof ex !== "function") return null;
  const c = await ex(uri);
  for (const k of ["VIBRANT", "VIBRANT_NON_ALARMING", "PROMINENT", "LIGHT_VIBRANT"]) {
    const v = c?.[k] ? parseHex(c[k]!) : null;
    if (v) return v;
  }
  return null;
}

function fromImage(url: string): Promise<Rgb | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const cv = document.createElement("canvas");
        cv.width = cv.height = 32;
        const g = cv.getContext("2d", { willReadFrequently: true });
        if (!g) return resolve(null);
        g.drawImage(img, 0, 0, 32, 32);
        resolve(dominantColor(g.getImageData(0, 0, 32, 32).data));
      } catch {
        resolve(null); // tainted canvas (no CORS) or similar
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function mountArtTint(shell: HTMLElement, source: PlaybackSource): () => void {
  const cache = new Map<string, string | null>();
  const remember = (k: string, v: string | null) => {
    cache.set(k, v);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  };
  let uri: string | null = null;
  let enabled = true;

  const apply = (color: string | null) => {
    // The colour is always available (e.g. as a lyrics highlight); the glow uses it only when enabled.
    if (color) shell.style.setProperty("--sm-art-tint", color);
    shell.classList.toggle("has-tint", !!color && enabled);
  };

  const update = () => {
    const t = source.snapshot().track;
    const next = t?.uri ?? null;
    if (next === uri) return;
    // Now-playing cover for album-art backgrounds (customize/backgrounds.ts).
    if (t?.artUrl) shell.style.setProperty("--sm-np-art", `url("${t.artUrl.replace(/"/g, "%22")}")`);
    else shell.style.removeProperty("--sm-np-art");
    uri = next;
    if (!t || !next) return apply(null);
    if (cache.has(next)) return apply(cache.get(next) ?? null);
    void (async () => {
      let rgb: Rgb | null = null;
      try {
        rgb = next.startsWith("spotify:track:") ? await fromSpotify(next) : null;
      } catch {
        rgb = null;
      }
      if (!rgb && t.artUrl) rgb = await fromImage(t.artUrl);
      const color = rgb ? glowColor(rgb) : null;
      remember(next, color);
      if (cache.size > 30) cache.delete(cache.keys().next().value!);
      if (uri === next) apply(color);
    })();
  };

  const readSetting = () => {
    let on = true;
    try {
      on = loadSettings().albumTint;
    } catch {
      /* keep default */
    }
    if (on !== enabled) {
      enabled = on;
      apply(uri ? (cache.get(uri) ?? null) : null);
    }
  };

  readSetting();
  const unsub = source.subscribe((e) => e.type === "track" && update());
  const timer = setInterval(readSetting, 2000);
  update();
  return () => {
    unsub();
    clearInterval(timer);
    shell.classList.remove("has-tint");
  };
}
