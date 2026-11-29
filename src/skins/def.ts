// Skin definitions: a skin as data (notes, receptors, holds, hit effects,
// colours, sounds). The game draws a SkinDef through render/skins/custom.ts, the
// same code the Studio preview uses, so what you edit is what you play.
// Pure: no DOM, so it can be tested and sanitised anywhere.

export type Shape = "bar" | "pill" | "arrow" | "chevron" | "circle" | "ring" | "diamond" | "hex" | "square" | "pixel" | "star";
export const SHAPES: { id: Shape; label: string }[] = [
  { id: "bar", label: "Bar" },
  { id: "pill", label: "Pill" },
  { id: "arrow", label: "Arrow" },
  { id: "chevron", label: "Chevron" },
  { id: "circle", label: "Circle" },
  { id: "ring", label: "Ring" },
  { id: "diamond", label: "Diamond" },
  { id: "hex", label: "Hexagon" },
  { id: "square", label: "Square" },
  { id: "pixel", label: "Pixel" },
  { id: "star", label: "Star" },
];
export type Fill = "solid" | "gradient" | "hollow" | "glass" | "split";
export type EdgeColor = "dark" | "light" | "lane" | "none";
export type Particles = "square" | "dot" | "spark" | "shard" | "none";
export type Burst = "ring" | "flash" | "shape" | "star" | "none";
export type MissStyle = "cross" | "fade" | "drop";
export type ReceptorStyle = "outline" | "filled" | "ghost" | "solid";
export type HoldCap = "shape" | "bar" | "none";

/** "none", a built-in sound name, or "asset:<id>" (an imported file). */
export type SoundRef = string;
export const BUILTIN_SOUNDS = ["click", "tick", "pop", "clap", "kick", "snare", "soft", "chime", "blip", "bell"] as const;
export type BuiltinSound = (typeof BUILTIN_SOUNDS)[number];

type Four<T> = [T, T, T, T];

export interface NoteLook {
  shape: Shape;
  fill: Fill;
  /** Height as a fraction of the width. */
  aspect: number;
  /** Width as a fraction of the lane. */
  width: number;
  outline: number;
  outlineColor: EdgeColor;
  opacity: number;
  glow: number;
  shadow: number;
  highlight: boolean;
  /** Imported image per lane (asset id), drawn instead of the shape when set. */
  images: Four<string | null>;
  /** Colour the image with the lane colour. */
  tint: boolean;
}
export interface ReceptorLook {
  shape: Shape | "same";
  style: ReceptorStyle;
  opacity: number;
  outline: number;
  size: number;
  /** Size while pressed, relative to idle. */
  pressScale: number;
  glow: number;
  images: Four<string | null>;
}
export interface HoldLook {
  width: number;
  round: boolean;
  rails: boolean;
  cap: HoldCap;
}
export interface HitLook {
  burst: Burst;
  particles: Particles;
  size: number;
  durationMs: number;
  laneFlash: number;
  missWash: number;
  miss: MissStyle;
}
export interface ColorLook {
  /** "theme": the lane colours of your theme; "custom": the four below. */
  mode: "theme" | "custom";
  lanes: Four<string>;
  /** Judgement colours (null = the theme's). */
  judge: { perfect: string; great: string; good: string; miss: string } | null;
}
export interface SoundLook {
  enabled: boolean;
  volume: number;
  hit: SoundRef;
  perLane: boolean;
  lanes: Four<SoundRef>;
  holdEnd: SoundRef;
  miss: SoundRef;
  milestone: SoundRef;
  /** Combo milestone every N notes (0 = off). */
  milestoneEvery: number;
  pitch: number;
  /** Random pitch spread per hit (0–0.2). */
  variation: number;
  vol: { hit: number; holdEnd: number; miss: number; milestone: number };
}
export interface SkinDef {
  v: 1;
  id: string;
  name: string;
  /** The preset it started from. */
  preset: string;
  fav: boolean;
  created: number;
  updated: number;
  note: NoteLook;
  receptor: ReceptorLook;
  hold: HoldLook;
  hit: HitLook;
  colors: ColorLook;
  sound: SoundLook;
}
export type Component = "note" | "receptor" | "hold" | "hit" | "colors" | "sound";
export const COMPONENTS: { id: Component; label: string }[] = [
  { id: "note", label: "Notes" },
  { id: "receptor", label: "Receptors" },
  { id: "hold", label: "Holds" },
  { id: "hit", label: "Hit effects" },
  { id: "colors", label: "Colours" },
  { id: "sound", label: "Sounds" },
];

