// The look: every visual choice of spotify!mania in one versioned, validated
// configuration (colour tokens, typography, interface, backgrounds), with a
// global layer and optional per-screen overrides.
//
// Colour tokens are either a fixed colour or LINKED to another token (with a
// lightness shift and alpha), so e.g. "selected" follows the accent unless
// the user unlinks it. Screens (menus, song select, gameplay, results, boot)
// inherit the global layer unless they switch inheritance off; then only the
// properties they set differ.
//
// Output is one generated stylesheet (custom properties + a few rules), so
// changes apply instantly and cost nothing per frame.

import { adjust, parseColor, toHex, type Rgba } from "./color.ts";

// ---------- Tokens ----------

export type TokenId =
  | "bg" | "bg2" | "surface" | "surface2" | "sidebar"
  | "accent" | "accentDeep" | "accent2" | "accent3" | "highlight"
  | "text" | "muted" | "onAccent"
  | "border" | "divider"
  | "hover" | "selected" | "active" | "disabled"
  | "success" | "warning" | "error"
  | "lane1" | "lane2" | "lane3" | "lane4" | "judgeLine" | "perfect" | "great" | "good" | "miss";

export type TokenValue = string | { link: TokenId; l?: number; a?: number };

export interface TokenDef {
  id: TokenId;
  label: string;
  group: "Backgrounds" | "Accents" | "Text" | "Lines" | "States" | "Status" | "Gameplay";
  /** CSS custom properties that carry it. */
  vars: string[];
  hint: string;
}

export const TOKENS: readonly TokenDef[] = [
  { id: "bg", label: "Main background", group: "Backgrounds", vars: ["--sm-bg"], hint: "Page background behind everything." },
  { id: "bg2", label: "Secondary background", group: "Backgrounds", vars: ["--sm-bg-2"], hint: "Player bar and sticky headers." },
  { id: "surface", label: "Surface", group: "Backgrounds", vars: ["--sm-surface"], hint: "Rows, inputs and panels." },
  { id: "surface2", label: "Raised surface", group: "Backgrounds", vars: ["--sm-surface-2"], hint: "Raised panels, selected wheel row." },
  { id: "sidebar", label: "Sidebar", group: "Backgrounds", vars: ["--sm-sidebar"], hint: "The navigation rail." },
  { id: "accent", label: "Primary accent", group: "Accents", vars: ["--sm-accent"], hint: "Play buttons, active navigation, highlights." },
  { id: "accentDeep", label: "Accent shadow", group: "Accents", vars: ["--sm-accent-deep"], hint: "The hard shadow under accent buttons." },
  { id: "accent2", label: "Secondary accent", group: "Accents", vars: ["--sm-accent-2"], hint: "Labels, tags, glows, the logo's second colour." },
  { id: "accent3", label: "Tertiary accent", group: "Accents", vars: ["--sm-accent-3"], hint: "Chart counts, generated-chart tags, Beginner difficulty." },
  { id: "highlight", label: "Highlight", group: "Accents", vars: ["--sm-highlight"], hint: "Bright highlights: album-art frame, focus details." },
  { id: "text", label: "Text", group: "Text", vars: ["--sm-text"], hint: "Main text." },
  { id: "muted", label: "Muted text", group: "Text", vars: ["--sm-muted"], hint: "Secondary text and inactive navigation." },
  { id: "onAccent", label: "Text on accent", group: "Text", vars: ["--sm-on-accent"], hint: "Text on accent-coloured buttons." },
  { id: "border", label: "Borders", group: "Lines", vars: ["--sm-border"], hint: "Button and input outlines." },
  { id: "divider", label: "Dividers", group: "Lines", vars: ["--sm-line"], hint: "Separator lines." },
  { id: "hover", label: "Hover", group: "States", vars: ["--sm-hover"], hint: "Background of hovered rows and items." },
  { id: "selected", label: "Selected", group: "States", vars: ["--sm-selected"], hint: "Selected library item and current navigation item." },
  { id: "active", label: "Active", group: "States", vars: ["--sm-active"], hint: "Pressed toggles, chosen tabs and options." },
  { id: "disabled", label: "Disabled", group: "States", vars: ["--sm-disabled"], hint: "Text of disabled buttons." },
  { id: "success", label: "Success", group: "Status", vars: ["--sm-ok"], hint: "OK states in diagnostics, good grades." },
  { id: "warning", label: "Warning", group: "Status", vars: ["--sm-warn"], hint: "Warnings." },
  { id: "error", label: "Error", group: "Status", vars: ["--sm-fail"], hint: "Errors, misses in lists." },
  { id: "lane1", label: "Lane 1", group: "Gameplay", vars: ["--sm-lane-1"], hint: "Notes and receptors in lane 1." },
  { id: "lane2", label: "Lane 2", group: "Gameplay", vars: ["--sm-lane-2"], hint: "Notes and receptors in lane 2." },
  { id: "lane3", label: "Lane 3", group: "Gameplay", vars: ["--sm-lane-3"], hint: "Notes and receptors in lane 3." },
  { id: "lane4", label: "Lane 4", group: "Gameplay", vars: ["--sm-lane-4"], hint: "Notes and receptors in lane 4." },
  { id: "judgeLine", label: "Hit line", group: "Gameplay", vars: ["--sm-judge-line"], hint: "The line notes are hit on." },
  { id: "perfect", label: "Perfect", group: "Gameplay", vars: ["--sm-j-perfect"], hint: "Perfect judgement and hit effect." },
  { id: "great", label: "Great", group: "Gameplay", vars: ["--sm-j-great"], hint: "Great judgement and hit effect." },
  { id: "good", label: "Good", group: "Gameplay", vars: ["--sm-j-good"], hint: "Good judgement and hit effect." },
  { id: "miss", label: "Miss", group: "Gameplay", vars: ["--sm-j-miss"], hint: "Miss judgement and miss effect." },
];
export const TOKEN_IDS = TOKENS.map((t) => t.id);

