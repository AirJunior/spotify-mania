// Note skins: how notes, receptors, holds and hit/miss feedback look.
// A skin is pure drawing code. It never sees game state: the renderer decides
// *what* happens (a hit in lane 2, 40% through its animation) and the skin
// decides *how* it looks. Notes and receptors are drawn once into cached
// sprites at layout time; only short-lived effects are drawn per frame.

export type Ctx = CanvasRenderingContext2D;

/** A note-sized box centred at (cx, cy). Preallocated per lane by the renderer. */
export interface NoteGeom {
  lane: number;
  cx: number;
  cy: number;
  /** Box width (lane width minus padding) and height (from the skin's aspect). */
  w: number;
  h: number;
  color: string;
}

export type ParticleStyle = "square" | "dot" | "spark" | "shard" | "none";

export interface Skin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Note height as a fraction of the note's width (before the Note size setting). */
  readonly aspect: number;
  /** Upper limit for the note height, px. */
  readonly maxH: number;
  /** Multiplies the Glow setting for note/receptor sprites (0 = never glows). */
  readonly glow: number;
  /** Strength of the lane press/hit wash and of the miss wash (0..1). */
  readonly laneFlash: number;
  readonly missWash: number;
  readonly particles: ParticleStyle;
  /** Length of the hit animation, ms. */
  readonly hitMs: number;
  /** Hold body: width as a fraction of the note width, rounded ends, edge rails. */
  readonly hold: { readonly width: number; readonly round: boolean; readonly rails: boolean };

  /** Cached into a sprite: a note. */
  note(g: Ctx, n: NoteGeom): void;
  /** Cached into sprites: the receptor, idle and pressed. */
  receptor(g: Ctx, n: NoteGeom, pressed: boolean): void;
  /** Per frame while active: hit feedback. p ∈ [0,1); tail = a completed hold. */
  hit(g: Ctx, n: NoteGeom, p: number, judgeColor: string, tail: boolean): void;
  /** Per frame while active: miss feedback at the receptor. p ∈ [0,1). */
  miss(g: Ctx, n: NoteGeom, p: number): void;
  /** Per frame: the cap at the far end of a hold body. */
  holdCap(g: Ctx, cx: number, y: number, bodyW: number, color: string): void;
  /** Per frame (optional): a link between two notes of a chord, edge to edge. */
  chord?(g: Ctx, x1: number, x2: number, y: number, color: string): void;
}

// ---------- Shared helpers ----------

export const MISS_COLOR = "#ff5c7a";
export const GREY = "#6e7482";

const alphaCache = new Map<string, string>();
/** "#rrggbb" + alpha → rgba(). Cached; cheap enough for per-frame use. */
export function hexAlpha(hex: string, a: number): string {
  const key = hex + a;
  let v = alphaCache.get(key);
  if (!v) {
    const n = parseInt(hex.slice(1, 7), 16);
    v = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    alphaCache.set(key, v);
  }
  return v;
}

/** Ease-out (quadratic). */
export const easeOut = (p: number): number => 1 - (1 - p) * (1 - p);

/** Arrow pointing up, unit coordinates (fits a 1×1 box). */
const ARROW: readonly (readonly [number, number])[] = [
  [0, -0.48],
  [0.48, 0.02],
  [0.19, 0.02],
  [0.19, 0.46],
  [-0.19, 0.46],
  [-0.19, 0.02],
  [-0.48, 0.02],
];
/** Classic 4K order: ← ↓ ↑ →. */
export const ARROW_ROT = [-Math.PI / 2, Math.PI, 0, Math.PI / 2] as const;

export function arrowPath(g: Ctx, cx: number, cy: number, size: number, rot: number): void {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  g.beginPath();
  for (let i = 0; i < ARROW.length; i++) {
    const [ux, uy] = ARROW[i]!;
    const x = cx + (ux * c - uy * s) * size;
    const y = cy + (ux * s + uy * c) * size;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

export function diamondPath(g: Ctx, cx: number, cy: number, w: number, h: number): void {
  g.beginPath();
  g.moveTo(cx, cy - h / 2);
  g.lineTo(cx + w / 2, cy);
  g.lineTo(cx, cy + h / 2);
  g.lineTo(cx - w / 2, cy);
  g.closePath();
}

/** Elongated hexagon with pointed ends (the neon tube). */
export function hexPath(g: Ctx, cx: number, cy: number, w: number, h: number): void {
  const e = Math.min(h / 2, w / 4);
  g.beginPath();
  g.moveTo(cx - w / 2, cy);
  g.lineTo(cx - w / 2 + e, cy - h / 2);
  g.lineTo(cx + w / 2 - e, cy - h / 2);
  g.lineTo(cx + w / 2, cy);
  g.lineTo(cx + w / 2 - e, cy + h / 2);
  g.lineTo(cx - w / 2 + e, cy + h / 2);
  g.closePath();
}

export function circlePath(g: Ctx, cx: number, cy: number, r: number): void {
  g.beginPath();
  g.arc(cx, cy, Math.max(0.5, r), 0, Math.PI * 2);
}
