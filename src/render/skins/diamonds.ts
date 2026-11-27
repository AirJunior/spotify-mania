// Diamonds: faceted gems, shards on hit, cracks on miss, chain-link holds.
import { diamondPath, easeOut, hexAlpha, MISS_COLOR, type Skin } from "./skin.ts";

const CHORD_DASH = [5, 4];
const NO_DASH: number[] = [];

export const diamonds: Skin = {
  id: "diamonds",
  name: "Diamonds",
  description: "Faceted gems. Shards fly on hits, cracks on misses.",
  aspect: 0.58,
  maxH: 52,
  glow: 0.8,
  laneFlash: 0.75,
  missWash: 0.6,
  particles: "shard",
  hitMs: 230,
  hold: { width: 0.26, round: false, rails: true },

  note(g, n) {
    const { cx, cy, w, h } = n;
    diamondPath(g, cx, cy, w, h);
    g.fillStyle = n.color;
    g.fill();
    g.shadowBlur = 0;
    // Facets: lit upper half, shaded lower half, a bright table in the middle.
    g.beginPath();
    g.moveTo(cx - w / 2, cy);
    g.lineTo(cx, cy - h / 2);
    g.lineTo(cx + w / 2, cy);
    g.closePath();
    g.fillStyle = "rgba(255,255,255,0.3)";
    g.fill();
    g.beginPath();
    g.moveTo(cx - w / 2, cy);
    g.lineTo(cx, cy + h / 2);
    g.lineTo(cx + w / 2, cy);
    g.closePath();
    g.fillStyle = "rgba(10,6,24,0.22)";
    g.fill();
    diamondPath(g, cx, cy, w * 0.36, h * 0.36);
    g.fillStyle = "rgba(255,255,255,0.75)";
    g.fill();
    diamondPath(g, cx, cy, w, h);
    g.lineJoin = "miter";
    g.lineWidth = 1.5;
    g.strokeStyle = "rgba(255,255,255,0.75)";
    g.stroke();
  },

  receptor(g, n, pressed) {
    diamondPath(g, n.cx, n.cy, n.w, n.h);
    if (pressed) {
      g.fillStyle = hexAlpha(n.color, 0.35);
      g.fill();
    }
    g.lineWidth = 2;
    g.strokeStyle = pressed ? n.color : "rgba(255,255,255,0.3)";
    g.stroke();
    diamondPath(g, n.cx, n.cy, n.w * 0.5, n.h * 0.5);
    g.lineWidth = 1;
    g.strokeStyle = pressed ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.14)";
    g.stroke();
  },

  hit(g, n, p, jc, tail) {
    const { cx, cy, w, h } = n;
    const e = easeOut(p);
    g.globalAlpha = 1 - p;
    g.lineWidth = 2;
    g.strokeStyle = jc;
    diamondPath(g, cx, cy, w * (1 + 0.25 * e), h * (1 + 0.5 * e));
    g.stroke();
    // Four shards flying out from the corners.
    g.fillStyle = jc;
    const d = e * (tail ? 0.6 : 0.4);
    const s = 7 * (1 - p * 0.5);
    diamondPath(g, cx - w / 2 - d * w, cy, s, s);
    g.fill();
    diamondPath(g, cx + w / 2 + d * w, cy, s, s);
    g.fill();
    diamondPath(g, cx, cy - h / 2 - d * h * 1.6, s, s);
    g.fill();
    if (tail) {
      diamondPath(g, cx, cy + h / 2 + d * h, s, s);
      g.fill();
    }
  },

  miss(g, n, p) {
    // The receptor cracks: two halves slide apart and drop.
    const { cx, cy, w, h } = n;
    const dx = p * 7;
    const dy = p * 6;
    g.globalAlpha = 1 - p;
    g.lineWidth = 2;
    g.strokeStyle = MISS_COLOR;
    g.beginPath();
    g.moveTo(cx - dx, cy - h / 2 + dy);
    g.lineTo(cx - w / 2 - dx, cy + dy);
    g.lineTo(cx - dx, cy + h / 2 + dy);
    g.lineTo(cx - dx + 3, cy + dy);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(cx + dx, cy - h / 2 + dy);
    g.lineTo(cx + w / 2 + dx, cy + dy);
    g.lineTo(cx + dx, cy + h / 2 + dy);
    g.lineTo(cx + dx + 3, cy + dy);
    g.closePath();
    g.stroke();
  },

  holdCap(g, cx, y, bw, color) {
    diamondPath(g, cx, y, bw * 2.6, bw * 1.6);
    g.fillStyle = color;
    g.fill();
  },

  chord(g, x1, x2, y, color) {
    g.globalAlpha = 0.8;
    g.setLineDash(CHORD_DASH);
    g.lineWidth = 2;
    g.strokeStyle = color;
    g.beginPath();
    g.moveTo(x1, y);
    g.lineTo(x2, y);
    g.stroke();
    g.setLineDash(NO_DASH);
  },
};