// ---------- Typography, interface, backgrounds ----------

/** Font choices: Baloo 2 and Rubik (loaded by the app from Google Fonts) and fonts installed with Windows. The studio never downloads fonts itself. */
export const FONT_CHOICES = ["Baloo 2", "Rubik", "system-ui", "Segoe UI", "Bahnschrift", "Trebuchet MS", "Verdana", "Arial", "Georgia", "Consolas", "Impact"] as const;

export interface TypeLook {
  ui: string;
  display: string;
  play: string;
  score: string;
  /** Weight of judgement / combo / score text. */
  playWeight: 600 | 700 | 800;
  /** Letter spacing of titles (em). */
  tracking: number;
}

export interface UiLook {
  /** Corner radius multiplier (0 = square). */
  radius: number;
  density: "compact" | "normal" | "comfy";
  /** Button / input border width (px). */
  border: number;
  shadows: "hard" | "soft" | "none";
  /** Blur of artwork backgrounds (px). */
  blur: number;
  motion: "full" | "calm" | "none";
  navStyle: "bar" | "fill" | "underline";
  navIcons: boolean;
  artShape: "square" | "rounded" | "circle";
  /** Opacity of the sidebar and player bar over custom backgrounds. */
  panelOpacity: number;
  /** Opacity of covers and playlist images everywhere (lists, tiles, headers, wheel, player bar). */
  artOpacity: number;
}

export type BgKind = "theme" | "solid" | "gradient" | "image" | "album" | "animated";
export interface BgLook {
  kind: BgKind;
  color: string;
  color2: string;
  angle: number;
  /** Local image id (stored on this device only). */
  imageId: string | null;
  animated: "aurora" | "grid" | "stars";
  blur: number;
  dim: number;
  parallax: boolean;
  particles: boolean;
  /** Pulses with the music (Spotify beat analysis). */
  reactive: boolean;
}

export interface LookLayer {
  tokens: Partial<Record<TokenId, TokenValue>>;
  type: Partial<TypeLook>;
  bg: Partial<BgLook>;
}

export type ScreenId = "menus" | "select" | "gameplay" | "results" | "boot";
export const SCREENS: { id: ScreenId; label: string }[] = [
  { id: "menus", label: "Menus" },
  { id: "select", label: "Song select" },
  { id: "gameplay", label: "Gameplay" },
  { id: "results", label: "Results" },
  { id: "boot", label: "Startup screen" },
];
export type Scope = "global" | ScreenId;