const NONE4: Four<null> = [null, null, null, null];
export const BASE: Omit<SkinDef, "id" | "name" | "preset" | "created" | "updated" | "fav"> = {
  v: 1,
  note: { shape: "bar", fill: "gradient", aspect: 0.34, width: 1, outline: 0, outlineColor: "dark", opacity: 1, glow: 0.6, shadow: 0, highlight: true, images: NONE4, tint: false },
  receptor: { shape: "same", style: "outline", opacity: 0.8, outline: 2, size: 1, pressScale: 0.92, glow: 0.6, images: NONE4 },
  hold: { width: 0.55, round: true, rails: false, cap: "shape" },
  hit: { burst: "ring", particles: "dot", size: 1, durationMs: 220, laneFlash: 0.8, missWash: 0.7, miss: "fade" },
  colors: { mode: "theme", lanes: ["#ff6b9d", "#5ad1ff", "#ffd84d", "#9d7bff"], judge: null },
  sound: { enabled: false, volume: 0.6, hit: "click", perLane: false, lanes: ["click", "click", "click", "click"], holdEnd: "none", miss: "none", milestone: "none", milestoneEvery: 100, pitch: 1, variation: 0, vol: { hit: 1, holdEnd: 0.7, miss: 0.7, milestone: 0.8 } },
};

type Patch = { [K in Component]?: Partial<SkinDef[K]> };
export interface SkinPreset { id: string; name: string; description: string; patch: Patch }
const preset = (id: string, name: string, description: string, p: Patch): SkinPreset => ({ id, name, description, patch: p });

