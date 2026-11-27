// Classic Arrows: ← ↓ ↑ → with a dark contrast outline and an inner rim.
import { ARROW_ROT, arrowPath, easeOut, hexAlpha, MISS_COLOR, type Skin } from "./skin.ts";

const size = (w: number, h: number) => Math.min(w, h);

export const arrows: Skin = {
  id: "arrows",
  name: "Classic Arrows",
  description: "Four directional arrows. Strong silhouettes, chunky outlines.",
  aspect: 0.82,
  maxH: 74,
  glow: 0.7,
  laneFlash: 0.8,
  missWash: 0.7,
  particles: "square",
  hitMs: 200,
  hold: { width: 0.4, round: false, rails: true },

  note(g, n) {
    const s = size(n.w, n.h);
    const rot = ARROW_ROT[n.lane % 4]!;
    g.lineJoin = "round";
    arrowPath(g, n.cx, n.cy, s, rot);
    g.fillStyle = n.color;
    g.fill();
    g.shadowBlur = 0;
    g.lineWidth = Math.max(2, s * 0.07);
    g.strokeStyle = "rgba(12,8,26,0.95)";
    g.stroke();
    arrowPath(g, n.cx, n.cy, s * 0.74, rot);
    g.lineWidth = Math.max(1.2, s * 0.03);
    g.strokeStyle = "rgba(255,255,255,0.6)";
    g.stroke();
  },

  receptor(g, n, pressed) {
    const s = size(n.w, n.h) * (pressed ? 0.9 : 1);
    const rot = ARROW_ROT[n.lane % 4]!;
    g.lineJoin = "round";
    arrowPath(g, n.cx, n.cy, s, rot);
    g.fillStyle = pressed ? hexAlpha(n.color, 0.4) : "rgba(8,6,20,0.45)";
    g.fill();
    g.lineWidth = Math.max(2, s * 0.05);
    g.strokeStyle = pressed ? n.color : "rgba(255,255,255,0.32)";
    g.stroke();
  },

  hit(g, n, p, jc, tail) {
    const s = size(n.w, n.h);
    const rot = ARROW_ROT[n.lane % 4]!;
    const e = easeOut(p);
    g.lineJoin = "round";
    if (p < 0.45) {
      g.globalAlpha = (1 - p / 0.45) * 0.55;
      arrowPath(g, n.cx, n.cy, s, rot);
      g.fillStyle = "#ffffff";
      g.fill();
    }
    g.globalAlpha = 1 - p;
    g.lineWidth = 3;
    g.strokeStyle = jc;
    arrowPath(g, n.cx, n.cy, s * (1 + 0.45 * e), rot);
    g.stroke();
    if (tail) {
      g.lineWidth = 2;
      arrowPath(g, n.cx, n.cy, s * (1 + 0.9 * e), rot);
      g.stroke();
    }
  },

  miss(g, n, p) {
    const s = size(n.w, n.h);
    g.globalAlpha = 1 - p;
    g.lineJoin = "round";
    g.lineWidth = 2.5;
    g.strokeStyle = MISS_COLOR;
    arrowPath(g, n.cx, n.cy + p * 10, s * (1 - 0.15 * p), ARROW_ROT[n.lane % 4]!);
    g.stroke();
  },

  holdCap(g, cx, y, bw, color) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(cx, y, bw / 2, Math.PI, 0);
    g.fill();
  },
};
