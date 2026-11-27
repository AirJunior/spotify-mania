// Minimal: thin flat slabs, a hairline receptor, no glow, no particles, no motion.
import { MISS_COLOR, hexAlpha, type Skin } from "./skin.ts";

export const minimal: Skin = {
  id: "minimal",
  name: "Minimal",
  description: "Thin flat slabs, no glow or particles. Calm and very readable.",
  aspect: 0.13,
  maxH: 16,
  glow: 0,
  laneFlash: 0.35,
  missWash: 0.45,
  particles: "none",
  hitMs: 110,
  hold: { width: 0.5, round: false, rails: false },

  note(g, n) {
    g.fillStyle = n.color;
    g.fillRect(n.cx - n.w / 2, n.cy - n.h / 2, n.w, n.h);
  },

  receptor(g, n, pressed) {
    if (pressed) {
      g.fillStyle = hexAlpha(n.color, 0.45);
      g.fillRect(n.cx - n.w / 2, n.cy - n.h / 2, n.w, n.h);
    }
    g.fillStyle = pressed ? n.color : "rgba(255,255,255,0.4)";
    g.fillRect(n.cx - n.w / 2, n.cy + n.h / 2 - 2, n.w, 2);
  },

  hit(g, n, p, jc) {
    g.globalAlpha = (1 - p) * 0.7;
    g.fillStyle = jc;
    g.fillRect(n.cx - n.w / 2, n.cy - n.h / 2, n.w, n.h);
  },

  miss(g, n, p) {
    g.globalAlpha = (1 - p) * 0.9;
    g.fillStyle = MISS_COLOR;
    g.fillRect(n.cx - n.w / 2, n.cy + n.h / 2 + 3, n.w, 2);
  },

  holdCap(g, cx, y, bw, color) {
    g.fillStyle = color;
    g.fillRect(cx - bw / 2, y - 1, bw, 2);
  },
};
