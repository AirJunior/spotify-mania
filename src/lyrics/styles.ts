// Lyric styles: each style is a full set of typography, layout and motion
// parameters that the renderer and CSS read (not a colour preset). "custom"
// is your own set; editing any parameter of a built-in style starts a custom
// copy of it. Saved styles ("My styles") live in localStorage. Pure.

export type LyricFont = "display" | "ui" | "mono" | "serif";
export type LineLayout = "list" | "focus" | "float" | "curve";
export type WordAnim = "fill" | "glow" | "lift" | "reveal" | "wave" | "none";
export type LineAnim = "slide" | "zoom" | "fade" | "rise";
export type Decor = "none" | "scanlines" | "grain" | "grid";

export interface LyricStyle {
  font: LyricFont;
  weight: number;
  /** Text size multiplier. */
  size: number;
  align: "left" | "center" | "right";
  upper: boolean;
  /** Letter spacing (em). */
  tracking: number;
  /** Extra word spacing (em). */
  wordGap: number;
  /** Space between lines (multiplier). */
  lineGap: number;
  /** Lyrics column width (share of the space). */
  width: number;
  /** Lines shown on each side of the current one. */
  visible: number;
  layout: LineLayout;
  word: WordAnim;
  line: LineAnim;
  /** Size of the current line relative to others. */
  scale: number;
  /** Blur of lines away from the current one (px at the furthest). */
  blur: number;
  /** How quickly lines fade with distance (0 = all equally visible). */
  depth: number;
  glow: number;
  /** Text outline (px). */
  outline: number;
  shadow: number;
  /** Motion speed (spring stiffness multiplier). */
  speed: number;
  /** Letter-by-letter animation on long held words. */
  letters: boolean;
  decor: Decor;
  /** Colour overrides (null = automatic: highlight / theme text). */
  colors: { active: string | null; upcoming: string | null; past: string | null; translation: string | null; roman: string | null };
}

export type StyleId = "cinematic" | "karaoke" | "minimal" | "neon" | "typewriter" | "floating" | "wave" | "retro" | "custom";

const C0 = { active: null, upcoming: null, past: null, translation: null, roman: null };
const BASE: LyricStyle = { font: "display", weight: 800, size: 1, align: "left", upper: false, tracking: -0.01, wordGap: 0, lineGap: 1, width: 0.82, visible: 6, layout: "list", word: "fill", line: "slide", scale: 1.04, blur: 1.5, depth: 0.55, glow: 0.2, outline: 0, shadow: 0.25, speed: 1, letters: true, decor: "none", colors: C0 };

export const STYLES: { id: Exclude<StyleId, "custom">; name: string; hint: string; p: LyricStyle }[] = [
  { id: "cinematic", name: "Cinematic", hint: "Huge centred type, deep blur and slow, weighty motion.", p: { ...BASE, size: 1.45, align: "center", tracking: -0.02, lineGap: 1.15, width: 0.9, visible: 2, layout: "focus", word: "fill", line: "zoom", scale: 1.08, blur: 5, depth: 0.8, glow: 0.35, shadow: 0.5, speed: 0.7, letters: true, decor: "grain" } },
  { id: "karaoke", name: "Karaoke", hint: "Clear word-by-word fill, every line readable.", p: { ...BASE, size: 1.05, visible: 8, word: "fill", line: "slide", scale: 1.02, blur: 0.6, depth: 0.45, glow: 0.15, speed: 1.1 } },
  { id: "minimal", name: "Minimal", hint: "Light type, no blur or glow, restrained motion.", p: { ...BASE, font: "ui", weight: 600, size: 0.85, lineGap: 1.25, width: 0.7, visible: 7, word: "fill", line: "fade", scale: 1, blur: 0, depth: 0.35, glow: 0, shadow: 0, speed: 1.25, letters: false } },
  { id: "neon", name: "Neon", hint: "Glowing words that light up as they're sung.", p: { ...BASE, weight: 800, size: 1.15, align: "center", tracking: 0.01, visible: 4, word: "glow", line: "zoom", scale: 1.06, blur: 2, depth: 0.7, glow: 1, outline: 0, shadow: 0, speed: 1, decor: "grid" } },
  { id: "typewriter", name: "Typewriter", hint: "Mono type; words appear as they're sung.", p: { ...BASE, font: "mono", weight: 600, size: 0.95, tracking: 0, wordGap: 0.05, lineGap: 1.2, width: 0.75, visible: 5, word: "reveal", line: "rise", scale: 1, blur: 0.5, depth: 0.6, glow: 0, shadow: 0.2, speed: 1.3, letters: false } },
  { id: "floating", name: "Floating", hint: "Lines drift around the current one with depth.", p: { ...BASE, size: 1.15, align: "center", visible: 4, layout: "float", word: "lift", line: "zoom", scale: 1.1, blur: 3, depth: 0.65, glow: 0.3, shadow: 0.35, speed: 0.8 } },
  { id: "wave", name: "Wave", hint: "Lines bend along a curve; sung words ripple.", p: { ...BASE, size: 1.1, align: "center", visible: 5, layout: "curve", word: "wave", line: "slide", scale: 1.06, blur: 2, depth: 0.6, glow: 0.25, speed: 0.9 } },
  { id: "retro", name: "Retro", hint: "Upper-case serif on scanlines, with a hard shadow.", p: { ...BASE, font: "serif", weight: 700, size: 1.05, upper: true, tracking: 0.06, wordGap: 0.08, lineGap: 1.2, visible: 5, word: "fill", line: "rise", scale: 1.03, blur: 0, depth: 0.5, glow: 0, outline: 1, shadow: 1, speed: 1.4, letters: false, decor: "scanlines" } },
];
export const STYLE_IDS = [...STYLES.map((s) => s.id), "custom"] as StyleId[];
export const DEFAULT_STYLE: StyleId = "karaoke";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const styleParams = (id: StyleId, custom: LyricStyle): LyricStyle => (id === "custom" ? custom : clone(STYLES.find((s) => s.id === id)?.p ?? BASE));
export const defaultCustom = (): LyricStyle => clone(STYLES.find((s) => s.id === DEFAULT_STYLE)!.p);

