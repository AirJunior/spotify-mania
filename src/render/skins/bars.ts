// Bars: the original Spotify Mania look (flat keys with a highlight edge).
import { easeOut, hexAlpha, MISS_COLOR, type Skin } from "./skin.ts";

export const bars: Skin = {
  id: "bars",
  name: "Bars",
  description: "The original flat keys. Wide, quick to read at any speed.",
  aspect: 0.227,
  maxH: 36,
  glow: 1,
  laneFlash: 1,
  missWash: 1,
  particles: "square",
  hitMs: 170,
  hold: { width: 0.64, round: false, rails: true },

  note(g, n) {
    const x = n.cx - n.w / 2;
    const y = n.cy - n.h / 2;
    g.fillStyle = n.color;
    g.beginPath();
    g.roundRect(x, y, n.w, n.h, 2);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x + 0.5, y + 0.5, n.w - 1, n.h - 1, 2);
    g.stroke();
    g.fillStyle = "rgba(255,255,255,0.65)";
    g.fillRect(x + 3, y + 2, n.w - 6, 1.5);
    g.fillStyle = "rgba(0,0,0,0.22)";
    g.fillRect(x + 1, y + n.h - 3, n.w - 2, 2);
  },

  receptor(g, n, pressed) {
    g.lineWidth = 1.5;
    g.strokeStyle = pressed ? n.color : "rgba(255,255,255,0.2)";
    g.beginPath();
    g.roundRect(n.cx - n.w / 2 + 0.5, n.cy - n.h / 2 + 0.5, n.w - 1, n.h - 1, 2);
    g.stroke();
    if (pressed) {
      g.fillStyle = hexAlpha(n.color, 0.22);
      g.fill();
    }
  },

  hit(g, n, p, jc, tail) {
    const grow = 2 + easeOut(p) * (tail ? 16 : 10);
    g.globalAlpha = 1 - p;
    g.lineWidth = 1.5;
    g.strokeStyle = jc;
    g.beginPath();
    g.rect(n.cx - n.w / 2 - grow / 2, n.cy - n.h / 2 - grow / 2, n.w + grow, n.h + grow);
    g.stroke();
  },

  miss(g, n, p) {
    g.globalAlpha = (1 - p) * 0.8;
    g.fillStyle = MISS_COLOR;
    g.fillRect(n.cx - n.w / 2, n.cy + n.h / 2 + 2, n.w, 2);
  },

  holdCap(g, cx, y, bw, color) {
    g.fillStyle = color;
    g.fillRect(cx - bw / 2 - 3, y - 2, bw + 6, 3);
  },
};