export interface Look {
  version: 1;
  /** Built-in theme this look started from (for "reset to theme"). */
  base: string;
  global: { tokens: Record<TokenId, TokenValue>; type: TypeLook; bg: BgLook };
  ui: UiLook;
  /** Per-screen overrides; absent or inherit=true means "use global". */
  screens: Partial<Record<ScreenId, LookLayer & { inherit: boolean }>>;
}

const L = (link: TokenId, l = 0, a = 1): TokenValue => ({ link, ...(l ? { l } : {}), ...(a !== 1 ? { a } : {}) });

export const DEFAULT_TOKENS: Record<TokenId, TokenValue> = {
  bg: "#0f0c1f",
  bg2: L("bg", -0.03),
  surface: "#17132b",
  surface2: "#211b3b",
  sidebar: L("bg", -0.03),
  accent: "#ffb43d",
  accentDeep: L("accent", -0.28),
  accent2: "#ff4fa3",
  accent3: "#9d7bff",
  highlight: "#fff1c9",
  text: "#f4efff",
  muted: "#a59fc0",
  onAccent: "#2b1700",
  border: L("text", 0, 0.12),
  divider: L("text", 0, 0.08),
  hover: L("text", 0, 0.05),
  selected: L("accent", 0, 0.14),
  active: L("accent"),
  disabled: L("muted", 0, 0.5),
  success: "#7dffb2",
  warning: L("accent"),
  error: "#ff5c7a",
  lane1: L("accent"),
  lane2: L("accent2"),
  lane3: L("lane2"),
  lane4: L("lane1"),
  judgeLine: L("highlight", 0, 0.95),
  perfect: L("highlight"),
  great: L("success"),
  good: "#7ec8ff",
  miss: L("error"),
};

export const DEFAULT_TYPE: TypeLook = { ui: "Rubik", display: "Baloo 2", play: "Baloo 2", score: "Baloo 2", playWeight: 800, tracking: -0.01 };
export const DEFAULT_UI: UiLook = { radius: 1, density: "normal", border: 2, shadows: "hard", blur: 50, motion: "full", navStyle: "bar", navIcons: true, artShape: "rounded", panelOpacity: 1, artOpacity: 1 };
export const DEFAULT_BG: BgLook = { kind: "theme", color: "#0f0c1f", color2: "#3a1650", angle: 160, imageId: null, animated: "aurora", blur: 0, dim: 0.35, parallax: false, particles: false, reactive: false };

/** Built-in themes: overrides on top of the default look. */
export const BUILTIN_THEMES: { id: string; name: string; category: string; tokens: Partial<Record<TokenId, TokenValue>>; ui?: Partial<UiLook>; type?: Partial<TypeLook> }[] = [
  { id: "marquee", name: "Arcade Marquee", category: "Dark", tokens: {} },
  { id: "midnight", name: "Midnight", category: "Dark", tokens: { bg: "#0a0f1a", surface: "#111a2b", surface2: "#18243a", text: "#e9f1ff", muted: "#8ea0bf", accent: "#5ee0ff", accent2: "#9d7bff", accent3: "#7dffb2", onAccent: "#04212a", highlight: "#e6fbff" } },
  { id: "contrast", name: "High Contrast", category: "Accessible", tokens: { bg: "#000000", surface: "#111111", surface2: "#1d1d1d", text: "#ffffff", muted: "#c4c4c4", accent: "#ffe14d", accent2: "#ffffff", accent3: "#7ec8ff", onAccent: "#1a1500", highlight: "#ffffff", border: L("text", 0, 0.4), divider: L("text", 0, 0.25) } },
  { id: "sunset", name: "Sunset Synth", category: "Colourful", tokens: { bg: "#140a1e", surface: "#1f1030", surface2: "#2a1640", text: "#fff0f6", muted: "#c29bb8", accent: "#ff7a45", accent2: "#ff3d9a", accent3: "#ffd166", onAccent: "#2a0c00" } },
  { id: "graphite", name: "Graphite", category: "Minimal", tokens: { bg: "#111214", surface: "#18191c", surface2: "#222327", text: "#f2f2f2", muted: "#9a9ca3", accent: "#ff9f1c", accent2: "#e4e4e7", accent3: "#8ab4f8", onAccent: "#221300" }, ui: { radius: 0.4, navStyle: "underline", shadows: "none" } },
  { id: "rainbow", name: "Arcade Rainbow", category: "Colourful", tokens: { lane1: "#ff5c7a", lane2: "#ffb43d", lane3: "#7dffb2", lane4: "#7ec8ff" } },
];

