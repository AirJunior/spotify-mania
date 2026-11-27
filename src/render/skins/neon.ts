// Neon: glass tubes in the Spotify Mania pink/orange, lit from within.
// Glow is baked into the cached sprites; per-frame effects fake it with a wide
// faint stroke under a thin bright one (no per-frame shadowBlur).
import { easeOut, hexAlpha, hexPath, MISS_COLOR, type Ctx, type Skin } from "./skin.ts";

/** Wide faint stroke + thin bright core: cheap "glow" for live effects. */
function tube(g: Ctx, color: string, alpha: number, core: number): void {
  g.globalAlpha = alpha * 0.3;
  g.lineWidth = core * 4;
  g.strokeStyle = color;
  g.stroke();
  g.globalAlpha = alpha;
  g.lineWidth = core;
  g.stroke();
}

export const neon: Skin = {
  id: "neon",
  name: "Neon",
  description: "Pink and orange neon tubes with flares on hit. Fits the Spotify Mania theme.",
  aspect: 0.34,
  maxH: 30,
  glow: 1.6,
  laneFlash: 1,
  missWash: 0.8,
  particles: "spark",
  hitMs: 220,
  hold: { width: 0.46, round: false, rails: true },

  note(g, n) {
    hexPath(g, n.cx, n.cy, n.w - 2, n.h - 2);
    g.fillStyle = "rgba(14,9,30,0.92)"; // dark core: contrast, and hides chord links behind
    g.fill();
    g.fillStyle = hexAlpha(n.color, 0.24);
    g.fill();
    g.lineJoin = "round";
    g.lineWidth = 3;
    g.strokeStyle = n.color;
    g.stroke();
    g.shadowBlur = 0;
    hexPath(g, n.cx, n.cy, n.w - 9, Math.max(2, n.h - 9));
    g.lineWidth = 1;
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.stroke();
  },

  receptor(g, n, pressed) {
    hexPath(g, n.cx, n.cy, n.w - 2, n.h - 2);
    g.lineJoin = "round";
    if (pressed) {
      g.fillStyle = hexAlpha(n.color, 0.28);
      g.fill();
    }
    g.lineWidth = 2;
    g.strokeStyle = pressed ? n.color : hexAlpha(n.color, 0.32);
    g.stroke();
    if (pressed) {
      g.shadowBlur = 0;
      hexPath(g, n.cx, n.cy, n.w - 9, Math.max(2, n.h - 9));
      g.lineWidth = 1;
      g.strokeStyle = "rgba(255,255,255,0.8)";
      g.stroke();
    }
  },

  hit(g, n, p, jc, tail) {
    const e = easeOut(p);
    g.lineJoin = "round";
    hexPath(g, n.cx, n.cy, n.w * (1 + 0.2 * e), n.h * (1 + 0.9 * e));
    tube(g, n.color, 1 - p, 2);
    // Horizontal flare across the lane.
    const fw = n.w * (0.6 + (tail ? 1.1 : 0.7) * e);
    g.beginPath();
    g.moveTo(n.cx - fw / 2, n.cy);
    g.lineTo(n.cx + fw / 2, n.cy);
    tube(g, jc, 1 - p, 1.5);
  },

  miss(g, n, p) {
    // A failing tube: flickers red as it fades.
    if (Math.floor(p * 9) % 2 === 1) return;
    g.lineJoin = "round";
    hexPath(g, n.cx, n.cy, n.w - 2, n.h - 2);
    tube(g, MISS_COLOR, 1 - p, 2);
  },

  holdCap(g, cx, y, bw, color) {
    g.lineJoin = "round";
    hexPath(g, cx, y, bw + 10, 8);
    g.fillStyle = hexAlpha(color, 0.3);
    g.fill();
    tube(g, color, 1, 1.5);
  },

  chord(g, x1, x2, y, color) {
    g.beginPath();
    g.moveTo(x1, y);
    g.lineTo(x2, y);
    tube(g, color, 0.8, 1.5);
  },
};
