// The lyrics backdrop: the album artwork, blurred, crossfading between songs;
// three slow lights in colours taken from the artwork; film grain; and an
// optional canvas with particles or the visualiser.
//
// Music reaction uses what Spotify Mania really has: beat times and a
// loudness envelope from Spotify's audio-analysis metadata (music-pulse.ts
// writes --sm-beat / --sm-energy on this element while music plays). No audio
// is read, so the visualiser shows beats and loudness, not a spectrum.

import type { PlaybackSource } from "../platform/playback.ts";
import { el } from "../ui/dom.ts";

export interface Palette {
  base: string;
  c1: string;
  c2: string;
  c3: string;
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/** Three distinct, lively colours and a dark base from RGBA pixels. Pure. */
export function paletteFrom(data: Uint8ClampedArray): Palette | null {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let tr = 0, tg = 0, tb = 0, n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!, a = data[i + 3]!;
    if (a < 128) continue;
    tr += r; tg += g; tb += b; n++;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const v = max / 255;
    const s = max ? (max - min) / max : 0;
    if (s < 0.18 || v < 0.15) continue;
    let h = 0;
    const d = max - min;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    const bin = bins[Math.floor((((h * 60) + 360) % 360) / 30)]!;
    const w = s * s * v;
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  if (!n) return null;
  const base = hex((tr / n) * 0.22, (tg / n) * 0.22, (tb / n) * 0.22);
  const ranked = bins.map((b, i) => ({ ...b, i })).filter((b) => b.w > 0).sort((a, b) => b.w - a.w);
  const picks: typeof ranked = [];
  for (const b of ranked) if (picks.every((p) => Math.min(Math.abs(p.i - b.i), 12 - Math.abs(p.i - b.i)) >= 2)) picks.push(b);
  for (const b of ranked) if (picks.length < 3 && !picks.includes(b)) picks.push(b);
  const col = (b: (typeof ranked)[number] | undefined, fallback: string) => (b ? hex(b.r / b.w, b.g / b.w, b.b / b.w) : fallback);
  // Greyscale artwork: soft tones of its own average instead of invented colours.
  const avg = hex((tr / n) * 0.9, (tg / n) * 0.9, (tb / n) * 0.9);
  return { base, c1: col(picks[0], avg), c2: col(picks[1], col(picks[0], avg)), c3: col(picks[2], col(picks[0], avg)) };
}

async function paletteOf(url: string): Promise<Palette | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 32;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return resolve(null);
        g.drawImage(img, 0, 0, 32, 32);
        resolve(paletteFrom(g.getImageData(0, 0, 32, 32).data));
      } catch {
        resolve(null); // the image host didn't allow reading pixels
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export interface BackdropOptions {
  effects(): "full" | "reduced" | "off";
  visualiser(): boolean;
}

export function mountBackdrop(host: HTMLElement, source: PlaybackSource, opts: BackdropOptions): { el: HTMLElement; refresh(): void; dispose(): void } {
  const artA = el("div", { className: "lxb-art" });
  const artB = el("div", { className: "lxb-art" });
  const blobs = [0, 1, 2].map((i) => el("div", { className: `lxb-blob is-${i + 1}` }));
  const fx = el("canvas", { className: "lxb-fx", "aria-hidden": "true" });
  const root = el("div", { className: "lxb", "aria-hidden": "true" }, artA, artB, ...blobs, el("div", { className: "lxb-grain" }), el("div", { className: "lxb-vignette" }), fx);
  host.prepend(root);
  let front = artA;
  let uri: string | null = null;
  let disposed = false;

  const setTrack = () => {
    const t = source.snapshot().track;
    if ((t?.uri ?? null) === uri) return;
    uri = t?.uri ?? null;
    const url = t?.artUrl ?? "";
    const back = front === artA ? artB : artA;
    back.style.backgroundImage = url ? `url("${url.replace(/"/g, "%22")}")` : "";
    back.classList.add("is-on");
    front.classList.remove("is-on");
    front = back;
    if (!url) return;
    const want = uri;
    void paletteOf(url).then((p) => {
      if (disposed || uri !== want || !p) return;
      root.style.setProperty("--lxb-base", p.base);
      blobs[0]!.style.color = p.c1;
      blobs[1]!.style.color = p.c2;
      blobs[2]!.style.color = p.c3;
      root.dataset["palette"] = [p.c1, p.c2, p.c3].join(" ");
    });
  };

  // ---------- Particles / visualiser (canvas) ----------
  let raf = 0;
  let last = 0;
  const P = Array.from({ length: 34 }, (_, i) => ({ x: ((i * 7919) % 997) / 997, y: ((i * 104729) % 991) / 991, r: 0.6 + ((i * 31) % 7) / 4, s: 0.3 + ((i * 17) % 11) / 11 }));
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now - last < 33 || document.hidden) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    const w = root.clientWidth, h = root.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (fx.width !== Math.round(w * dpr) || fx.height !== Math.round(h * dpr)) {
      fx.width = Math.round(w * dpr);
      fx.height = Math.round(h * dpr);
    }
    const g = fx.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const beat = parseFloat(root.style.getPropertyValue("--sm-beat")) || 0;
    const energy = parseFloat(root.style.getPropertyValue("--sm-energy")) || 0;
    const c1 = blobs[0]!.style.color || "#ffb43d";
    const c2 = blobs[1]!.style.color || "#ff4fa3";
    if (opts.visualiser()) {
      // Radial bars: height from loudness, kick from beats, a slow travelling shape for variety.
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.36, N = 72;
      g.lineCap = "round";
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 - Math.PI / 2;
        const shape = 0.5 + 0.5 * Math.sin(i * 0.9 + now / 900) * Math.sin(i * 0.37 - now / 1700);
        const len = R * (0.06 + energy * 0.32 * (0.4 + shape) + beat * 0.12);
        g.strokeStyle = i % 2 ? c1 : c2;
        g.globalAlpha = 0.08 + energy * 0.16; // behind the words: present, never louder than them
        g.lineWidth = Math.max(2, (R * 2 * Math.PI) / N * 0.3);
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        g.lineTo(cx + Math.cos(a) * (R + len), cy + Math.sin(a) * (R + len));
        g.stroke();
      }
      g.globalAlpha = 0.03 + beat * 0.05;
      g.fillStyle = c1;
      g.beginPath();
      g.arc(cx, cy, R * (0.96 + beat * 0.04), 0, Math.PI * 2);
      g.fill();
    }
    if (opts.effects() === "full") {
      for (const p of P) {
        p.y -= dt * (0.012 + p.s * 0.02) * (1 + energy * 2.5);
        if (p.y < -0.05) p.y = 1.05;
        g.globalAlpha = 0.12 + p.s * 0.18 + beat * 0.15;
        g.fillStyle = p.s > 0.6 ? c1 : "#ffffff";
        g.beginPath();
        g.arc(p.x * w + Math.sin(now / 3000 + p.x * 9) * 12, p.y * h, p.r * (1 + beat * 0.6), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
  };

  const refresh = () => {
    const eff = opts.effects();
    root.dataset["effects"] = eff;
    const run = !disposed && (eff === "full" || opts.visualiser()) && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    fx.hidden = !run;
    if (run && !raf) raf = requestAnimationFrame(frame);
    if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  setTrack();
  refresh();
  const unsub = source.subscribe((e) => e.type === "track" && setTrack());
  return {
    el: root,
    refresh,
    dispose() {
      disposed = true;
      unsub();
      if (raf) cancelAnimationFrame(raf);
      root.remove();
    },
  };
}