// ---------- Sanitising ----------
type R = Record<string, unknown>;
const rec = (v: unknown): R => (v && typeof v === "object" && !Array.isArray(v) ? (v as R) : {});
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const one = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const hexOrNull = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

export const STYLE_LIMITS = {
  weight: [400, 900], size: [0.6, 2], tracking: [-0.05, 0.2], wordGap: [0, 0.6], lineGap: [0.6, 2.5], width: [0.4, 1], visible: [1, 12], scale: [1, 1.3], blur: [0, 8], depth: [0, 1], glow: [0, 1], outline: [0, 3], shadow: [0, 1], speed: [0.4, 2],
} as const;

export function sanitizeStyle(raw: unknown, fallback: LyricStyle = defaultCustom()): LyricStyle {
  const r = rec(raw);
  const c = rec(r["colors"]);
  const L = STYLE_LIMITS;
  return {
    font: one(r["font"], ["display", "ui", "mono", "serif"] as const, fallback.font),
    weight: Math.round(num(r["weight"], L.weight[0], L.weight[1], fallback.weight) / 100) * 100,
    size: num(r["size"], L.size[0], L.size[1], fallback.size),
    align: one(r["align"], ["left", "center", "right"] as const, fallback.align),
    upper: typeof r["upper"] === "boolean" ? r["upper"] : fallback.upper,
    tracking: num(r["tracking"], L.tracking[0], L.tracking[1], fallback.tracking),
    wordGap: num(r["wordGap"], L.wordGap[0], L.wordGap[1], fallback.wordGap),
    lineGap: num(r["lineGap"], L.lineGap[0], L.lineGap[1], fallback.lineGap),
    width: num(r["width"], L.width[0], L.width[1], fallback.width),
    visible: Math.round(num(r["visible"], L.visible[0], L.visible[1], fallback.visible)),
    layout: one(r["layout"], ["list", "focus", "float", "curve"] as const, fallback.layout),
    word: one(r["word"], ["fill", "glow", "lift", "reveal", "wave", "none"] as const, fallback.word),
    line: one(r["line"], ["slide", "zoom", "fade", "rise"] as const, fallback.line),
    scale: num(r["scale"], L.scale[0], L.scale[1], fallback.scale),
    blur: num(r["blur"], L.blur[0], L.blur[1], fallback.blur),
    depth: num(r["depth"], L.depth[0], L.depth[1], fallback.depth),
    glow: num(r["glow"], L.glow[0], L.glow[1], fallback.glow),
    outline: num(r["outline"], L.outline[0], L.outline[1], fallback.outline),
    shadow: num(r["shadow"], L.shadow[0], L.shadow[1], fallback.shadow),
    speed: num(r["speed"], L.speed[0], L.speed[1], fallback.speed),
    letters: typeof r["letters"] === "boolean" ? r["letters"] : fallback.letters,
    decor: one(r["decor"], ["none", "scanlines", "grain", "grid"] as const, fallback.decor),
    colors: { active: hexOrNull(c["active"]), upcoming: hexOrNull(c["upcoming"]), past: hexOrNull(c["past"]), translation: hexOrNull(c["translation"]), roman: hexOrNull(c["roman"]) },
  };
}

// ---------- My styles ----------
const KEY = "spotify-mania:lyric-styles";
export interface SavedStyle {
  id: string;
  name: string;
  p: LyricStyle;
}
const kv = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
export function listStyles(): SavedStyle[] {
  try {
    const raw = JSON.parse(kv()?.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((x) => rec(x))
      .filter((x) => typeof x["id"] === "string" && typeof x["name"] === "string")
      .map((x) => ({ id: String(x["id"]).slice(0, 40), name: String(x["name"]).slice(0, 40), p: sanitizeStyle(x["p"]) }));
  } catch {
    return [];
  }
}
const saveAll = (list: SavedStyle[]) => {
  try {
    kv()?.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full: kept until reload */
  }
};
export function saveStyle(name: string, p: LyricStyle): SavedStyle {
  const n = name.trim().slice(0, 40);
  if (!n) throw new Error("A style needs a name.");
  const list = listStyles();
  const s: SavedStyle = { id: `s${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, name: n, p: sanitizeStyle(p) };
  saveAll([...list, s]);
  return s;
}
export function renameStyle(id: string, name: string): void {
  const n = name.trim().slice(0, 40);
  if (!n) throw new Error("A style needs a name.");
  saveAll(listStyles().map((s) => (s.id === id ? { ...s, name: n } : s)));
}
export function duplicateStyle(id: string): SavedStyle | null {
  const s = listStyles().find((x) => x.id === id);
  return s ? saveStyle(`${s.name} copy`, s.p) : null;
}
export function deleteStyle(id: string): void {
  saveAll(listStyles().filter((s) => s.id !== id));
}
