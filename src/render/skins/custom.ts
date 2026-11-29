// Draws a SkinDef (skins/def.ts) through the regular Skin interface, so the
// playfield renderer (game and Studio preview alike) treats it like any other
// skin: notes and receptors are baked into sprites at layout time; hit, miss
// and hold-cap effects are drawn per frame.

import type { Shape, SkinDef } from "../../skins/def.ts";
import { ARROW_ROT, arrowPath, circlePath, diamondPath, easeOut, hexAlpha, hexPath, MISS_COLOR, type Ctx, type NoteGeom, type Skin } from "./skin.ts";

type ImageFor = (id: string) => CanvasImageSource | null;

function roundRect(g: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function chevronPath(g: Ctx, cx: number, cy: number, s: number, rot: number): void {
  const pts: [number, number][] = [[0, -0.45], [0.48, 0.05], [0.48, 0.4], [0, -0.05], [-0.48, 0.4], [-0.48, 0.05]];
  const c = Math.cos(rot), sn = Math.sin(rot);
  g.beginPath();
  pts.forEach(([ux, uy], i) => {
    const x = cx + (ux * c - uy * sn) * s;
    const y = cy + (ux * sn + uy * c) * s;
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
  g.closePath();
}

function starPath(g: Ctx, cx: number, cy: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.closePath();
}

/** Stepped 8-bit outline (a rounded square made of pixel steps). */
function pixelPath(g: Ctx, cx: number, cy: number, w: number, h: number): void {
  const st = Math.max(2, Math.round(Math.min(w, h) / 6));
  const x = cx - w / 2, y = cy - h / 2;
  g.beginPath();
  g.moveTo(x + st, y);
  g.lineTo(x + w - st, y);
  g.lineTo(x + w - st, y + st);
  g.lineTo(x + w, y + st);
  g.lineTo(x + w, y + h - st);
  g.lineTo(x + w - st, y + h - st);
  g.lineTo(x + w - st, y + h);
  g.lineTo(x + st, y + h);
  g.lineTo(x + st, y + h - st);
  g.lineTo(x, y + h - st);
  g.lineTo(x, y + st);
  g.lineTo(x + st, y + st);
  g.closePath();
}

/** The outline of a shape in a w×h box at (cx, cy). Exported for tests. */
export function shapePath(g: Ctx, shape: Shape, cx: number, cy: number, w: number, h: number, lane: number): void {
  const s = Math.min(w, h);
  switch (shape) {
    case "bar":
      return roundRect(g, cx - w / 2, cy - h / 2, w, h, Math.min(4, h / 3));
    case "pill":
      return roundRect(g, cx - w / 2, cy - h / 2, w, h, h / 2);
    case "square":
      return roundRect(g, cx - s / 2, cy - s / 2, s, s, s * 0.14);
    case "arrow":
      return arrowPath(g, cx, cy, s, ARROW_ROT[lane % 4]!);
    case "chevron":
      return chevronPath(g, cx, cy, s, ARROW_ROT[lane % 4]!);
    case "circle":
    case "ring":
      return circlePath(g, cx, cy, s / 2);
    case "diamond":
      return diamondPath(g, cx, cy, Math.min(w, h * 1.4), h);
    case "hex":
      return hexPath(g, cx, cy, w, h);
    case "pixel":
      return pixelPath(g, cx, cy, Math.min(w, h * 1.6), h);
    case "star":
      return starPath(g, cx, cy, s / 2);
  }
}

const edge = (kind: string, color: string) => (kind === "dark" ? "rgba(10,8,22,0.92)" : kind === "light" ? "rgba(255,255,255,0.85)" : kind === "lane" ? color : null);

/** Mixes a #rrggbb colour toward white (t > 0) or black (t < 0). */
export function shade(hex: string, t: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const ch = (v: number) => Math.round(t >= 0 ? v + (255 - v) * t : v * (1 + t));
  const to = (v: number) => Math.max(0, Math.min(255, ch(v))).toString(16).padStart(2, "0");
  return `#${to((n >> 16) & 255)}${to((n >> 8) & 255)}${to(n & 255)}`;
}

function drawImage(g: Ctx, img: CanvasImageSource, n: NoteGeom, scale: number, tint: string | null): void {
  const iw = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width || 1;
  const ih = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height || 1;
  const k = Math.min((n.w * scale) / iw, (n.h * scale) / ih);
  const w = iw * k, h = ih * k;
  g.drawImage(img, n.cx - w / 2, n.cy - h / 2, w, h);
  if (tint) {
    g.save();
    g.globalCompositeOperation = "source-atop";
    g.fillStyle = hexAlpha(tint, 0.55);
    g.fillRect(n.cx - w / 2, n.cy - h / 2, w, h);
    g.restore();
  }
}

/** A Skin that draws this definition. `image` returns a loaded image for an asset id (or null: draw the shape). */
export function buildSkin(def: SkinDef, image: ImageFor = () => null): Skin {
  const N = def.note, R = def.receptor, H = def.hit;
  const rShape: Shape = R.shape === "same" ? N.shape : R.shape;
  /** Note box inside the lane's note box (width setting, shape aspect). */
  const box = (n: NoteGeom, scale = 1) => {
    const w = n.w * N.width * scale;
    const round = N.shape === "circle" || N.shape === "ring" || N.shape === "star" || N.shape === "square";
    return { w, h: round ? Math.min(w, n.h * scale) : n.h * scale };
  };

  const fillNote = (g: Ctx, n: NoteGeom, w: number, h: number) => {
    const c = n.color;
    const top = n.cy - h / 2;
    switch (N.fill) {
      case "solid":
        g.fillStyle = c;
        g.fill();
        break;
      case "gradient": {
        const gr = g.createLinearGradient(0, top, 0, top + h);
        gr.addColorStop(0, shade(c, 0.35));
        gr.addColorStop(1, shade(c, -0.25));
        g.fillStyle = gr;
        g.fill();
        break;
      }
      case "hollow":
        g.fillStyle = hexAlpha(c, 0.16);
        g.fill();
        break;
      case "glass": {
        g.fillStyle = hexAlpha(c, 0.38);
        g.fill();
        g.save();
        g.clip();
        const gr = g.createLinearGradient(0, top, 0, top + h);
        gr.addColorStop(0, "rgba(255,255,255,0.55)");
        gr.addColorStop(0.5, "rgba(255,255,255,0.08)");
        gr.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = gr;
        g.fillRect(n.cx - w / 2, top, w, h / 2);
        g.restore();
        break;
      }
      case "split":
        g.fillStyle = shade(c, -0.3);
        g.fill();
        g.save();
        g.clip();
        g.fillStyle = c;
        g.fillRect(n.cx - w / 2, top, w, h * 0.55);
        g.restore();
        break;
    }
  };

  const shapeOrImage = (g: Ctx, n: NoteGeom, shape: Shape, imgId: string | null, scale: number, paint: (w: number, h: number) => void) => {
    const img = imgId ? image(imgId) : null;
    if (img) return drawImage(g, img, n, N.width * scale, N.tint ? n.color : null);
    const { w, h } = box(n, scale);
    shapePath(g, shape, n.cx, n.cy, w, h, n.lane);
    paint(w, h);
  };

  return {
    id: def.id,
    name: def.name,
    description: "Your skin",
    aspect: N.aspect,
    maxH: 96,
    glow: N.glow,
    laneFlash: H.laneFlash,
    missWash: H.missWash,
    particles: H.particles,
    hitMs: H.durationMs,
    hold: { width: def.hold.width, round: def.hold.round, rails: def.hold.rails },

    note(g, n) {
      g.globalAlpha = N.opacity;
      g.lineJoin = "round";
      if (N.shadow > 0) {
        g.save();
        g.shadowBlur = 0;
        g.globalAlpha = N.opacity * 0.6 * N.shadow;
        const { w, h } = box(n);
        shapePath(g, N.shape, n.cx + 2, n.cy + 3, w, h, n.lane);
        g.fillStyle = "#000";
        g.fill();
        g.restore();
        g.globalAlpha = N.opacity;
      }
      shapeOrImage(g, n, N.shape, N.images[n.lane] ?? null, 1, (w, h) => {
        if (N.shape === "ring") {
          // A ring is a thick stroke, not a filled disc.
          g.lineWidth = Math.max(3, Math.min(w, h) * 0.18);
          g.strokeStyle = N.fill === "hollow" ? hexAlpha(n.color, 0.6) : n.color;
          g.stroke();
          return;
        }
        fillNote(g, n, w, h);
        g.shadowBlur = 0;
        const ec = N.fill === "hollow" ? edge(N.outlineColor === "none" ? "lane" : N.outlineColor, n.color) : edge(N.outlineColor, n.color);
        const lw = N.fill === "hollow" ? Math.max(2, N.outline) : N.outline;
        if (ec && lw > 0) {
          g.lineWidth = lw;
          g.strokeStyle = ec;
          g.stroke();
        }
        if (N.highlight && N.fill !== "hollow") {
          shapePath(g, N.shape, n.cx, n.cy - h * 0.12, w * 0.7, h * 0.45, n.lane);
          g.fillStyle = "rgba(255,255,255,0.22)";
          g.fill();
        }
      });
      g.globalAlpha = 1;
    },

    receptor(g, n, pressed) {
      const scale = R.size * (pressed ? R.pressScale : 1);
      g.globalAlpha = R.opacity;
      g.lineJoin = "round";
      if (pressed && R.glow > 0) {
        g.shadowColor = hexAlpha(n.color, 0.6);
        g.shadowBlur = 14 * R.glow;
      }
      shapeOrImage(g, n, rShape, R.images[n.lane] ?? null, scale, (w, h) => {
        switch (R.style) {
          case "filled":
            g.fillStyle = pressed ? hexAlpha(n.color, 0.45) : "rgba(8,6,20,0.5)";
            g.fill();
            break;
          case "solid":
            g.fillStyle = pressed ? n.color : shade(n.color, -0.55);
            g.fill();
            break;
          case "ghost":
            g.fillStyle = pressed ? hexAlpha(n.color, 0.3) : "rgba(255,255,255,0.06)";
            g.fill();
            break;
          case "outline":
            if (pressed) {
              g.fillStyle = hexAlpha(n.color, 0.22);
              g.fill();
            }
            break;
        }
        if (R.outline > 0) {
          g.shadowBlur = pressed ? g.shadowBlur : 0;
          g.lineWidth = R.outline;
          g.strokeStyle = pressed ? n.color : "rgba(255,255,255,0.4)";
          g.stroke();
        }
      });
      g.globalAlpha = 1;
      g.shadowBlur = 0;
    },

    hit(g, n, p, jc, tail) {
      const e = easeOut(p);
      const { w, h } = box(n);
      const k = H.size;
      g.lineJoin = "round";
      switch (H.burst) {
        case "ring": {
          g.globalAlpha = 1 - p;
          g.lineWidth = 3;
          g.strokeStyle = jc;
          circlePath(g, n.cx, n.cy, (Math.max(w, h) / 2) * (0.7 + 0.8 * e * k));
          g.stroke();
          break;
        }
        case "flash": {
          g.globalAlpha = (1 - p) * 0.75;
          shapePath(g, N.shape, n.cx, n.cy, w * (1 + 0.25 * e * k), h * (1 + 0.6 * e * k), n.lane);
          g.fillStyle = hexAlpha(jc, 0.85);
          g.fill();
          break;
        }
        case "shape": {
          if (p < 0.45) {
            g.globalAlpha = (1 - p / 0.45) * 0.55;
            shapePath(g, N.shape, n.cx, n.cy, w, h, n.lane);
            g.fillStyle = "#ffffff";
            g.fill();
          }
          g.globalAlpha = 1 - p;
          g.lineWidth = 3;
          g.strokeStyle = jc;
          shapePath(g, N.shape, n.cx, n.cy, w * (1 + 0.45 * e * k), h * (1 + 0.45 * e * k), n.lane);
          g.stroke();
          break;
        }
        case "star": {
          g.globalAlpha = 1 - p;
          g.strokeStyle = jc;
          g.lineWidth = 2.5;
          const r0 = (Math.min(w, n.w) / 2) * (0.3 + 0.5 * e);
          const r1 = r0 + (Math.max(w, h) / 2) * 0.9 * k * (0.4 + e);
          g.beginPath();
          for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4;
            g.moveTo(n.cx + Math.cos(a) * r0, n.cy + Math.sin(a) * r0);
            g.lineTo(n.cx + Math.cos(a) * r1, n.cy + Math.sin(a) * r1);
          }
          g.stroke();
          break;
        }
        case "none":
          break;
      }
      if (tail && H.burst !== "none") {
        g.globalAlpha = (1 - p) * 0.8;
        g.lineWidth = 2;
        g.strokeStyle = jc;
        circlePath(g, n.cx, n.cy, (Math.max(w, h) / 2) * (1 + 1.1 * e * k));
        g.stroke();
      }
      g.globalAlpha = 1;
    },

    miss(g, n, p) {
      const { w, h } = box(n);
      g.globalAlpha = 1 - p;
      g.strokeStyle = MISS_COLOR;
      g.lineWidth = 2.5;
      g.lineJoin = "round";
      if (H.miss === "cross") {
        const r = Math.min(w, h * 1.5) * 0.3;
        g.beginPath();
        g.moveTo(n.cx - r, n.cy - r);
        g.lineTo(n.cx + r, n.cy + r);
        g.moveTo(n.cx + r, n.cy - r);
        g.lineTo(n.cx - r, n.cy + r);
        g.stroke();
      } else {
        const dy = H.miss === "drop" ? p * h * 1.2 : p * 8;
        shapePath(g, N.shape, n.cx, n.cy + dy, w * (1 - 0.15 * p), h * (1 - 0.15 * p), n.lane);
        g.stroke();
      }
      g.globalAlpha = 1;
    },

    holdCap(g, cx, y, bodyW, color) {
      if (def.hold.cap === "none") return;
      g.fillStyle = color;
      if (def.hold.cap === "bar") {
        roundRect(g, cx - bodyW / 2 - 2, y - 3, bodyW + 4, 6, 3);
        g.fill();
        return;
      }
      const s = Math.max(8, bodyW * 1.15);
      shapePath(g, N.shape, cx, y, s, Math.max(6, s * Math.min(1, N.aspect)), 2);
      g.globalAlpha = 0.9;
      g.fill();
      g.globalAlpha = 1;
    },
  };
}