/** Starting points. Each sets every component; applying one never touches another skin. */
export const SKIN_PRESETS: readonly SkinPreset[] = [
  preset("classic", "Classic Arrows", "Directional arrows with chunky outlines.", {
    note: { shape: "arrow", fill: "solid", aspect: 0.82, outline: 3, outlineColor: "dark", highlight: true, glow: 0.5 },
    receptor: { style: "filled", outline: 2, opacity: 0.85 },
    hold: { width: 0.4, round: false, rails: true, cap: "bar" },
    hit: { burst: "shape", particles: "square", durationMs: 200 },
    sound: { hit: "click" },
  }),
  preset("circles", "Circles", "Round notes with a soft gradient.", {
    note: { shape: "circle", fill: "gradient", aspect: 1, width: 0.86, outline: 2, outlineColor: "light", highlight: true, glow: 0.6 },
    receptor: { shape: "ring", style: "outline", outline: 3 },
    hold: { width: 0.5, round: true, rails: false, cap: "shape" },
    hit: { burst: "ring", particles: "dot" },
    sound: { hit: "pop" },
  }),
  preset("minimal", "Minimal", "Thin flat bars, no glow. Easy to read at speed.", {
    note: { shape: "bar", fill: "solid", aspect: 0.2, outline: 0, glow: 0, highlight: false },
    receptor: { style: "ghost", outline: 1, opacity: 0.6, pressScale: 1 },
    hold: { width: 0.35, round: false, rails: false, cap: "none" },
    hit: { burst: "flash", particles: "none", laneFlash: 0.35, missWash: 0.4, durationMs: 160 },
    sound: { hit: "tick" },
  }),
  preset("neon", "Neon", "Hollow glowing tubes.", {
    note: { shape: "hex", fill: "hollow", aspect: 0.3, outline: 3, outlineColor: "lane", glow: 1.4, highlight: false },
    receptor: { style: "outline", outline: 2, glow: 1.2 },
    hold: { width: 0.3, round: true, rails: true, cap: "shape" },
    hit: { burst: "ring", particles: "spark", size: 1.2 },
    sound: { hit: "soft" },
  }),
  preset("glass", "Glass", "See-through pills with a bright edge.", {
    note: { shape: "pill", fill: "glass", aspect: 0.38, outline: 1.5, outlineColor: "light", opacity: 0.9, glow: 0.4, highlight: true },
    receptor: { style: "ghost", outline: 1.5, opacity: 0.7 },
    hold: { width: 0.5, round: true, rails: false, cap: "shape" },
    hit: { burst: "flash", particles: "dot" },
    sound: { hit: "chime" },
  }),
  preset("retro", "Retro", "Synthwave blocks with a hard shadow.", {
    note: { shape: "square", fill: "gradient", aspect: 0.45, width: 0.9, outline: 3, outlineColor: "dark", shadow: 1, highlight: true, glow: 0.3 },
    receptor: { style: "filled", outline: 3 },
    hold: { width: 0.45, round: false, rails: true, cap: "bar" },
    hit: { burst: "shape", particles: "square" },
    colors: { mode: "custom", lanes: ["#ff3f8e", "#2de2e6", "#fff04d", "#a45cff"], judge: null },
    sound: { hit: "kick" },
  }),
  preset("pixel", "Pixel", "Stepped 8-bit notes and square particles.", {
    note: { shape: "pixel", fill: "solid", aspect: 0.6, width: 0.8, outline: 2, outlineColor: "dark", glow: 0, highlight: true },
    receptor: { style: "outline", outline: 2, pressScale: 0.85 },
    hold: { width: 0.4, round: false, rails: false, cap: "bar" },
    hit: { burst: "shape", particles: "square", durationMs: 180 },
    sound: { hit: "blip" },
  }),
  preset("mono", "Mono", "Black and white; colour only for judgements.", {
    note: { shape: "bar", fill: "gradient", aspect: 0.3, outline: 1.5, outlineColor: "dark", glow: 0, highlight: true },
    receptor: { style: "outline", outline: 2, opacity: 0.7 },
    hold: { width: 0.45, round: false, rails: true, cap: "bar" },
    hit: { burst: "flash", particles: "shard" },
    colors: { mode: "custom", lanes: ["#f2f2f2", "#b8b8b8", "#b8b8b8", "#f2f2f2"], judge: null },
    sound: { hit: "tick" },
  }),
  preset("arcade", "Arcade", "Two-tone buttons in cabinet colours.", {
    note: { shape: "circle", fill: "split", aspect: 1, width: 0.82, outline: 3, outlineColor: "dark", highlight: true, glow: 0.4 },
    receptor: { shape: "ring", style: "solid", outline: 3 },
    hold: { width: 0.5, round: true, rails: false, cap: "shape" },
    hit: { burst: "star", particles: "shard", size: 1.1 },
    colors: { mode: "custom", lanes: ["#ff4d4d", "#ffd23f", "#3ddc84", "#3d8bff"], judge: null },
    sound: { hit: "clap" },
  }),
  preset("gradient", "Gradient", "Sunset pills with a smooth glow.", {
    note: { shape: "pill", fill: "gradient", aspect: 0.36, outline: 0, glow: 0.9, highlight: true },
    receptor: { style: "ghost", outline: 2 },
    hold: { width: 0.5, round: true, rails: false, cap: "shape" },
    hit: { burst: "ring", particles: "dot" },
    colors: { mode: "custom", lanes: ["#ff7a59", "#ff4f8b", "#b44dff", "#5b6bff"], judge: null },
    sound: { hit: "soft" },
  }),
  preset("futuristic", "Futuristic", "Sharp chevrons, sparks and rails.", {
    note: { shape: "chevron", fill: "gradient", aspect: 0.5, outline: 2, outlineColor: "lane", glow: 1.1, highlight: false },
    receptor: { style: "outline", outline: 2, glow: 1 },
    hold: { width: 0.25, round: false, rails: true, cap: "shape" },
    hit: { burst: "star", particles: "spark", size: 1.15, durationMs: 240 },
    sound: { hit: "snare" },
  }),
  preset("custom", "Custom", "A neutral starting point for your own skin.", {}),
];

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The full definition of a preset (a fresh copy). */
export function presetDef(id: string): SkinDef {
  const p = SKIN_PRESETS.find((x) => x.id === id) ?? SKIN_PRESETS[SKIN_PRESETS.length - 1]!;
  const d = clone(BASE) as SkinDef;
  for (const k of Object.keys(p.patch) as Component[]) Object.assign(d[k], clone(p.patch[k]));
  return { ...d, id: `p:${p.id}`, name: p.name, preset: p.id, fav: false, created: 0, updated: 0 };
}

