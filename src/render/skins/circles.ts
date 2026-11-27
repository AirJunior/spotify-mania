// Circles: target-style discs, ripple hits, capsule holds, linked chords.
import { circlePath, easeOut, hexAlpha, MISS_COLOR, type Skin } from "./skin.ts";

const radius = (w: number, h: number) => Math.min(w, h) / 2 - 1;

export const circles: Skin = {
  id: "circles",
  name: "Circles",
  description: "Target discs with ripple hits, capsule holds and linked chords.",
  aspect: 0.8,
  maxH: 70,
  glow: 0.8,
  laneFlash: 0.7,
  missWash: 0.6,
  particles: "dot",
  hitMs: 240,
  hold: { width: 0.62, round: true, rails: false },

  note(g, n) {
    const r = radius(n.w, n.h);
    circlePath(g, n.cx, n.cy, r);
    g.fillStyle = n.color;
    g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 2;
    g.strokeStyle = "rgba(12,8,26,0.9)";
    g.stroke();
    circlePath(g, n.cx, n.cy, r * 0.62);
    g.lineWidth = Math.max(2, r * 0.13);
    g.strokeStyle = "rgba(255,255,255,0.8)";
    g.stroke();
    circlePath(g, n.cx, n.cy, r * 0.26);
    g.fillStyle = "rgba(15,10,30,0.55)";
    g.fill();
  },

  receptor(g, n, pressed) {
    const r = radius(n.w, n.h);
    circlePath(g, n.cx, n.cy, r);
    if (pressed) {
      g.fillStyle = hexAlpha(n.color, 0.3);
      g.fill();
    }
    g.lineWidth = pressed ? 4 : 3;
    g.strokeStyle = pressed ? n.color : "rgba(255,255,255,0.3)";
    g.stroke();
    circlePath(g, n.cx, n.cy, r * 0.62);
    g.lineWidth = 1.5;
    g.strokeStyle = pressed ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.12)";
    g.stroke();
  },

  hit(g, n, p, jc, tail) {
    const r = radius(n.w, n.h);
    const e = easeOut(p);
    if (tail && p < 0.5) {
      g.globalAlpha = (1 - p * 2) * 0.5;
      circlePath(g, n.cx, n.cy, r);
      g.fillStyle = jc;
      g.fill();
    }
    g.strokeStyle = jc;
    g.globalAlpha = 1 - p;
    g.lineWidth = 3 * (1 - p) + 1;
    circlePath(g, n.cx, n.cy, r * (1 + 0.6 * e));
    g.stroke();
    const p2 = Math.max(0, p * 1.4 - 0.4);
    if (p2 > 0 && p2 < 1) {
      g.globalAlpha = 1 - p2;
      g.lineWidth = 2;
      circlePath(g, n.cx, n.cy, r * (1 + 0.35 * easeOut(p2)));
      g.stroke();
    }
  },

  miss(g, n, p) {
    g.globalAlpha = 1 - p;
    g.lineWidth = 2.5;
    g.strokeStyle = MISS_COLOR;
    circlePath(g, n.cx, n.cy, radius(n.w, n.h) * (1 - 0.45 * p));
    g.stroke();
  },

  holdCap(g, cx, y, bw, color) {
    circlePath(g, cx, y, bw / 2);
    g.fillStyle = "rgba(15,10,30,0.7)";
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = color;
    g.stroke();
  },

  chord(g, x1, x2, y, color) {
    g.globalAlpha = 0.7;
    g.fillStyle = color;
    g.fillRect(x1, y - 1.5, x2 - x1, 3);
  },
};