export function themeLook(id: string): Look {
  const t = BUILTIN_THEMES.find((x) => x.id === id) ?? BUILTIN_THEMES[0]!;
  const tokens = { ...DEFAULT_TOKENS, ...t.tokens };
  return {
    version: 1,
    base: t.id,
    global: { tokens, type: { ...DEFAULT_TYPE, ...t.type }, bg: { ...DEFAULT_BG, color: typeof tokens.bg === "string" ? tokens.bg : DEFAULT_BG.color } },
    ui: { ...DEFAULT_UI, ...t.ui },
    screens: {},
  };
}

export const DEFAULT_LOOK: Look = themeLook("marquee");

// ---------- Validation (untrusted input: storage, imports) ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const FONT_RE = /^[A-Za-z0-9 ._-]{1,40}$/;
const font = (v: unknown, d: string) => (typeof v === "string" && FONT_RE.test(v.trim()) ? v.trim() : d);
const hexOrNull = (v: unknown) => (typeof v === "string" ? parseColor(v) : null);

export function sanitizeToken(v: unknown): TokenValue | null {
  if (typeof v === "string") {
    const c = hexOrNull(v);
    return c ? toHex(c) : null;
  }
  if (isObj(v) && TOKEN_IDS.includes(v["link"] as TokenId)) {
    const out: { link: TokenId; l?: number; a?: number } = { link: v["link"] as TokenId };
    const l = num(v["l"], -1, 1, 0);
    const a = num(v["a"], 0, 1, 1);
    if (l) out.l = Math.round(l * 1000) / 1000;
    if (a !== 1) out.a = Math.round(a * 1000) / 1000;
    return out;
  }
  return null;
}

function sanitizeTokens(raw: unknown, partial: boolean): Partial<Record<TokenId, TokenValue>> {
  const out: Partial<Record<TokenId, TokenValue>> = {};
  const r = isObj(raw) ? raw : {};
  for (const id of TOKEN_IDS) {
    const v = sanitizeToken(r[id]);
    if (v) out[id] = v;
    else if (!partial) out[id] = DEFAULT_TOKENS[id];
  }
  return out;
}

function sanitizeType(raw: unknown, d: TypeLook, partial: boolean): Partial<TypeLook> {
  const r = isObj(raw) ? raw : {};
  const full: TypeLook = {
    ui: font(r["ui"], d.ui),
    display: font(r["display"], d.display),
    play: font(r["play"], d.play),
    score: font(r["score"], d.score),
    playWeight: r["playWeight"] === 600 || r["playWeight"] === 700 || r["playWeight"] === 800 ? r["playWeight"] : d.playWeight,
    tracking: num(r["tracking"], -0.06, 0.2, d.tracking),
  };
  return partial ? Object.fromEntries(Object.entries(full).filter(([k]) => k in r)) : full;
}

function sanitizeBg(raw: unknown, d: BgLook, partial: boolean): Partial<BgLook> {
  const r = isObj(raw) ? raw : {};
  const c1 = hexOrNull(r["color"]);
  const c2 = hexOrNull(r["color2"]);
  const full: BgLook = {
    kind: pick(r["kind"] as BgKind, ["theme", "solid", "gradient", "image", "album", "animated"] as const, d.kind),
    color: c1 ? toHex(c1) : d.color,
    color2: c2 ? toHex(c2) : d.color2,
    angle: num(r["angle"], 0, 360, d.angle),
    imageId: typeof r["imageId"] === "string" && /^[a-z0-9-]{1,40}$/.test(r["imageId"]) ? r["imageId"] : null,
    animated: pick(r["animated"] as BgLook["animated"], ["aurora", "grid", "stars"] as const, d.animated),
    blur: num(r["blur"], 0, 60, d.blur),
    dim: num(r["dim"], 0, 0.9, d.dim),
    parallax: bool(r["parallax"], d.parallax),
    particles: bool(r["particles"], d.particles),
    reactive: bool(r["reactive"], d.reactive),
  };
  return partial ? Object.fromEntries(Object.entries(full).filter(([k]) => k in r)) : full;
}

