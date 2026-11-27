// Skin thumbnail for pickers: the skin draws its own four notes and receptors.
import type { NoteGeom, Skin } from "./skin.ts";

export const THUMB_W = 136;
export const THUMB_H = 56;

export function drawSkinThumb(cv: HTMLCanvasElement, sk: Skin, colors: readonly string[]): void {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  cv.width = Math.round(THUMB_W * dpr);
  cv.height = Math.round(THUMB_H * dpr);
  cv.style.width = `${THUMB_W}px`;
  cv.style.height = `${THUMB_H}px`;
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, THUMB_W, THUMB_H);
  const laneW = THUMB_W / 4;
  const w = laneW - 6;
  const h = Math.max(4, Math.min(sk.maxH, w, w * sk.aspect, 26));
  for (let lane = 0; lane < 4; lane++) {
    const color = colors[lane] ?? "#ffb43d";
    const cx = laneW * lane + laneW / 2;
    // A falling note above, the receptor (lane 1 pressed) below.
    const note: NoteGeom = { lane, cx, cy: 4 + h / 2 + (lane % 2) * 3, w, h, color };
    const rec: NoteGeom = { lane, cx, cy: THUMB_H - 3 - h / 2, w, h, color };
    g.save();
    sk.receptor(g, rec, lane === 1);
    g.restore();
    g.save();
    sk.note(g, note);
    g.restore();
  }
}