/** One component of a preset (for "reset this component"). */
export const presetComponent = <K extends Component>(presetId: string, k: K): SkinDef[K] => presetDef(presetId)[k];

// ---------- Sanitising (imports, storage, anything untrusted) ----------

type R = Record<string, unknown>;
const rec = (v: unknown): R => (v && typeof v === "object" && !Array.isArray(v) ? (v as R) : {});
const numIn = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : d);
const ASSET = /^[a-z]+-[a-z0-9]{1,24}$/i;
const asset = (v: unknown) => (typeof v === "string" && ASSET.test(v) ? v : null);
const four = <T>(v: unknown, f: (x: unknown, i: number) => T): Four<T> => {
  const a = Array.isArray(v) ? v : [];
  return [f(a[0], 0), f(a[1], 1), f(a[2], 2), f(a[3], 3)];
};
export const isSoundRef = (v: unknown): v is SoundRef => v === "none" || (BUILTIN_SOUNDS as readonly unknown[]).includes(v) || (typeof v === "string" && v.startsWith("asset:") && ASSET.test(v.slice(6)));
const sound = (v: unknown, d: SoundRef) => (isSoundRef(v) ? v : d);
const SHAPE_IDS = SHAPES.map((s) => s.id);

export function sanitizeSkin(raw: unknown, fallbackId = "u:imported"): SkinDef {
  const r = rec(raw);
  const base = presetDef(oneOf(r["preset"], SKIN_PRESETS.map((p) => p.id), "custom"));
  const n = rec(r["note"]), bn = base.note;
  const rc = rec(r["receptor"]), br = base.receptor;
  const h = rec(r["hold"]), bh = base.hold;
  const hi = rec(r["hit"]), bhi = base.hit;
  const c = rec(r["colors"]), bc = base.colors;
  const s = rec(r["sound"]), bs = base.sound;
  const sv = rec(s["vol"]);
  const j = c["judge"] === null || c["judge"] === undefined ? null : rec(c["judge"]);
  const name = typeof r["name"] === "string" && r["name"].trim() ? r["name"].trim().slice(0, 40) : base.name;
  const id = typeof r["id"] === "string" && /^[up]:[a-z0-9-]{1,40}$/i.test(r["id"]) ? r["id"] : fallbackId;
  return {
    v: 1,
    id,
    name,
    preset: base.preset,
    fav: bool(r["fav"], false),
    created: numIn(r["created"], 0, 1e14, 0),
    updated: numIn(r["updated"], 0, 1e14, 0),
    note: {
      shape: oneOf(n["shape"], SHAPE_IDS, bn.shape),
      fill: oneOf(n["fill"], ["solid", "gradient", "hollow", "glass", "split"] as const, bn.fill),
      aspect: numIn(n["aspect"], 0.12, 1.2, bn.aspect),
      width: numIn(n["width"], 0.4, 1, bn.width),
      outline: numIn(n["outline"], 0, 6, bn.outline),
      outlineColor: oneOf(n["outlineColor"], ["dark", "light", "lane", "none"] as const, bn.outlineColor),
      opacity: numIn(n["opacity"], 0.2, 1, bn.opacity),
      glow: numIn(n["glow"], 0, 1.5, bn.glow),
      shadow: numIn(n["shadow"], 0, 1, bn.shadow),
      highlight: bool(n["highlight"], bn.highlight),
      images: four(n["images"], asset),
      tint: bool(n["tint"], bn.tint),
    },
    receptor: {
      shape: oneOf(rc["shape"], ["same", ...SHAPE_IDS] as const, br.shape),
      style: oneOf(rc["style"], ["outline", "filled", "ghost", "solid"] as const, br.style),
      opacity: numIn(rc["opacity"], 0.1, 1, br.opacity),
      outline: numIn(rc["outline"], 0, 6, br.outline),
      size: numIn(rc["size"], 0.6, 1.3, br.size),
      pressScale: numIn(rc["pressScale"], 0.7, 1.2, br.pressScale),
      glow: numIn(rc["glow"], 0, 1.5, br.glow),
      images: four(rc["images"], asset),
    },
    hold: {
      width: numIn(h["width"], 0.15, 1, bh.width),
      round: bool(h["round"], bh.round),
      rails: bool(h["rails"], bh.rails),
      cap: oneOf(h["cap"], ["shape", "bar", "none"] as const, bh.cap),
    },
    hit: {
      burst: oneOf(hi["burst"], ["ring", "flash", "shape", "star", "none"] as const, bhi.burst),
      particles: oneOf(hi["particles"], ["square", "dot", "spark", "shard", "none"] as const, bhi.particles),
      size: numIn(hi["size"], 0.5, 2, bhi.size),
      durationMs: numIn(hi["durationMs"], 100, 600, bhi.durationMs),
      laneFlash: numIn(hi["laneFlash"], 0, 1, bhi.laneFlash),
      missWash: numIn(hi["missWash"], 0, 1, bhi.missWash),
      miss: oneOf(hi["miss"], ["cross", "fade", "drop"] as const, bhi.miss),
    },
    colors: {
      mode: oneOf(c["mode"], ["theme", "custom"] as const, bc.mode),
      lanes: four(c["lanes"], (x, i) => hex(x, bc.lanes[i]!)),
      judge: j ? { perfect: hex(j["perfect"], "#ffe066"), great: hex(j["great"], "#6cf0c2"), good: hex(j["good"], "#6ab8ff"), miss: hex(j["miss"], "#ff5c7a") } : null,
    },
    sound: {
      enabled: bool(s["enabled"], bs.enabled),
      volume: numIn(s["volume"], 0, 1, bs.volume),
      hit: sound(s["hit"], bs.hit),
      perLane: bool(s["perLane"], bs.perLane),
      lanes: four(s["lanes"], (x, i) => sound(x, bs.lanes[i]!)),
      holdEnd: sound(s["holdEnd"], bs.holdEnd),
      miss: sound(s["miss"], bs.miss),
      milestone: sound(s["milestone"], bs.milestone),
      milestoneEvery: [0, 25, 50, 100, 200].includes(s["milestoneEvery"] as number) ? (s["milestoneEvery"] as number) : bs.milestoneEvery,
      pitch: numIn(s["pitch"], 0.5, 2, bs.pitch),
      variation: numIn(s["variation"], 0, 0.2, bs.variation),
      vol: { hit: numIn(sv["hit"], 0, 1, bs.vol.hit), holdEnd: numIn(sv["holdEnd"], 0, 1, bs.vol.holdEnd), miss: numIn(sv["miss"], 0, 1, bs.vol.miss), milestone: numIn(sv["milestone"], 0, 1, bs.vol.milestone) },
    },
  };
}

/** Asset ids a skin refers to (images and imported sounds). */
export function skinAssets(d: SkinDef): string[] {
  const ids = new Set<string>();
  for (const x of [...d.note.images, ...d.receptor.images]) if (x) ids.add(x);
  for (const sref of [d.sound.hit, ...d.sound.lanes, d.sound.holdEnd, d.sound.miss, d.sound.milestone]) if (sref.startsWith("asset:")) ids.add(sref.slice(6));
  return [...ids];
}