export function sanitizeLook(raw: unknown): Look {
  const r = isObj(raw) ? raw : {};
  const g = isObj(r["global"]) ? r["global"] : {};
  const base = typeof r["base"] === "string" && BUILTIN_THEMES.some((t) => t.id === r["base"]) ? (r["base"] as string) : "marquee";
  const u = isObj(r["ui"]) ? r["ui"] : {};
  const screens: Look["screens"] = {};
  const rs = isObj(r["screens"]) ? r["screens"] : {};
  for (const { id } of SCREENS) {
    const s = rs[id];
    if (!isObj(s)) continue;
    screens[id] = {
      inherit: bool(s["inherit"], true),
      tokens: sanitizeTokens(s["tokens"], true),
      type: sanitizeType(s["type"], DEFAULT_TYPE, true),
      bg: sanitizeBg(s["bg"], DEFAULT_BG, true),
    };
  }
  return {
    version: 1,
    base,
    global: {
      tokens: sanitizeTokens(g["tokens"], false) as Record<TokenId, TokenValue>,
      type: sanitizeType(g["type"], DEFAULT_TYPE, false) as TypeLook,
      bg: sanitizeBg(g["bg"], DEFAULT_BG, false) as BgLook,
    },
    ui: {
      radius: num(u["radius"], 0, 2.5, DEFAULT_UI.radius),
      density: pick(u["density"] as UiLook["density"], ["compact", "normal", "comfy"] as const, DEFAULT_UI.density),
      border: num(u["border"], 0, 4, DEFAULT_UI.border),
      shadows: pick(u["shadows"] as UiLook["shadows"], ["hard", "soft", "none"] as const, DEFAULT_UI.shadows),
      blur: num(u["blur"], 0, 100, DEFAULT_UI.blur),
      motion: pick(u["motion"] as UiLook["motion"], ["full", "calm", "none"] as const, DEFAULT_UI.motion),
      navStyle: pick(u["navStyle"] as UiLook["navStyle"], ["bar", "fill", "underline"] as const, DEFAULT_UI.navStyle),
      navIcons: bool(u["navIcons"], DEFAULT_UI.navIcons),
      artShape: pick(u["artShape"] as UiLook["artShape"], ["square", "rounded", "circle"] as const, DEFAULT_UI.artShape),
      panelOpacity: num(u["panelOpacity"], 0.4, 1, DEFAULT_UI.panelOpacity),
      artOpacity: num(u["artOpacity"], 0.1, 1, DEFAULT_UI.artOpacity),
    },
    screens,
  };
}

// ---------- Resolution ----------

/** Effective (merged) layer for a scope: global, plus the screen's overrides when it doesn't inherit. */
export function layerFor(look: Look, scope: Scope): { tokens: Record<TokenId, TokenValue>; type: TypeLook; bg: BgLook; overridden: boolean } {
  const g = look.global;
  const s = scope === "global" ? undefined : look.screens[scope];
  if (!s || s.inherit) return { tokens: g.tokens, type: g.type, bg: g.bg, overridden: false };
  return { tokens: { ...g.tokens, ...s.tokens }, type: { ...g.type, ...s.type }, bg: { ...g.bg, ...s.bg }, overridden: true };
}

/** Resolves links to concrete colours (cycles fall back to the default theme's value). */
export function resolveTokens(tokens: Record<TokenId, TokenValue>): Record<TokenId, Rgba> {
  const out = {} as Record<TokenId, Rgba>;
  const visit = (id: TokenId, depth: number): Rgba => {
    if (out[id]) return out[id];
    const v = tokens[id] ?? DEFAULT_TOKENS[id];
    let c: Rgba | null;
    if (typeof v === "string") c = parseColor(v);
    else if (depth > 12) c = parseColor("#ff00ff");
    else c = adjust(visit(v.link, depth + 1), v.l ?? 0, v.a ?? 1);
    out[id] = c ?? [255, 0, 255, 1];
    return out[id];
  };
  for (const id of TOKEN_IDS) visit(id, 0);
  return out;
}

export function resolvedHex(look: Look, scope: Scope): Record<TokenId, string> {
  const r = resolveTokens(layerFor(look, scope).tokens);
  return Object.fromEntries(TOKEN_IDS.map((id) => [id, toHex(r[id])])) as Record<TokenId, string>;
}

/** CSS font stack for a chosen family. */
export const fontStack = (f: string) => (f === "system-ui" ? "system-ui, sans-serif" : `"${f}", "Rubik", system-ui, sans-serif`);

// ---------- Stylesheet ----------

const SELECTORS: Record<Scope, string> = {
  global: "html .smania-root, html .sm-studio-preview",
  menus: "html .sm-shell .sm-rail, html .sm-shell .sm-page, html .sm-shell .sm-player, html .sm-studio-preview[data-mode=\"client\"]",
  select: "html .smania-select, html .sm-studio-preview[data-mode=\"select\"]",
  gameplay: "html .smania-game, html .sm-studio-preview[data-mode=\"gameplay\"]",
  results: "html .smania-results, html .sm-studio-preview[data-mode=\"results\"]",
  boot: "html .smania-boot, html .sm-studio-preview[data-mode=\"boot\"]",
};

function scopeVars(look: Look, scope: Scope): string {
  const layer = layerFor(look, scope);
  const c = resolveTokens(layer.tokens);
  const lines: string[] = [];
  for (const t of TOKENS) for (const v of t.vars) lines.push(`${v}:${toHex(c[t.id])}`);
  const ty = layer.type;
  lines.push(`--sm-ui:${fontStack(ty.ui)}`, `--sm-display:${fontStack(ty.display)}`, `--sm-font-play:${fontStack(ty.play)}`, `--sm-font-score:${fontStack(ty.score)}`, `--sm-play-weight:${ty.playWeight}`, `--sm-tracking:${ty.tracking}em`);
  // Startup screen variables (boot-screen.ts / theme user.css).
  lines.push(`--smb-bg:${toHex(c.bg)}`, `--smb-accent:${toHex(c.accent)}`, `--smb-accent-2:${toHex(c.accent2)}`);
  return `${SELECTORS[scope]}{${lines.join(";")}}`;
}

function uiRules(ui: UiLook): string {
  const r: string[] = [];
  const d = ui.density === "compact" ? 0.7 : ui.density === "comfy" ? 1.35 : 1;
  r.push(`html .smania-root{--sm-radius-k:${ui.radius};--sm-density:${d};--sm-border-w:${ui.border}px;--sm-art-blur:${ui.blur}px;--sm-panel-a:${Math.round(ui.panelOpacity * 100)}%}`);
  if (ui.shadows === "none") r.push(`html .smania-root :is(.smania-btn,.sm-pb-play,.sm-tile-art,.sm-lib-art,.sm-head-art,.sm-hero-art,.smania-detail-img,.smania-wheel-row.is-selected,.sm-toast,.sm-search-input,.smania-skin){box-shadow:none!important}`);
  if (ui.shadows === "soft") r.push(`html .smania-root :is(.sm-tile-art,.sm-lib-art,.sm-head-art,.sm-hero-art,.smania-detail-img){box-shadow:0 12px 30px rgba(0,0,0,.45)!important}`);
  if (ui.motion === "none") r.push(`html .smania-root *,html .smania-root *::before,html .smania-root *::after{animation:none!important;transition:none!important}`);
  if (ui.motion !== "full") {
    r.push(`html .smania-root :is(.sm-lyrics-bg,.sm-logo-b,.sm-logo-bang i,.sm-logo-keys i,.sm-bg-fill,.sm-bg-particles){animation:none!important}`);
    r.push(`html .sm-shell::before,html .sm-main::after,html .smania-select::before{animation:none!important}`);
  }
  if (ui.navStyle === "fill") r.push(`html .sm-nav-item[aria-current="true"]{background:var(--sm-selected)!important}html .sm-nav-item[aria-current="true"]::after{display:none}`);
  if (ui.navStyle === "underline") r.push(`html .sm-nav-item[aria-current="true"]{background:none!important;text-decoration:underline 3px var(--sm-active);text-underline-offset:6px}html .sm-nav-item[aria-current="true"]::after{display:none}`);
  if (!ui.navIcons) r.push(`html .sm-nav-item::before{display:none}html .sm-nav-item.is-quiet{padding-left:12px}`);
  const art = ui.artShape === "circle" ? "50%" : ui.artShape === "square" ? "0" : null;
  if (ui.artOpacity < 1) r.push(`html .smania-root :is(.sm-track-art,.sm-tile-art,.sm-lib-art,.sm-head-art,.sm-hero-art,.sm-song-art,.sm-play-art,.sm-arch-art,.sm-rail-list-art,.sm-pb-img,.sm-ly-next-art,.smania-lib-img,.smania-wheel-art,.smania-detail-img,.smania-si-art){opacity:${ui.artOpacity}}`);
  if (art) r.push(`html .smania-root :is(.sm-track-art,.sm-tile-art,.sm-lib-art,.smania-lib-img,.smania-wheel-art,.sm-pb-img,.smania-si-art img,.smania-si-art .is-sleeve){border-radius:${art}!important}`);
  return r.join("\n");
}

export function lookCss(look: Look): string {
  const parts = [scopeVars(look, "global")];
  for (const { id } of SCREENS) {
    const s = look.screens[id];
    if (s && !s.inherit) parts.push(scopeVars(look, id));
  }
  // The startup screen always gets its resolved values (it inherits otherwise).
  if (!look.screens.boot || look.screens.boot.inherit) parts.push(`html .smania-boot{--smb-bg:${resolvedHex(look, "global").bg}}`);
  parts.push(uiRules(look.ui));
  return parts.join("\n");
}

// ---------- Persistence and live state ----------

export const LOOK_KEY = "spotify-mania:look";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Builds the first look from the old Settings fields (theme, accent, lane style). */
export function migrateFromSettings(s: { theme?: string; accent?: string; laneStyle?: string } | null): Look {
  const look = themeLook(s?.theme === "midnight" || s?.theme === "contrast" ? s.theme : "marquee");
  const accent = s?.accent ? parseColor(s.accent) : null;
  if (accent) look.global.tokens.accent = toHex(accent);
  if (s?.laneStyle === "rainbow") Object.assign(look.global.tokens, BUILTIN_THEMES.find((t) => t.id === "rainbow")!.tokens);
  if (s?.laneStyle === "theme" && accent) {
    // "theme" lane style kept the theme's own outer-lane colour even with a custom accent.
    const t = BUILTIN_THEMES.find((x) => x.id === look.base)!;
    const base = { ...DEFAULT_TOKENS, ...t.tokens }.accent;
    look.global.tokens.lane1 = typeof base === "string" ? base : L("accent");
  }
  return look;
}

let current: Look | null = null;
const listeners = new Set<(l: Look) => void>();

export function loadLook(): Look {
  const st = storage();
  try {
    const raw = st?.getItem(LOOK_KEY);
    if (raw) {
      const env = JSON.parse(raw) as { version?: number; look?: unknown };
      return sanitizeLook(env?.look);
    }
    const legacy = st?.getItem("spotify-mania:settings");
    const env = legacy ? (JSON.parse(legacy) as { settings?: { theme?: string; accent?: string; laneStyle?: string } }) : null;
    return migrateFromSettings(env?.settings ?? null);
  } catch {
    return themeLook("marquee");
  }
}

export function getLook(): Look {
  return (current ??= loadLook());
}

/** Replaces the look (validated), optionally saving it, and notifies listeners. */
export function setLook(next: Look, persist = true): void {
  current = sanitizeLook(next);
  if (persist) {
    try {
      storage()?.setItem(LOOK_KEY, JSON.stringify({ version: 1, look: current }));
    } catch {
      /* storage full or blocked: still applied for this session */
    }
  }
  applyLookCss();
  for (const l of listeners) l(current);
}

export function subscribeLook(fn: (l: Look) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Writes the generated stylesheet (idempotent). */
export function applyLookCss(): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById("smania-look") as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = "smania-look";
    document.head.append(el);
  }
  const css = lookCss(getLook());
  if (el.textContent !== css) el.textContent = css;
}

export const cloneLook = (l: Look): Look => JSON.parse(JSON.stringify(l)) as Look;
