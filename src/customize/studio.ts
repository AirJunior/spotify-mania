// Customization Studio: a dedicated editor for the look (colours, type,
// interface, backgrounds, per-screen overrides) and the visual gameplay
// settings, with presets, search, undo/redo, change markers and a live preview.
//
// Every control here changes the real app immediately (the look stylesheet
// and settings), so the preview and the app always agree.

import { drawSkinThumb } from "../render/skins/thumb.ts";
import { SKINS } from "../render/skins/index.ts";
import { DEFAULT_SETTINGS, LIMITS, sanitizeSettings, type Settings } from "../settings/settings.ts";
import { startBootScreen } from "../theme/boot-screen.ts";
import { isTypingTarget } from "../input/keyboard.ts";
import type { AppContext } from "../ui/app/context.ts";
import { el } from "../ui/dom.ts";
import { logo } from "../ui/logo.ts";
import { demoChart, mountPreview, type PreviewControls } from "../ui/settings-preview.ts";
import { mountSkinEditor } from "./skin-editor.ts";
import { mountLyricsEditor } from "./lyrics-editor.ts";
import { mountLyricsPreview } from "../lyrics/preview.ts";
import { restoreSkins, skinsSnapshot } from "../skins/store.ts";
import { chartSignal, EnvironmentRenderer } from "../render/environment.ts";
import { envConfig } from "../ui/environment-setup.ts";
import { lockedBy, readProgress, type RewardKind } from "../progress/achievements.ts";
import { bindContextMenu, type MenuEntry } from "../ui/context-menu.ts";
import { colorInput } from "../ui/color-picker.ts";

/** Lock state of an earnable cosmetic: the achievement that unlocks it, or null when available. */
const lockOf = (kind: RewardKind, id: string) => lockedBy(readProgress(), kind, id);
/** Marks a cosmetic card as locked (or not) with the requirement, keeping its normal tooltip otherwise. */
function markLock(b: HTMLElement, kind: RewardKind, id: string, title: string): boolean {
  const lock = lockOf(kind, id);
  b.classList.toggle("is-locked", !!lock);
  b.title = lock ? `Locked · achievement “${lock.title}”: ${lock.desc}` : title;
  let tag = b.querySelector<HTMLElement>(".sms-lock");
  if (lock && !tag) b.append((tag = el("span", { className: "sms-lock" })));
  if (tag) tag.textContent = lock ? `🔒 ${lock.title}` : "";
  if (tag) tag.hidden = !lock;
  return !!lock;
}
import { mountBackground } from "./backgrounds.ts";
import { MAX_IMAGE_BYTES, imageUrl, storeImage } from "./backgrounds.ts";
import { contrast, hslString, parseColor, rgbString, rotateHue, toHex } from "./color.ts";
import {
  BUILTIN_THEMES, DEFAULT_BG, FONT_CHOICES, SCREENS, TOKENS,
  cloneLook, getLook, layerFor, resolvedHex, setLook, themeLook,
  type BgLook, type Look, type Scope, type ScreenId, type TokenId, type TokenValue, type TypeLook, type UiLook,
} from "./look.ts";
import {
  PRESET_CATEGORIES, deletePreset, duplicatePreset, exportPalette, exportPreset, importPalette, importPreset, listPresets,
  pickGameplay, renamePreset, savePreset, toggleFavourite, type Preset, type PresetKind,
  activePreset, presetModified, setActivePreset, updatePreset,
} from "./presets.ts";

type AreaId = "presets" | "skin" | "colours" | "type" | "interface" | "backgrounds" | "gameplay" | "hud" | "environment" | "lyrics";

let pendingArea: AreaId | null = null;
/** Opens the studio on a given area next time it mounts (e.g. from the lyrics page). */
export function openStudioAt(area: AreaId): void {
  pendingArea = area;
}
const AREAS: { id: AreaId; label: string; scoped?: boolean; hint: string }[] = [
  { id: "presets", label: "Presets", hint: "Themes and setups: browse, try, save, share." },
  { id: "skin", label: "Skin", hint: "Notes, receptors, holds, hit effects, colours and sounds." },
  { id: "colours", label: "Colours", scoped: true, hint: "Every colour token, linked or fixed." },
  { id: "type", label: "Typography", scoped: true, hint: "Fonts for the interface, titles and gameplay text." },
  { id: "interface", label: "Interface", hint: "Shape, density, navigation, motion." },
  { id: "backgrounds", label: "Backgrounds", scoped: true, hint: "Colour, gradient, image, album art or animated." },
  { id: "gameplay", label: "Playfield", hint: "Note skin, lanes, playfield size and position." },
  { id: "hud", label: "Effects & HUD", hint: "Hit effects, judgement and combo text, score panel." },
  { id: "environment", label: "Environment", hint: "Music-reactive light and motion behind the playfield." },
  { id: "lyrics", label: "Lyrics", hint: "Styles, layouts, translations, colours, motion, sources." },
];
type PreviewMode = "client" | "select" | "gameplay" | "results" | "boot" | "lyrics";
const PREVIEWS: { id: PreviewMode; label: string }[] = [
  { id: "client", label: "Client" },
  { id: "select", label: "Song select" },
  { id: "gameplay", label: "Gameplay" },
  { id: "lyrics", label: "Lyrics" },
  { id: "results", label: "Results" },
  { id: "boot", label: "Startup" },
];

/** One editable property: knows whether it's changed, how to reset it, and how to draw itself. */
interface Def {
  id: string;
  area: AreaId;
  label: string;
  desc: string;
  group?: string;
  modified(): boolean;
  reset(): void;
  build(): { el: HTMLElement; sync(): void };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const px = (v: number) => `${Math.round(v)}px`;
const mul = (v: number) => `${v.toFixed(2)}×`;
const side = (v: number) => (Math.abs(v) < 0.05 ? "Centre" : v < 0 ? `Left ${Math.round(-v * 100)}%` : `Right ${Math.round(v * 100)}%`);

/** Canvas width test: is a font family actually installed (not falling back)? */
const fontCache = new Map<string, boolean>();
function fontAvailable(name: string): boolean {
  if (name === "system-ui" || name === "Baloo 2" || name === "Rubik") return true;
  let v = fontCache.get(name);
  if (v === undefined) {
    const g = document.createElement("canvas").getContext("2d");
    if (!g) return true;
    const w = (f: string) => ((g.font = `72px ${f}`), g.measureText("mmmmmmmmmlliWW@#").width);
    v = ["monospace", "serif"].some((fb) => w(`"${name}", ${fb}`) !== w(fb));
    fontCache.set(name, v);
  }
  return v;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function mountStudio(ctx: AppContext, c: HTMLElement): () => void {
  let area: AreaId = pendingArea ?? "presets";
  pendingArea = null;
  let scope: Scope = "global";
  let query = "";
  let mode: PreviewMode = "client";
  let presetFilter: "all" | PresetKind | "fav" = "all";
  let trying: { name: string; look: Look; settings: Settings } | null = null;

  // ---------- History (undo / redo) ----------
  type Snap = { look: string; settings: string; skins: string };
  const snap = (): Snap => ({ look: JSON.stringify(getLook()), settings: JSON.stringify(ctx.settings), skins: skinsSnapshot() });
  const undo: Snap[] = [];
  const redo: Snap[] = [];
  let lastKey = "";
  let lastAt = 0;
  const remember = (key: string) => {
    const now = performance.now();
    if (key && key === lastKey && now - lastAt < 700) {
      lastAt = now; // a continuous drag is one step
      return;
    }
    lastKey = key;
    lastAt = now;
    undo.push(snap());
    if (undo.length > 100) undo.shift();
    redo.length = 0;
  };
  const restore = (s: Snap) => {
    setLook(JSON.parse(s.look) as Look);
    ctx.setSettings(sanitizeSettings(JSON.parse(s.settings)));
    restoreSkins(s.skins);
    skinEd?.sync();
    afterChange();
  };

  // ---------- Commit helpers ----------
  const editLook = (key: string, fn: (l: Look) => void) => {
    remember(key);
    const next = cloneLook(getLook());
    fn(next);
    setLook(next);
    afterChange();
  };
  const editSettings = (key: string, patch: Partial<Settings>) => {
    remember(key);
    ctx.setSettings(sanitizeSettings({ ...ctx.settings, ...patch }));
    afterChange();
  };
  const baseLook = () => themeLook(getLook().base);
  const screenLayer = (l: Look, s: ScreenId) => (l.screens[s] ??= { inherit: false, tokens: {}, type: {}, bg: {} });

  // Layered field access: global writes the global layer; a screen writes only its override.
  function getField<P extends "type" | "bg">(part: P, key: keyof (P extends "type" ? TypeLook : BgLook)): unknown {
    const lay = layerFor(getLook(), scope);
    return (lay[part] as unknown as Record<string, unknown>)[key as string];
  }
  function setField(part: "type" | "bg", key: string, value: unknown) {
    editLook(`${scope}.${part}.${key}`, (l) => {
      if (scope === "global") (l.global[part] as unknown as Record<string, unknown>)[key] = value;
      else {
        const s = screenLayer(l, scope);
        s.inherit = false;
        (s[part] as Record<string, unknown>)[key] = value;
      }
    });
  }
  function fieldModified(part: "type" | "bg", key: string): boolean {
    const l = getLook();
    if (scope !== "global") return !!l.screens[scope] && key in (l.screens[scope]![part] as object);
    const d = part === "type" ? (baseLook().global.type as unknown as Record<string, unknown>) : (DEFAULT_BG as unknown as Record<string, unknown>);
    return JSON.stringify((l.global[part] as unknown as Record<string, unknown>)[key]) !== JSON.stringify(d[key]);
  }
  function resetField(part: "type" | "bg", key: string) {
    editLook(`reset.${part}.${key}`, (l) => {
      if (scope !== "global") delete (l.screens[scope]?.[part] as Record<string, unknown> | undefined)?.[key];
      else {
        const d = part === "type" ? (baseLook().global.type as unknown as Record<string, unknown>) : (DEFAULT_BG as unknown as Record<string, unknown>);
        (l.global[part] as unknown as Record<string, unknown>)[key] = d[key];
      }
    });
  }
  const tokenRaw = (id: TokenId): TokenValue | undefined => (scope === "global" ? getLook().global.tokens[id] : getLook().screens[scope]?.tokens[id]);
  const tokenModified = (id: TokenId) => {
    if (scope !== "global") return tokenRaw(id) !== undefined;
    return JSON.stringify(getLook().global.tokens[id]) !== JSON.stringify(baseLook().global.tokens[id]);
  };
  const setToken = (id: TokenId, v: TokenValue, key = `tok.${id}`) =>
    editLook(`${scope}.${key}`, (l) => {
      if (scope === "global") l.global.tokens[id] = v;
      else screenLayer(l, scope).tokens[id] = v;
    });
  const resetToken = (id: TokenId) =>
    editLook(`reset.tok.${id}`, (l) => {
      if (scope === "global") l.global.tokens[id] = baseLook().global.tokens[id];
      else delete l.screens[scope]?.tokens[id];
    });

  // ---------- Control builders ----------
  const syncs: (() => void)[] = [];
  const row = (d: Def, control: HTMLElement, out?: HTMLElement) => {
    const dot = el("span", { className: "sms-dot", title: "Changed from the theme default" });
    const reset = el("button", { type: "button", className: "sms-reset", title: `Reset ${d.label}`, "aria-label": `Reset ${d.label}` }, "↺");
    reset.addEventListener("click", () => d.reset());
    const r = el("div", { className: "sms-row", "data-id": d.id }, el("div", { className: "sms-row-text" }, el("span", { className: "sms-label" }, dot, d.label), el("span", { className: "sms-desc" }, d.desc)), el("div", { className: "sms-ctl" }, control, out ?? ""), reset);
    return { r, mark: () => r.classList.toggle("is-mod", d.modified()) };
  };
  const slider = (d: Omit<Def, "build">, lo: number, hi: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string): Def => ({
    ...d,
    build() {
      const input = el("input", { type: "range", min: lo, max: hi, step, "aria-label": d.label });
      const out = el("output", { className: "sms-out" });
      input.addEventListener("input", () => set(Number(input.value)));
      const { r, mark } = row(d as Def, input, out);
      return { el: r, sync: () => ((input.value = String(get())), (out.textContent = fmt(get())), mark()) };
    },
  });
  const seg = <T>(d: Omit<Def, "build">, opts: [T, string][], get: () => T, set: (v: T) => void): Def => ({
    ...d,
    build() {
      const g = el("div", { className: "sms-seg", role: "group", "aria-label": d.label });
      const bs = opts.map(([v, t]) => {
        const b = el("button", { type: "button" }, t);
        b.addEventListener("click", () => set(v));
        g.append(b);
        return { b, v };
      });
      const { r, mark } = row(d as Def, g);
      return { el: r, sync: () => (bs.forEach(({ b, v }) => b.setAttribute("aria-pressed", String(JSON.stringify(v) === JSON.stringify(get())))), mark()) };
    },
  });
  const tog = (d: Omit<Def, "build">, get: () => boolean, set: (v: boolean) => void): Def => ({
    ...d,
    build() {
      const b = el("button", { type: "button", className: "sms-toggle", role: "switch", "aria-label": d.label });
      b.addEventListener("click", () => set(!get()));
      const { r, mark } = row(d as Def, b);
      return { el: r, sync: () => (b.setAttribute("aria-checked", String(get())), mark()) };
    },
  });
  // Settings-backed helpers.
  type NumKey = keyof typeof LIMITS;
  const sSlider = (area: AreaId, key: NumKey, label: string, desc: string, step: number, fmt: (v: number) => string) =>
    slider({ id: `s.${key}`, area, label, desc, modified: () => ctx.settings[key as keyof Settings] !== DEFAULT_SETTINGS[key as keyof Settings], reset: () => editSettings(`reset.${key}`, { [key]: DEFAULT_SETTINGS[key as keyof Settings] } as Partial<Settings>) }, LIMITS[key][0], LIMITS[key][1], step, () => ctx.settings[key as keyof Settings] as number, (v) => editSettings(`s.${key}`, { [key]: v } as Partial<Settings>), fmt);
  const sSeg = <K extends keyof Settings>(area: AreaId, key: K, label: string, desc: string, opts: [Settings[K], string][]) =>
    seg({ id: `s.${String(key)}`, area, label, desc, modified: () => JSON.stringify(ctx.settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]), reset: () => editSettings(`reset.${String(key)}`, { [key]: DEFAULT_SETTINGS[key] } as Partial<Settings>) }, opts, () => ctx.settings[key], (v) => editSettings(`s.${String(key)}`, { [key]: v } as Partial<Settings>));
  const sTog = (area: AreaId, key: keyof Settings, label: string, desc: string) =>
    tog({ id: `s.${String(key)}`, area, label, desc, modified: () => ctx.settings[key] !== DEFAULT_SETTINGS[key], reset: () => editSettings(`reset.${String(key)}`, { [key]: DEFAULT_SETTINGS[key] } as Partial<Settings>) }, () => ctx.settings[key] as boolean, (v) => editSettings(`s.${String(key)}`, { [key]: v } as Partial<Settings>));
  // Look UI helpers (global only).
  const uiDef = <K extends keyof UiLook>(key: K, label: string, desc: string) => ({ id: `ui.${key}`, area: "interface" as AreaId, label, desc, modified: () => getLook().ui[key] !== baseLook().ui[key], reset: () => editLook(`reset.ui.${key}`, (l) => (l.ui[key] = baseLook().ui[key])) });
  const setUi = <K extends keyof UiLook>(key: K, v: UiLook[K]) => editLook(`ui.${key}`, (l) => (l.ui[key] = v));
  // Layer-field helpers (scoped).
  const fDef = (part: "type" | "bg", key: string, area: AreaId, label: string, desc: string) => ({ id: `${part}.${key}`, area, label, desc, modified: () => fieldModified(part, key), reset: () => resetField(part, key) });

  // ---------- Colour token control ----------
  const linkLabel = (v: TokenValue) => (typeof v === "string" ? "" : `↳ ${TOKENS.find((t) => t.id === v.link)?.label ?? v.link}${v.l ? ` ${v.l > 0 ? "+" : ""}${Math.round(v.l * 100)}% light` : ""}${v.a !== undefined && v.a !== 1 ? ` · ${Math.round(v.a * 100)}% opacity` : ""}`);
  const colourDef = (t: (typeof TOKENS)[number]): Def => ({
    id: `tok.${t.id}`,
    area: "colours",
    label: t.label,
    desc: t.hint,
    group: t.group,
    modified: () => tokenModified(t.id),
    reset: () => resetToken(t.id),
    build() {
      const sw = el("span", { className: "sms-swatch" });
      const text = el("input", { type: "text", className: "sms-hex", spellcheck: "false", "aria-label": `${t.label} colour` });
      const linkInfo = el("span", { className: "sms-link" });
      const picker = colorInput(t.label, { inline: true });
      const alpha = el("input", { type: "range", min: 0, max: 1, step: 0.01, "aria-label": `${t.label} opacity` });
      const formats = el("div", { className: "sms-formats" });
      const linkSel = el("select", { className: "sms-select", "aria-label": `${t.label} link` }, el("option", { value: "" }, "Fixed colour"), ...TOKENS.filter((o) => o.id !== t.id).map((o) => el("option", { value: o.id }, `Linked to ${o.label}`)));
      const light = el("input", { type: "range", min: -0.5, max: 0.5, step: 0.01, "aria-label": "Lightness shift" });
      const linkRow = el("div", { className: "sms-linkrow" }, el("span", null, "Lighter / darker"), light);
      const current = () => resolvedHex(getLook(), scope)[t.id];
      const raw = () => tokenRaw(t.id) ?? layerFor(getLook(), scope).tokens[t.id];
      const fixed = (hex: string) => setToken(t.id, hex);
      text.addEventListener("change", () => {
        const p = parseColor(text.value);
        if (p) fixed(toHex(p));
        else text.classList.add("is-bad");
      });
      picker.addEventListener("input", () => {
        const a = parseColor(current())?.[3] ?? 1;
        const p = parseColor(picker.value)!;
        fixed(toHex([p[0], p[1], p[2], a]));
      });
      alpha.addEventListener("input", () => {
        const v = raw();
        if (typeof v === "string") {
          const p = parseColor(v)!;
          fixed(toHex([p[0], p[1], p[2], Number(alpha.value)]));
        } else setToken(t.id, { ...v, a: Number(alpha.value) }, `tok.${t.id}.a`);
      });
      linkSel.addEventListener("change", () => {
        if (!linkSel.value) fixed(current()); // unlink: freeze the current colour
        else setToken(t.id, { link: linkSel.value as TokenId });
      });
      light.addEventListener("input", () => {
        const v = raw();
        if (typeof v !== "string") setToken(t.id, { ...v, l: Number(light.value) }, `tok.${t.id}.l`);
      });
      const unlink = el("button", { type: "button", className: "sms-mini" }, "Unlink");
      unlink.addEventListener("click", () => fixed(current()));
      const body = el("div", { className: "sms-colour-body" }, el("div", { className: "sms-colour-tools" }, picker, el("label", { className: "sms-alpha" }, "Opacity", alpha)), formats, el("div", { className: "sms-colour-tools" }, linkSel, unlink), linkRow);
      const det = el("details", { className: "sms-colour" }, el("summary", null, sw), body);
      const { r, mark } = row(this, el("div", { className: "sms-colour-wrap" }, det, text, linkInfo));
      return {
        el: r,
        sync: () => {
          const hex = current();
          const p = parseColor(hex)!;
          const v = raw();
          sw.style.background = hex;
          if (document.activeElement !== text) text.value = hex;
          text.classList.remove("is-bad");
          picker.value = toHex([p[0], p[1], p[2], 1]);
          alpha.value = String(typeof v === "string" ? p[3] : (v.a ?? 1));
          formats.textContent = `${rgbString(p)} · ${hslString(p)}`;
          linkSel.value = typeof v === "string" ? "" : v.link;
          linkInfo.textContent = linkLabel(v);
          unlink.hidden = typeof v === "string";
          linkRow.hidden = typeof v === "string";
          light.value = String(typeof v === "string" ? 0 : (v.l ?? 0));
          mark();
        },
      };
    },
  });

  // ---------- Font control ----------
  const fontDef = (key: keyof TypeLook, label: string, desc: string): Def => ({
    ...fDef("type", key, "type", label, desc),
    build() {
      const sel = el("select", { className: "sms-select", "aria-label": label }, ...FONT_CHOICES.map((f) => el("option", { value: f }, f)), el("option", { value: "__other" }, "Other installed font…"));
      const custom = el("input", { type: "text", className: "sms-hex", placeholder: "Font name", hidden: true, "aria-label": `${label}: installed font name` });
      const note = el("span", { className: "sms-link" });
      sel.addEventListener("change", () => {
        if (sel.value === "__other") {
          custom.hidden = false;
          custom.focus();
        } else setField("type", key, sel.value);
      });
      custom.addEventListener("change", () => {
        const v = custom.value.trim();
        if (/^[A-Za-z0-9 ._-]{1,40}$/.test(v)) setField("type", key, v);
      });
      const sample = el("span", { className: "sms-font-sample" }, "Aa 123");
      const { r, mark } = row(this, el("div", { className: "sms-colour-wrap" }, sel, custom, sample, note));
      return {
        el: r,
        sync: () => {
          const v = String(getField("type", key));
          const known = (FONT_CHOICES as readonly string[]).includes(v);
          sel.value = known ? v : "__other";
          custom.hidden = known;
          if (!known && document.activeElement !== custom) custom.value = v;
          sample.style.fontFamily = `"${v}", monospace`;
          note.textContent = fontAvailable(v) ? "" : "Not installed: a fallback font is used";
          mark();
        },
      };
    },
  });

  // ---------- Definitions ----------
  const defs: Def[] = [];
  // Colours.
  for (const t of TOKENS) defs.push(colourDef(t));
  // Typography.
  defs.push(
    fontDef("ui", "Interface font", "Body text, lists, buttons and menus."),
    fontDef("display", "Title font", "Song titles, headings, the logo-style display text."),
    fontDef("play", "Judgement & combo font", "PERFECT / GREAT / GOOD / MISS and the combo counter in gameplay."),
    fontDef("score", "Score font", "The score in gameplay and on the results screen."),
    seg({ ...fDef("type", "playWeight", "type", "Gameplay text weight", "Weight of judgement, combo and score text.") }, [[600, "Semi"], [700, "Bold"], [800, "Heavy"]], () => getField("type", "playWeight") as number, (v) => setField("type", "playWeight", v)),
    slider({ ...fDef("type", "tracking", "type", "Title letter spacing", "Tighter or looser song titles and headings.") }, -0.06, 0.2, 0.005, () => getField("type", "tracking") as number, (v) => setField("type", "tracking", v), (v) => `${v.toFixed(3)}em`),
    sSlider("type", "uiScale", "Interface size", "Scales menus, HUD text and buttons.", 0.01, mul),
  );
  // Interface.
  defs.push(
    slider(uiDef("radius", "Corner rounding", "From square to soft; buttons, inputs, artwork."), 0, 2.5, 0.05, () => getLook().ui.radius, (v) => setUi("radius", v), mul),
    seg(uiDef("density", "Density", "Row and list spacing."), [["compact", "Compact"], ["normal", "Normal"], ["comfy", "Roomy"]], () => getLook().ui.density, (v) => setUi("density", v as UiLook["density"])),
    slider(uiDef("border", "Border thickness", "Outlines of buttons and inputs."), 0, 4, 0.5, () => getLook().ui.border, (v) => setUi("border", v), px),
    seg(uiDef("shadows", "Shadows", "Hard offset (arcade), soft, or none."), [["hard", "Hard"], ["soft", "Soft"], ["none", "None"]], () => getLook().ui.shadows, (v) => setUi("shadows", v as UiLook["shadows"])),
    seg(uiDef("navStyle", "Navigation style", "How the current page is marked in the sidebar."), [["bar", "Side bar"], ["fill", "Filled"], ["underline", "Underline"]], () => getLook().ui.navStyle, (v) => setUi("navStyle", v as UiLook["navStyle"])),
    tog(uiDef("navIcons", "Navigation icons", "Icons next to sidebar items."), () => getLook().ui.navIcons, (v) => setUi("navIcons", v)),
    seg(uiDef("artShape", "Artwork shape", "Covers in lists, tiles, the wheel and the player bar."), [["square", "Square"], ["rounded", "Rounded"], ["circle", "Circle"]], () => getLook().ui.artShape, (v) => setUi("artShape", v as UiLook["artShape"])),
    slider(uiDef("artOpacity", "Artwork opacity", "See-through covers and playlist images (lists, tiles, headers, sidebar, wheel, player bar)."), 0.1, 1, 0.01, () => getLook().ui.artOpacity, (v) => setUi("artOpacity", v), pct),
    slider(uiDef("panelOpacity", "Panel opacity", "Sidebar and player bar over custom backgrounds."), 0.4, 1, 0.05, () => getLook().ui.panelOpacity, (v) => setUi("panelOpacity", v), pct),
    slider(uiDef("blur", "Artwork background blur", "Blur of album-art backgrounds (song select, lyrics)."), 0, 100, 1, () => getLook().ui.blur, (v) => setUi("blur", v), px),
    seg(uiDef("motion", "Motion", "Full; Calm (no ambient drifting); None (no animation at all)."), [["full", "Full"], ["calm", "Calm"], ["none", "None"]], () => getLook().ui.motion, (v) => setUi("motion", v as UiLook["motion"])),
    sSlider("interface", "backgroundIntensity", "Album-art background strength", "Strength of the blurred album art behind lyrics.", 0.01, pct),
    sTog("interface", "albumTint", "Album colour glow", "Background glows take a colour from the playing song's cover."),
    sSeg("interface", "bootScreen", "Startup screen", "Shown when Spotify starts in spotify!mania.", [["full", "Full"], ["quick", "Quick"], ["off", "Off"]]),
  );
  // Backgrounds (scoped).
  const bgKind = () => getField("bg", "kind") as BgLook["kind"];
  const bgSeg = <T>(key: keyof BgLook, label: string, desc: string, opts: [T, string][], show?: () => boolean): Def => {
    const d = seg({ ...fDef("bg", key, "backgrounds", label, desc) }, opts, () => getField("bg", key) as T, (v) => setField("bg", key, v));
    return show ? { ...d, build: () => hideWhen(d, show) } : d;
  };
  const hideWhen = (d: Def, show: () => boolean) => {
    const b = d.build.call(d);
    return { el: b.el, sync: () => ((b.el.hidden = !show()), b.sync()) };
  };
  const colourField = (key: "color" | "color2", label: string, desc: string, show: () => boolean): Def => ({
    ...fDef("bg", key, "backgrounds", label, desc),
    build() {
      const p = colorInput(label);
      const text = el("input", { type: "text", className: "sms-hex", spellcheck: "false", "aria-label": `${label} value` });
      p.addEventListener("input", () => setField("bg", key, p.value));
      text.addEventListener("change", () => {
        const c = parseColor(text.value);
        if (c) setField("bg", key, toHex(c));
      });
      const { r, mark } = row(this, el("div", { className: "sms-colour-wrap" }, p, text));
      return { el: r, sync: () => ((r.hidden = !show()), (p.value = String(getField("bg", key)).slice(0, 7)), document.activeElement !== text && (text.value = String(getField("bg", key))), mark()) };
    },
  });
  const isKind = (...k: BgLook["kind"][]) => () => k.includes(bgKind());
  const sliderWhen = (key: keyof BgLook, label: string, desc: string, lo: number, hi: number, step: number, fmt: (v: number) => string, show: () => boolean): Def => {
    const d = slider({ ...fDef("bg", key, "backgrounds", label, desc) }, lo, hi, step, () => getField("bg", key) as number, (v) => setField("bg", key, v), fmt);
    return { ...d, build: () => hideWhen(d, show) };
  };
  const togWhen = (key: keyof BgLook, label: string, desc: string, show: () => boolean): Def => {
    const d = tog({ ...fDef("bg", key, "backgrounds", label, desc) }, () => !!getField("bg", key), (v) => setField("bg", key, v));
    return { ...d, build: () => hideWhen(d, show) };
  };
  const notTheme = () => bgKind() !== "theme";
  defs.push(
    bgSeg("kind", "Background", "What fills the background of this layer.", [["theme", "Theme"], ["solid", "Colour"], ["gradient", "Gradient"], ["image", "Image"], ["album", "Album art"], ["animated", "Animated"]]),
    colourField("color", "Colour", "Solid colour (also behind images and album art).", isKind("solid", "gradient", "image", "album", "animated")),
    colourField("color2", "Second colour", "End colour of the gradient.", isKind("gradient")),
    sliderWhen("angle", "Gradient angle", "Direction of the gradient.", 0, 360, 5, (v) => `${Math.round(v)}°`, isKind("gradient")),
    {
      ...fDef("bg", "imageId", "backgrounds", "Image", `Pick an image from this computer (up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB). It stays on this device and is never uploaded.`),
      build() {
        const pick = el("button", { type: "button", className: "smania-btn" }, "Choose image…");
        const thumb = el("span", { className: "sms-thumb" });
        const msg = el("span", { className: "sms-link" });
        pick.addEventListener("click", async () => {
          const file = await ctx.pickFile("image/png,image/jpeg,image/webp,image/gif,image/avif");
          if (!file) return;
          try {
            msg.textContent = "Saving…";
            const id = await storeImage(file);
            msg.textContent = "";
            setField("bg", "imageId", id);
          } catch (e) {
            msg.textContent = e instanceof Error ? e.message : String(e);
          }
        });
        const { r, mark } = row(this, el("div", { className: "sms-colour-wrap" }, pick, thumb, msg));
        return {
          el: r,
          sync: () => {
            r.hidden = bgKind() !== "image";
            const id = getField("bg", "imageId") as string | null;
            thumb.style.backgroundImage = "";
            if (id) void imageUrl(id).then((u) => u && (thumb.style.backgroundImage = `url("${u}")`));
            mark();
          },
        };
      },
    },
    bgSeg("animated", "Animation", "Animated background style.", [["aurora", "Aurora"], ["grid", "Grid"], ["stars", "Stars"]], isKind("animated")),
    sliderWhen("blur", "Blur", "Blurs the background fill.", 0, 60, 1, px, notTheme),
    sliderWhen("dim", "Dim", "Darkens the background so text stays readable.", 0, 0.9, 0.01, pct, notTheme),
    togWhen("particles", "Particles", "Slow drifting light specks.", notTheme),
    togWhen("parallax", "Parallax", "The background shifts slightly with the mouse.", notTheme),
    togWhen("reactive", "Music reactive", "Pulses with the playing song's beat (needs Beat pulse on).", notTheme),
  );
  // Playfield (settings).
  defs.push(
    {
      id: "s.noteSkin",
      area: "gameplay",
      label: "Note skin",
      desc: "The original drawn skins. For presets, your own skins, hit sounds and every detail, open the Skin area.",
      modified: () => ctx.settings.noteSkin !== DEFAULT_SETTINGS.noteSkin,
      reset: () => editSettings("reset.noteSkin", { noteSkin: DEFAULT_SETTINGS.noteSkin }),
      build() {
        const grid = el("div", { className: "sms-skins", role: "radiogroup", "aria-label": "Note skin" });
        const cards = SKINS.map((sk) => {
          const cv = el("canvas", { "aria-hidden": "true" });
          const b = el("button", { type: "button", className: "sms-skin", role: "radio", title: sk.description }, cv, el("b", null, sk.name));
          b.addEventListener("click", () => {
            if (lockOf("skin", sk.id)) return; // the card shows what unlocks it
            editSettings("s.noteSkin", { noteSkin: sk.id });
          });
          grid.append(b);
          return { b, cv, sk };
        });
        const { r, mark } = row(this, grid);
        r.classList.add("is-wide");
        let drawn = "";
        return {
          el: r,
          sync: () => {
            for (const { b, sk } of cards) {
              b.setAttribute("aria-checked", String(ctx.settings.noteSkin === sk.id));
              markLock(b, "skin", sk.id, sk.description);
            }
            const h = resolvedHex(getLook(), "gameplay");
            const cols = [h.lane1, h.lane2, h.lane3, h.lane4].map((x) => x.slice(0, 7));
            if (cols.join() !== drawn) {
              drawn = cols.join();
              for (const { cv, sk } of cards) drawSkinThumb(cv, sk, cols);
            }
            mark();
          },
        };
      },
    },
    sSlider("gameplay", "laneWidth", "Lane width", "Width of each lane.", 2, px),
    sSlider("gameplay", "laneGap", "Lane spacing", "Gap between lanes (0 = touching).", 1, px),
    sSlider("gameplay", "heightRatio", "Playfield height", "Share of the screen height used by the playfield.", 0.01, pct),
    sSlider("gameplay", "hitLine", "Hit line position", "Height of the hit line above the bottom of the playfield.", 0.01, pct),
    sSlider("gameplay", "playfieldX", "Playfield position", "Move the playfield left or right.", 0.01, (v) => (Math.abs(v) < 0.01 ? "Centre" : v < 0 ? `Left ${pct(-v)}` : `Right ${pct(v)}`)),
    sSlider("gameplay", "noteScale", "Note size", "Thickness of notes and receptors.", 0.01, mul),
    sSlider("gameplay", "laneOpacity", "Lane opacity", "How solid the playfield background is.", 0.01, pct),
    sSeg("gameplay", "holdStyle", "Hold notes", "How hold bodies are drawn.", [["solid", "Solid"], ["outline", "Outline"], ["striped", "Striped"]]),
    sTog("gameplay", "laneBackgrounds", "Lane tint", "A faint colour wash rising from each receptor."),
  );
  // Effects & HUD (settings).
  defs.push(
    sSeg("hud", "effects", "Effects level", "Full; Reduced (flashes only, no motion); Off.", [["full", "Full"], ["reduced", "Reduced"], ["off", "Off"]]),
    sTog("hud", "hitEffects", "Hit effects", "Lane flash, receptor pop and the skin's hit animation."),
    sTog("hud", "particles", "Particles", "Sparks on hits and while holding."),
    sSlider("hud", "glow", "Glow", "Glow around notes and the hit line.", 0.01, pct),
    sTog("hud", "beatPulse", "Beat pulse", "The hit line and client accents pulse to the music."),
    sSeg("hud", "ghostSource", "Ghost", "Race a recorded run of the same chart: your best recorded run or your previous attempt (pick any recorded run in song select). Only runs played since ghosts were added can be raced.", [["off", "Off"], ["pb", "Best"], ["last", "Previous"]]),
    sSeg("hud", "ghostMarks", "Ghost marks", "Marks: thin bars where the ghost pressed, in its judgement colour (a cross where it missed). Receptor: a ring when it hits. None: only the score comparison.", [["marks", "Marks"], ["receptor", "Receptor"], ["none", "None"]]),
    sSlider("hud", "ghostOpacity", "Ghost opacity", "How visible the ghost marks are.", 0.01, pct),
    sTog("hud", "ghostCompare", "Ghost comparison", "Score and combo against the ghost under your score, and a short note when you overtake it or fall behind."),
    sTog("hud", "showJudgement", "Judgement text", "PERFECT / GREAT / GOOD / MISS."),
    sTog("hud", "showOffset", "Timing in ms", "Early / late milliseconds under judgements."),
    sTog("hud", "showCombo", "Combo counter", "The combo number."),
    sSlider("hud", "judgementScale", "Text size", "Size of judgement and combo text.", 0.01, mul),
    sSlider("hud", "judgementY", "Judgement position", "Height of the judgement text.", 0.01, pct),
    sSlider("hud", "comboY", "Combo position", "Height of the combo counter.", 0.01, pct),
    sSlider("hud", "judgementX", "Judgement side", "Centre, or beside the playfield (left or right). The gameplay preview may be too narrow to show side text fully.", 0.01, side),
    sSlider("hud", "comboX", "Combo side", "Centre, or beside the playfield (left or right).", 0.01, side),
    sTog("hud", "showScore", "Score", "Score in the side panel."),
    sTog("hud", "showScoreboard", "Scoreboard", "Your live score ranked against your personal best (and the ghost you race), beside the playfield."),
    sTog("hud", "showAccuracy", "Accuracy", "Accuracy in the side panel."),
    sSeg("hud", "scoreSide", "Score panel side", "Which side of the playfield.", [["left", "Left"], ["right", "Right"]]),
    sSeg("hud", "scoreAlign", "Score panel height", "Vertical position of the score panel.", [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]]),
    sSlider("hud", "hudScale", "Side panel size", "Size of the score and song panels.", 0.01, mul),
    sSlider("hud", "nowPlayingScale", "Now playing size", "Size of the in-game song panel and lyrics.", 0.01, mul),
  );

  // Music-reactive environment (settings).
  defs.push(
    {
      id: "s.envStyle",
      area: "environment",
      label: "Style",
      desc: "Glow: soft light that swells with the bass. Spectrum: bars across both sides (real frequency bands for audio files; a loudness history for Spotify songs). Horizon: a floor grid moving with the music. Aurora: slow bands of light following loudness. The thumbnails play the demo beat with your current settings.",
      modified: () => ctx.settings.envStyle !== DEFAULT_SETTINGS.envStyle,
      reset: () => editSettings("reset.envStyle", { envStyle: DEFAULT_SETTINGS.envStyle }),
      build() {
        const grid = el("div", { className: "sms-skins sms-envs", role: "radiogroup", "aria-label": "Environment style" });
        const styles: [Settings["envStyle"], string][] = [["off", "Off"], ["glow", "Glow"], ["spectrum", "Spectrum"], ["horizon", "Horizon"], ["aurora", "Aurora"]];
        const chart = demoChart();
        const W = 112;
        const H = 68;
        const cards = styles.map(([id, name]) => {
          const stage = el("div", { className: "sms-env-thumb", "aria-hidden": "true" }, el("i", { className: "sms-env-lanes" }));
          const b = el("button", { type: "button", className: "sms-skin", role: "radio" }, stage, el("b", null, name));
          b.addEventListener("click", () => {
            if (lockOf("env", id)) return;
            editSettings("s.envStyle", { envStyle: id });
          });
          grid.append(b);
          let env: EnvironmentRenderer | null = null;
          if (id !== "off") {
            env = new EnvironmentRenderer(stage, { ...envConfig(ctx.settings), style: id });
            env.setSignal(chartSignal(chart));
            env.layout(W, H, { x: W * 0.38, w: W * 0.24, top: 4, bottom: H - 8 });
          }
          return { b, id, env };
        });
        const { r, mark } = row(this, grid);
        r.classList.add("is-wide");
        // One shared loop for all thumbnails; it stops by itself once the row leaves the page.
        const len = chart.meta.durationMs;
        let raf = 0;
        const tick = (now: number) => {
          if (!r.isConnected) return void (raf = 0);
          for (const c of cards) c.env?.draw(now % len, now, true);
          raf = requestAnimationFrame(tick);
        };
        return {
          el: r,
          sync: () => {
            const cfg = envConfig(ctx.settings);
            for (const c of cards) {
              c.b.setAttribute("aria-checked", String(ctx.settings.envStyle === c.id));
              markLock(c.b, "env", c.id, "");
              c.env?.setConfig({ ...cfg, style: c.id, intensity: Math.max(0.6, cfg.intensity) });
            }
            if (!raf) raf = requestAnimationFrame(tick);
            mark();
          },
        };
      },
    },
    sSlider("environment", "envIntensity", "Intensity", "Overall strength of the environment (0 turns it off).", 0.01, pct),
    sSlider("environment", "envBackground", "Background reaction", "How much brightness follows the loudness of the music.", 0.01, pct),
    sSlider("environment", "envBass", "Bass reaction", "Pulse on low end. Measured from the sound for audio files; for Spotify songs, beat strength × loudness from Spotify's analysis.", 0.01, pct),
    sSlider("environment", "envRhythm", "Rhythm reaction", "Pulse on beats, bars and accents.", 0.01, pct),
    sSlider("environment", "envParticles", "Particles", "A few motes rising on strong accents (needs Particles on in Effects & HUD).", 0.01, pct),
    sSlider("environment", "envOverLanes", "Show over lanes", "How much of the environment shows behind the lanes. Notes always stay on top.", 0.01, pct),
    sSeg("environment", "envQuality", "Performance", "Low: 24 fps at low resolution. Balanced: 30 fps. High: 60 fps at full resolution. It lowers its own resolution if drawing gets slow.", [["low", "Low"], ["balanced", "Balanced"], ["high", "High"]]),
    sSeg("environment", "envMotion", "Motion", "Reduced: no movement or flashes, only gentle changes in brightness. Also applies when your system asks for reduced motion or Effects level is Reduced.", [["full", "Full"], ["reduced", "Reduced"]]),
  );

  // Lyrics (settings).
  defs.push(
    sSeg("lyrics", "lyricsLayout", "Page layout", "Full: song panel and lyrics. Focus: lyrics alone, current line centred. Immersive: no interface (Esc to leave). Visualiser: immersive with beat and loudness visuals from Spotify's analysis (no audio is read).", [["full", "Full"], ["focus", "Focus"], ["immersive", "Immersive"], ["visualiser", "Visualiser"]]),
    sSeg("lyrics", "lyricsEffects", "Backdrop effects", "Full: artwork light, particles and beat reaction. Reduced: still artwork light. Off: just the blurred artwork.", [["full", "Full"], ["reduced", "Reduced"], ["off", "Off"]]),
    sSlider("lyrics", "lyricsSize", "Text size", "Size of the lyrics, on top of the style's size.", 0.01, mul),
    sTog("lyrics", "lyricsTranslation", "Translations", "Show translations when the source has them (AMLL TTML DB often does)."),
    {
      id: "s.lyricsLang",
      area: "lyrics",
      label: "Translation language",
      desc: "Language code to prefer (e.g. en, es, ja). Empty: the first one the source has.",
      modified: () => ctx.settings.lyricsLang !== DEFAULT_SETTINGS.lyricsLang,
      reset: () => editSettings("reset.lyricsLang", { lyricsLang: "" }),
      build() {
        const i = el("input", { type: "text", className: "sms-hex", placeholder: "auto", maxlength: "12", "aria-label": "Translation language" });
        i.addEventListener("change", () => editSettings("s.lyricsLang", { lyricsLang: i.value.trim() }));
        const { r, mark } = row(this, i);
        return { el: r, sync: () => ((i.value = ctx.settings.lyricsLang), mark()) };
      },
    },
    sTog("lyrics", "lyricsRoman", "Romanisation", "Show romanised lyrics when the source has them."),
    sTog("lyrics", "lyricsBgVocals", "Background vocals", "Show backing vocals (smaller, under the line) when the source marks them."),
    sSlider("lyrics", "lyricsOffsetMs", "Sync offset", "Shift the lyrics if they run early or late (also on the lyrics page: − / +).", 10, (v) => (v ? `${v > 0 ? "+" : ""}${v} ms` : "0 ms")),
    sTog("lyrics", "lyricsPlayer", "Mini lyrics while listening", "A small two-line lyrics panel above the player bar (the ♪ button). Click it to open the lyrics page."),
    sSlider("lyrics", "lyricsInactive", "Inactive line opacity", "How visible lines other than the current one are.", 0.01, pct),
    sSeg("lyrics", "lyricsHighlight", "Highlight colour", "Colour of sung words and the active line sweep.", [["accent", "Accent"], ["album", "Album colour"], ["custom", "Custom"]]),
    {
      id: "s.lyricsColor",
      area: "lyrics",
      label: "Custom highlight",
      desc: "Used when the highlight is set to Custom.",
      modified: () => ctx.settings.lyricsColor !== DEFAULT_SETTINGS.lyricsColor,
      reset: () => editSettings("reset.lyricsColor", { lyricsColor: DEFAULT_SETTINGS.lyricsColor }),
      build() {
        const p = colorInput("Custom lyrics highlight");
        p.addEventListener("input", () => editSettings("s.lyricsColor", { lyricsColor: p.value }));
        const { r, mark } = row(this, p);
        return { el: r, sync: () => ((r.hidden = ctx.settings.lyricsHighlight !== "custom"), (p.value = ctx.settings.lyricsColor), mark()) };
      },
    },
    sSlider("lyrics", "lyricsBlur", "Backdrop blur", "Blur of the album-art backdrop.", 1, px),
    sSlider("lyrics", "lyricsDim", "Backdrop darkness", "Darkens the backdrop for readability.", 0.01, pct),
    sSlider("lyrics", "backgroundIntensity", "Backdrop strength", "How strongly the artwork shows through.", 0.01, pct),
    sTog("lyrics", "lyricsArtwork", "Artwork and controls", "Show the cover, song info and controls beside the lyrics."),
    sSlider("lyrics", "lyricsMotion", "Animation intensity", "How much lines and words move (0 = still).", 0.01, pct),
    sSeg("lyrics", "lyricsScroll", "Scrolling", "How the view follows the song.", [["smooth", "Smooth"], ["instant", "Instant"]]),
    sSlider("lyrics", "lyricsResume", "Resume following after", "After you scroll by hand (0 = only with “Back to current line”).", 1, (v) => (v ? `${v}s` : "Never")),
    sTog("lyrics", "lyricsFullscreen", "Cinema goes fullscreen", "Cinema mode also makes the window fullscreen."),
    sSeg("lyrics", "lyricsProviders", "Sources", "Where lyrics come from, in order. AMLL TTML DB (open, community-made) has word-by-word timing for many songs and matches the exact track, as Spotify does; LRCLIB is matched by title, artist and duration.", [[["amll", "spotify", "lrclib"], "Word-timed first (AMLL), Spotify, LRCLIB"], [["spotify", "lrclib"], "Spotify, then LRCLIB"], [["lrclib", "spotify"], "LRCLIB, then Spotify"], [["spotify"], "Spotify only"]]),
  );

  // ---------- Layout ----------
  const undoBtn = el("button", { type: "button", className: "sms-icon", title: "Undo (Ctrl+Z)", "aria-label": "Undo" }, "↶");
  const redoBtn = el("button", { type: "button", className: "sms-icon", title: "Redo (Ctrl+Shift+Z)", "aria-label": "Redo" }, "↷");
  const modCount = el("span", { className: "sms-modcount" });
  const saveBtn = el("button", { type: "button", className: "smania-btn" }, "Save as new…");
  const presetBar = el("div", { className: "sms-presetbar", "aria-live": "polite" });
  const done = el("button", { type: "button", className: "smania-btn is-play" }, "Done");
  const search = el("input", { type: "search", className: "smania-lib-search sms-search", placeholder: "Search settings…", "aria-label": "Search settings" });
  const nav = el("nav", { className: "sms-nav", "aria-label": "Studio areas" });
  const editor = el("div", { className: "sms-editor" });
  const banner = el("div", { className: "sms-banner", hidden: true });
  const previewTabs = el("div", { className: "sms-seg sms-ptabs", role: "tablist", "aria-label": "Preview" });
  const previewBox = el("div", { className: "sm-studio-preview", "data-mode": mode });
  const contrastBox = el("div", { className: "sms-contrast" });

  const studio = el(
    "div",
    { className: "sm-studio" },
    el("header", { className: "sms-head" }, el("div", { className: "sms-title" }, el("span", { className: "smania-kicker" }, "Customize"), el("h1", null, "Studio")), modCount, presetBar, el("div", { className: "sms-actions" }, undoBtn, redoBtn, saveBtn, done)),
    banner,
    el("div", { className: "sms-body" }, el("div", { className: "sms-side" }, search, nav), editor, el("aside", { className: "sms-preview" }, previewTabs, previewBox, contrastBox)),
  );
  c.append(studio);

  // ---------- Rendering ----------
  let disposePreview: (() => void) | null = null;
  let previewControls: PreviewControls | null = null;
  let skinEd: ReturnType<typeof mountSkinEditor> | null = null;
  const skinEditor = () =>
    (skinEd ??= mountSkinEditor({
      settings: () => ctx.settings,
      use: (id) => ctx.setSettings(sanitizeSettings({ ...ctx.settings, noteSkin: id })),
      remember,
      changed: () => afterChange(),
      preview: () => previewControls,
      laneColors: () => {
        const c = resolvedHex(getLook(), "gameplay");
        return [c.lane1, c.lane2, c.lane3, c.lane4].map((h) => h.slice(0, 7));
      },
    }));
  let updatePreview: ((s: Settings) => void) | null = null;

  function afterChange(): void {
    for (const s of syncs) s();
    undoBtn.disabled = !undo.length;
    redoBtn.disabled = !redo.length;
    const n = defs.filter((d) => d.modified()).length;
    modCount.textContent = n ? `${n} change${n === 1 ? "" : "s"} from ${BUILTIN_THEMES.find((t) => t.id === getLook().base)?.name ?? "theme"}` : `${BUILTIN_THEMES.find((t) => t.id === getLook().base)?.name ?? ""}`;
    for (const b of nav.querySelectorAll<HTMLElement>("button[data-area]")) {
      const id = b.dataset["area"] as AreaId;
      b.classList.toggle("has-mod", defs.some((d) => d.area === id && d.modified()));
    }
    updatePreview?.(ctx.settings);
    renderContrast();
    renderPresetBar();
  }

  /** The preset in use: its name, whether the current setup differs, and update / revert. */
  function renderPresetBar(): void {
    const p = activePreset();
    if (!p) {
      presetBar.replaceChildren();
      presetBar.hidden = true;
      return;
    }
    presetBar.hidden = false;
    const changed = presetModified(p, getLook(), ctx.settings);
    const parts: (HTMLElement | string)[] = [el("span", { className: "sms-presetbar-name", title: p.builtIn ? "Built-in preset" : "Your preset" }, el("span", { className: "sms-presetbar-k" }, "Preset"), p.name), changed ? el("span", { className: "sms-presetbar-mod" }, "Unsaved changes") : el("span", { className: "sms-presetbar-ok" }, "Saved")];
    if (changed) {
      const update = el("button", { type: "button", className: "sms-mini is-accent", disabled: p.builtIn, title: p.builtIn ? "Built-in presets can't be overwritten: use Save as new" : `Overwrite “${p.name}” with the current setup` }, "Update preset");
      let armed = false;
      update.addEventListener("click", () => {
        if (!armed) {
          armed = true;
          update.textContent = `Overwrite “${p.name}”?`;
          update.classList.add("is-danger");
          setTimeout(() => {
            armed = false;
            update.textContent = "Update preset";
            update.classList.remove("is-danger");
          }, 4000);
          return;
        }
        try {
          updatePreset(p.id, cloneLook(getLook()), ctx.settings);
          if (area === "presets") renderEditor();
          renderPresetBar();
        } catch (e) {
          update.textContent = e instanceof Error ? e.message : String(e);
        }
      });
      const revert = el("button", { type: "button", className: "sms-mini", title: `Go back to “${p.name}” as saved` }, "Revert");
      revert.addEventListener("click", () => {
        remember("revert");
        applyPreset(p, false);
        afterChange();
      });
      parts.push(update, revert);
    }
    presetBar.replaceChildren(...parts);
  }

  function renderNav(): void {
    nav.replaceChildren(
      ...AREAS.map((a) => {
        const b = el("button", { type: "button", "data-area": a.id, "aria-current": String(a.id === area && !query) }, el("b", null, a.label), el("span", null, a.hint));
        b.addEventListener("click", () => {
          area = a.id;
          query = search.value = "";
          renderNav();
          renderEditor();
          if ((a.id === "environment" || a.id === "skin") && mode !== "gameplay") setMode("gameplay"); // their controls only show in the gameplay preview
          if (a.id === "lyrics" && mode !== "lyrics") setMode("lyrics");
        });
        return b;
      }),
    );
  }

  function scopeBar(): HTMLElement {
    const bar = el("div", { className: "sms-scope" });
    const segs = el("div", { className: "sms-seg", role: "group", "aria-label": "Layer" });
    for (const s of [{ id: "global" as Scope, label: "Global" }, ...SCREENS]) {
      const b = el("button", { type: "button", "aria-pressed": String(scope === s.id) }, s.label);
      const ov = s.id !== "global" && getLook().screens[s.id as ScreenId] && !getLook().screens[s.id as ScreenId]!.inherit;
      if (ov) b.classList.add("has-mod");
      b.addEventListener("click", () => {
        scope = s.id;
        renderEditor();
        const m = s.id === "menus" ? "client" : s.id === "global" ? mode : (s.id as PreviewMode);
        if (m !== mode) setMode(m);
      });
      segs.append(b);
    }
    bar.append(segs);
    if (scope !== "global") {
      const sc = scope;
      const lay = getLook().screens[sc];
      const inherit = !lay || lay.inherit;
      const info = el("p", { className: "sms-desc" }, inherit ? `${SCREENS.find((x) => x.id === sc)!.label} uses the global look. Changing anything below gives it its own override for that property.` : `${SCREENS.find((x) => x.id === sc)!.label} has its own overrides (marked). Everything else still comes from the global look.`);
      const useGlobal = el("button", { type: "button", className: "sms-mini" }, inherit ? "Customize this screen" : "Use global look");
      useGlobal.addEventListener("click", () => editLook(`inherit.${sc}`, (l) => (screenLayer(l, sc).inherit = !inherit)));
      const clear = el("button", { type: "button", className: "sms-mini" }, "Clear overrides");
      clear.addEventListener("click", () => editLook(`clear.${sc}`, (l) => delete l.screens[sc]));
      clear.hidden = !lay;
      bar.append(el("div", { className: "sms-scope-info" }, info, useGlobal, clear));
    }
    return bar;
  }

  function renderEditor(): void {
    syncs.length = 0;
    const list = query ? defs.filter((d) => `${d.label} ${d.desc} ${d.group ?? ""}`.toLowerCase().includes(query)) : defs.filter((d) => d.area === area);
    const a = AREAS.find((x) => x.id === area)!;
    const head = el("div", { className: "sms-area-head" });
    if (query) head.append(el("h2", null, `Results for “${query}”`), el("span", { className: "sms-desc" }, `${list.length} setting${list.length === 1 ? "" : "s"}`));
    else {
      const resetArea = el("button", { type: "button", className: "sms-mini" }, scope !== "global" && a.scoped ? "Reset this screen's overrides here" : "Reset area");
      resetArea.addEventListener("click", () => {
        remember(`resetarea.${area}`);
        for (const d of defs.filter((x) => x.area === area && x.modified())) d.reset();
      });
      head.append(el("h2", null, a.label), el("span", { className: "sms-desc" }, a.hint), resetArea);
    }
    const nodes: HTMLElement[] = [head];
    if (!query && a.scoped) nodes.push(scopeBar());
    if (!query && area === "presets") nodes.push(presetsView());
    if (!query && area === "lyrics") {
      const le = mountLyricsEditor({ settings: () => ctx.settings, edit: editSettings });
      syncs.push(le.sync);
      nodes.push(le.el, el("h3", { className: "sms-group" }, "Lyrics page and sources"));
    }
    if (!query && area === "skin") {
      head.lastElementChild?.remove(); // the skin editor has its own resets
      nodes.push(skinEditor().el);
    }
    if (!query && area === "colours") nodes.push(colourTools());
    if (!query && area === "gameplay") nodes.push(el("p", { className: "sms-desc sms-note" }, "Lane, hit-line and judgement colours are in Colours → Gameplay (use the Gameplay layer to change them only in game)."));
    let group = "";
    for (const d of list) {
      if (!query && d.group && d.group !== group) {
        group = d.group;
        nodes.push(el("h3", { className: "sms-group" }, group));
      }
      if (query) nodes.push(el("span", { className: "sms-crumb" }, AREAS.find((x) => x.id === d.area)!.label));
      const b = d.build();
      syncs.push(b.sync);
      nodes.push(b.el);
    }
    if (query && !list.length) nodes.push(el("p", { className: "sms-desc" }, "No settings match. Try “colour”, “font”, “lane”, “blur”…"));
    editor.replaceChildren(...nodes);
    editor.scrollTop = 0;
    afterChange();
  }

  // ---------- Colour tools: harmony, derived surfaces, palette files, contrast ----------
  function colourTools(): HTMLElement {
    const harmony = (kind: "analogous" | "complementary" | "triad" | "split") => {
      const acc = parseColor(resolvedHex(getLook(), scope).accent)!;
      const [d2, d3] = kind === "analogous" ? [-40, 40] : kind === "complementary" ? [180, 160] : kind === "triad" ? [120, 240] : [150, 210];
      editLook(`harmony`, (l) => {
        const t = scope === "global" ? l.global.tokens : screenLayer(l, scope).tokens;
        t.accent2 = toHex(rotateHue(acc, d2));
        t.accent3 = toHex(rotateHue(acc, d3));
      });
    };
    const hs = el("div", { className: "sms-seg" }, ...(["analogous", "complementary", "triad", "split"] as const).map((k) => {
      const b = el("button", { type: "button" }, k[0]!.toUpperCase() + k.slice(1));
      b.addEventListener("click", () => harmony(k));
      return b;
    }));
    const derive = el("button", { type: "button", className: "sms-mini" }, "Derive surfaces from background");
    derive.addEventListener("click", () =>
      editLook("derive", (l) => {
        const t = scope === "global" ? l.global.tokens : screenLayer(l, scope).tokens;
        Object.assign(t, { bg2: { link: "bg", l: -0.03 }, sidebar: { link: "bg", l: -0.03 }, surface: { link: "bg", l: 0.05 }, surface2: { link: "bg", l: 0.1 } });
      }),
    );
    const exp = el("button", { type: "button", className: "sms-mini" }, "Export palette");
    exp.addEventListener("click", () => download("spotify-mania-palette.json", exportPalette(layerFor(getLook(), scope).tokens)));
    const imp = el("button", { type: "button", className: "sms-mini" }, "Import palette…");
    const msg = el("span", { className: "sms-link" });
    imp.addEventListener("click", async () => {
      const f = await ctx.pickFile(".json,application/json");
      if (!f) return;
      try {
        const tokens = importPalette(await f.text());
        editLook("palette", (l) => Object.assign(scope === "global" ? l.global.tokens : screenLayer(l, scope).tokens, tokens));
        msg.textContent = `Imported ${Object.keys(tokens).length} colours.`;
      } catch (e) {
        msg.textContent = e instanceof Error ? e.message : String(e);
      }
    });
    return el(
      "div",
      { className: "sms-tools" },
      el("div", { className: "sms-toolrow" }, el("span", { className: "sms-label" }, "Accent harmony"), hs),
      el("div", { className: "sms-toolrow" }, derive, exp, imp, msg),
    );
  }

  function renderContrast(): void {
    const h = resolvedHex(getLook(), scope);
    const C = (k: TokenId) => parseColor(h[k])!;
    const checks: [string, number, number][] = [
      ["Text on background", contrast(C("text"), C("bg")), 4.5],
      ["Text on surface", contrast(C("text"), C("surface2")), 4.5],
      ["Muted text on background", contrast(C("muted"), C("bg")), 3],
      ["Accent on background", contrast(C("accent"), C("bg")), 3],
      ["Button text on accent", contrast(C("onAccent"), C("accent")), 4.5],
    ];
    contrastBox.replaceChildren(
      el("h3", { className: "sms-group" }, `Readability${scope !== "global" ? ` · ${SCREENS.find((s) => s.id === scope)?.label}` : ""}`),
      ...checks.map(([label, ratio, need]) =>
        el("div", { className: `sms-check ${ratio >= need ? "is-ok" : "is-low"}` }, el("span", null, label), el("b", null, `${ratio.toFixed(1)}:1`), el("i", null, ratio >= need * 1.5 ? "Great" : ratio >= need ? "OK" : "Low")),
      ),
    );
  }

  // ---------- Presets ----------
  function swatchStrip(p: Preset): HTMLElement {
    const strip = el("span", { className: "sms-strip" });
    if (p.look) {
      const h = resolvedHex(p.look, "global");
      for (const k of ["bg", "surface2", "accent", "accent2", "accent3", "lane1", "lane2"] as TokenId[]) strip.append(el("i", { style: `background:${h[k]}` }));
    } else strip.append(el("em", null, `${SKINS.find((s) => s.id === p.gameplay?.noteSkin)?.name ?? "Current"} skin`));
    return strip;
  }

  function applyPreset(p: Preset, temporary: boolean): void {
    if (p.look) setLook(cloneLook(p.look), !temporary);
    if (p.gameplay) {
      const next = sanitizeSettings({ ...ctx.settings, ...p.gameplay });
      if (temporary) updatePreview?.(next);
      else ctx.setSettings(next);
    }
  }

  function presetsView(): HTMLElement {
    const wrap = el("div", { className: "sms-presets" });
    const filters = el("div", { className: "sms-seg" }, ...([["all", "All"], ["theme", "Themes"], ["gameplay", "Gameplay"], ["combined", "Combined"], ["fav", "★ Favourites"]] as const).map(([v, t]) => {
      const b = el("button", { type: "button", "aria-pressed": String(presetFilter === v) }, t);
      b.addEventListener("click", () => ((presetFilter = v), renderEditor()));
      return b;
    }));
    const importBtn = el("button", { type: "button", className: "sms-mini" }, "Import preset…");
    const msg = el("span", { className: "sms-link" });
    importBtn.addEventListener("click", async () => {
      const f = await ctx.pickFile(".json,application/json");
      if (!f) return;
      try {
        const { preset, warnings } = importPreset(await f.text());
        savePreset(preset);
        msg.textContent = `Imported “${preset.name}”.${warnings.length ? ` ${warnings.join(" ")}` : ""}`;
        renderEditor();
      } catch (e) {
        msg.textContent = e instanceof Error ? e.message : String(e);
      }
    });
    const all = listPresets().filter((p) => (presetFilter === "all" ? true : presetFilter === "fav" ? p.favourite : p.kind === presetFilter));
    const cats = [...new Set(all.map((p) => p.category))];
    const grid = el("div", { className: "sms-pgrid" });
    for (const cat of cats) {
      grid.append(el("h3", { className: "sms-group" }, cat));
      for (const p of all.filter((x) => x.category === cat)) grid.append(presetCard(p));
    }
    if (!all.length) grid.append(el("p", { className: "sms-desc" }, presetFilter === "fav" ? "No favourites yet: star a preset to pin it here." : "No presets here yet."));
    wrap.append(el("div", { className: "sms-toolrow" }, filters, importBtn, msg), grid);
    return wrap;
  }

  function presetCard(p: Preset): HTMLElement {
    const star = el("button", { type: "button", className: `sms-star${p.favourite ? " is-on" : ""}`, title: p.favourite ? "Remove from favourites" : "Add to favourites", "aria-label": "Favourite" }, p.favourite ? "★" : "☆");
    star.addEventListener("click", () => (toggleFavourite(p), renderEditor()));
    const apply = el("button", { type: "button", className: "smania-btn is-play" }, "Apply");
    apply.addEventListener("click", () => {
      remember("preset");
      stopTrying(false);
      applyPreset(p, false);
      setActivePreset(p.id);
      afterChange();
      if (area === "presets") renderEditor();
    });
    const tryBtn = el("button", { type: "button", className: "sms-mini" }, "Try");
    tryBtn.addEventListener("click", () => {
      if (!trying) trying = { name: p.name, look: cloneLook(getLook()), settings: ctx.settings };
      else setLook(trying.look, false);
      trying.name = p.name;
      applyPreset(p, true);
      showBanner();
    });
    const dup = el("button", { type: "button", className: "sms-mini" }, "Duplicate");
    dup.addEventListener("click", () => (duplicatePreset(p), renderEditor()));
    const exp = el("button", { type: "button", className: "sms-mini" }, "Export");
    const lock = lockOf("preset", p.id);
    if (lock) {
      apply.disabled = true;
      apply.textContent = "Locked";
      apply.title = `Unlock with the achievement “${lock.title}”: ${lock.desc}`;
      dup.disabled = true;
      exp.disabled = true;
    }
    exp.addEventListener("click", () => download(`${p.name.replace(/[^\w-]+/g, "-").toLowerCase() || "preset"}.smania-preset.json`, exportPreset(p)));
    const extra: HTMLElement[] = [];
    const inUse = activePreset()?.id === p.id;
    if (!p.builtIn) {
      const over = el("button", { type: "button", className: "sms-mini", title: "Replace this preset's contents with your current setup" }, "Overwrite with current");
      let armedOver = false;
      over.addEventListener("click", () => {
        if (!armedOver) {
          armedOver = true;
          over.textContent = "Confirm overwrite";
          over.classList.add("is-danger");
          return;
        }
        updatePreset(p.id, cloneLook(getLook()), ctx.settings);
        setActivePreset(p.id);
        renderEditor();
        renderPresetBar();
      });
      extra.push(over);
      const ren = el("button", { type: "button", className: "sms-mini" }, "Rename");
      ren.addEventListener("click", () => {
        const input = el("input", { type: "text", className: "sms-hex", value: p.name, "aria-label": "Preset name" });
        ren.replaceWith(input);
        input.focus();
        input.select();
        const commit = () => (renamePreset(p.id, input.value), renderEditor());
        input.addEventListener("change", commit);
        input.addEventListener("blur", commit);
      });
      const del = el("button", { type: "button", className: "sms-mini is-danger" }, "Delete");
      let armed = false;
      del.addEventListener("click", () => {
        if (!armed) {
          armed = true;
          del.textContent = "Confirm delete";
          return;
        }
        deletePreset(p.id);
        renderEditor();
      });
      extra.push(ren, del);
    }
    const card = el(
      "div",
      { className: `sms-pcard${inUse ? " is-active" : ""}`, "data-kind": p.kind, title: "Click to preview · right-click for more" },
      el("div", { className: "sms-pcard-top" }, swatchStrip(p), star),
      el("b", null, p.name, inUse ? el("span", { className: "sms-inuse" }, presetModified(p, getLook(), ctx.settings) ? "In use · changed" : "In use") : ""),
      el("span", { className: "sms-desc" }, `${p.kind === "theme" ? "Theme" : p.kind === "gameplay" ? "Gameplay setup" : "Theme + gameplay"}${p.builtIn ? " · built-in" : ""}${lock ? ` · 🔒 achievement “${lock.title}”` : ""}`),
      el("div", { className: "sms-pcard-actions" }, apply, tryBtn, dup, exp, ...extra),
    );
    // Clicking the card itself previews it (Try); its buttons keep their own actions.
    card.addEventListener("click", (e) => {
      if (!(e.target as Element).closest("button, input")) tryBtn.click();
    });
    // Right-click: the card's own buttons as a menu (same handlers, locks and two-step confirmations).
    bindContextMenu(card, () => {
      const twoStep = /^(Delete|Overwrite with current)$/;
      const items: MenuEntry[] = [...card.querySelectorAll<HTMLButtonElement>(".sms-pcard-actions button")].map((b) => {
        const label = b.textContent ?? "";
        const confirm = twoStep.test(label);
        return { label, icon: label === "Apply" ? "✓" : label === "Try" ? "◐" : "", disabled: b.disabled ? b.title || true : false, danger: confirm, ...(confirm ? { confirm: `Click again: ${label.toLowerCase()}` } : {}), action: () => (b.click(), confirm && b.click()) };
      });
      items.push("-", { label: p.favourite ? "Remove from favourites" : "Add to favourites", icon: p.favourite ? "★" : "☆", action: () => star.click() });
      return items;
    });
    return card;
  }

  function showBanner(): void {
    if (!trying) {
      banner.hidden = true;
      return;
    }
    const keep = el("button", { type: "button", className: "smania-btn is-play" }, "Keep it");
    keep.addEventListener("click", () => {
      remember("try");
      setLook(getLook(), true);
      const previewed = trying;
      trying = null;
      if (previewed) {
        const p = listPresets().find((x) => x.name === previewed.name);
        if (p?.gameplay) ctx.setSettings(sanitizeSettings({ ...ctx.settings, ...p.gameplay }));
        if (p) setActivePreset(p.id);
      }
      showBanner();
      afterChange();
    });
    const cancel = el("button", { type: "button", className: "smania-btn" }, "Cancel");
    cancel.addEventListener("click", () => stopTrying(true));
    banner.replaceChildren(el("span", null, `Trying “${trying.name}”: nothing is saved until you keep it.`), keep, cancel);
    banner.hidden = false;
  }

  function stopTrying(revert: boolean): void {
    if (!trying) return;
    if (revert) {
      setLook(trying.look, true);
      updatePreview?.(trying.settings);
    }
    trying = null;
    showBanner();
    afterChange();
  }

  // ---------- Save as preset ----------
  saveBtn.addEventListener("click", () => {
    const name = el("input", { type: "text", className: "sms-hex", placeholder: "Preset name", "aria-label": "Preset name" });
    const kind = el("select", { className: "sms-select", "aria-label": "What to save" }, el("option", { value: "theme" }, "Theme (colours, fonts, interface, backgrounds)"), el("option", { value: "gameplay" }, "Gameplay setup (skin, playfield, effects, HUD)"), el("option", { value: "combined" }, "Both"));
    const cat = el("select", { className: "sms-select", "aria-label": "Category" }, ...PRESET_CATEGORIES.map((x) => el("option", { value: x }, x)));
    cat.value = "Custom";
    const ok = el("button", { type: "button", className: "smania-btn is-play" }, "Save");
    const cancel = el("button", { type: "button", className: "smania-btn" }, "Cancel");
    const msg = el("span", { className: "sms-link" });
    ok.addEventListener("click", () => {
      try {
        const k = kind.value as PresetKind;
        const saved = savePreset({ name: name.value || "My preset", kind: k, category: cat.value, favourite: false, ...(k !== "gameplay" ? { look: cloneLook(getLook()) } : {}), ...(k !== "theme" ? { gameplay: pickGameplay(ctx.settings) } : {}) });
        setActivePreset(saved.id);
        banner.hidden = true;
        area = "presets";
        renderNav();
        renderEditor();
      } catch (e) {
        msg.textContent = e instanceof Error ? e.message : String(e);
      }
    });
    cancel.addEventListener("click", () => (banner.hidden = true));
    const cur = activePreset();
    if (cur) {
      kind.value = cur.kind;
      name.value = cur.builtIn ? `${cur.name} (custom)` : `${cur.name} copy`;
    }
    banner.replaceChildren(el("span", null, "Save current setup as a new preset"), name, kind, cat, ok, cancel, msg);
    banner.hidden = false;
    name.focus();
  });

  // ---------- Preview ----------
  function setMode(m: PreviewMode): void {
    mode = m;
    previewBox.dataset["mode"] = m;
    disposePreview?.();
    disposePreview = null;
    updatePreview = null;
    previewControls = null;
    for (const b of previewTabs.querySelectorAll<HTMLElement>("button")) b.setAttribute("aria-selected", String(b.dataset["mode"] === m));
    previewBox.replaceChildren();
    if (m === "gameplay") {
      const host = el("div", { className: "sms-pv-game smania-game" });
      previewBox.append(host);
      try {
        const p = mountPreview(host, ctx.settings, {
          // Hit sounds of the skin being edited (only while the Skin area is open).
          onJudgement: (lane, j, part, combo) => {
            const snd = area === "skin" ? skinEd?.sounds : null;
            if (!snd) return;
            if (j === "miss") snd.miss();
            else if (part === "tail") snd.holdEnd(lane);
            else snd.hit(lane);
            snd.combo(combo);
          },
        });
        previewControls = p.controls;
        skinEd?.applyPreview();
        // The gameplay background layer, as the game screen mounts it.
        const unBg = mountBackground(host, "gameplay", true);
        updatePreview = (s) => p.update(s);
        disposePreview = () => (p.dispose(), unBg());
      } catch (e) {
        host.append(el("p", { className: "sms-desc" }, `Preview unavailable: ${e instanceof Error ? e.message : String(e)}`));
      }
    } else if (m === "lyrics") {
      const host = el("div", { className: "sms-pv-lyrics" });
      previewBox.append(host);
      const p = mountLyricsPreview(host, ctx.settings);
      updatePreview = (s) => p.update(s);
      disposePreview = () => p.dispose();
    } else previewBox.append(mock(m));
  }
  for (const p of PREVIEWS) {
    const b = el("button", { type: "button", role: "tab", "data-mode": p.id }, p.label);
    b.addEventListener("click", () => setMode(p.id));
    previewTabs.append(b);
  }

  // ---------- Keys ----------
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) undoBtn.click();
    else if ((k === "z" && e.shiftKey) || k === "y") redoBtn.click();
    else return;
    e.preventDefault();
  };
  undoBtn.addEventListener("click", () => {
    const s = undo.pop();
    if (!s) return;
    redo.push(snap());
    lastKey = "";
    restore(s);
  });
  redoBtn.addEventListener("click", () => {
    const s = redo.pop();
    if (!s) return;
    undo.push(snap());
    lastKey = "";
    restore(s);
  });
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    renderNav();
    renderEditor();
  });
  done.addEventListener("click", () => ctx.go.settings());
  window.addEventListener("keydown", onKey);
  const offEsc = ctx.keys({ Escape: () => (trying ? stopTrying(true) : ctx.go.settings()) });

  renderNav();
  renderEditor();
  setMode("client");
  return () => {
    skinEd?.dispose();
    stopTrying(true);
    window.removeEventListener("keydown", onKey);
    offEsc();
    disposePreview?.();
  };
}

// ---------- Static previews (real classes, so the look applies exactly as in the app) ----------

function mock(m: Exclude<PreviewMode, "gameplay">): HTMLElement {
  const art = (letter: string, cls: string) => el("div", { className: `${cls} is-sleeve` }, letter);
  if (m === "client") {
    const navItem = (v: string, t: string, cur = false) => el("button", { type: "button", className: "sm-nav-item", "data-v": v, "aria-current": String(cur), tabindex: "-1" }, t);
    const track = (n: string, a: string, now = false) =>
      el("div", { className: `sm-track${now ? " is-now" : ""}`, "data-uri": "" }, art(n[0]!, "sm-track-art"), el("span", { className: "sm-track-main" }, el("span", { className: "sm-track-title" }, n), el("span", { className: "sm-track-sub" }, a)), el("span", { className: "sm-track-album" }, "Preview Album"), el("span", { className: "sm-track-charts has" }, "2 charts"), el("span", { className: "sm-track-time" }, "3:12"), el("span"));
    return el(
      "div",
      { className: "sms-mock sms-mock-client" },
      el("nav", { className: "sm-rail" }, logo("sm-rail-mark"), navItem("home", "Home", true), navItem("search", "Search"), navItem("library", "Library"), navItem("play", "Play")),
      el("div", { className: "sm-page" }, el("div", { className: "smania-kicker" }, "Playlist"), el("h1", { className: "sm-head-title" }, "Night Drive"), el("div", { className: "sm-tracks" }, track("Neon Rain", "The Lanes", true), track("Afterglow", "Combo Club"), track("Midnight Run", "Perfect Hit"))),
      el("div", { className: "sm-player" }, el("div", { className: "sm-pb" }, el("div", { className: "sm-pb-left" }, art("N", "sm-pb-img"), el("div", { className: "sm-pb-meta" }, el("b", { className: "sm-pb-title" }, "Neon Rain"), el("span", { className: "sm-pb-artist" }, "The Lanes"))), el("div", { className: "sm-pb-center" }, el("button", { type: "button", className: "sm-pb-play", tabindex: "-1" }, "❚❚")), el("div", { className: "sm-pb-right" }, el("button", { type: "button", className: "smania-btn is-play sm-pb-chart", tabindex: "-1" }, "Play chart")))),
    );
  }
  if (m === "select") {
    const row = (t: string, a: string, sel = false) => el("div", { className: `smania-wheel-row${sel ? " is-selected" : ""}` }, art(t[0]!, "smania-wheel-art"), el("div", { className: "smania-wheel-text" }, el("span", { className: "smania-wheel-title" }, t), el("span", { className: "smania-wheel-sub" }, a)), el("span", { className: `smania-tag ${sel ? "is-chart" : "is-none"}` }, sel ? "5 charts" : "No chart"));
    const diff = (d: string, lv: string, on = false) => el("button", { type: "button", className: "smania-diff-btn", "data-diff": d.toLowerCase(), "aria-pressed": String(on), style: "--lv:.5", tabindex: "-1" }, el("b", null, d), el("span", null, lv), el("i", null, "GEN"));
    return el(
      "div",
      { className: "sms-mock sms-mock-select smania-select" },
      el("div", { className: "sms-mock-wheel" }, row("Afterglow", "Combo Club"), row("Neon Rain", "The Lanes", true), row("Midnight Run", "Perfect Hit")),
      el("div", { className: "smania-detail is-same" }, el("div", { className: "smania-kicker" }, "Night Drive"), el("h1", { className: "smania-detail-title" }, "Neon Rain"), el("div", { className: "smania-detail-sub" }, "The Lanes"), el("div", { className: "smania-diffs" }, diff("Easy", "Lv 2"), diff("Normal", "Lv 4", true), diff("Expert", "Lv 7")), el("div", { className: "smania-detail-actions" }, el("button", { type: "button", className: "smania-btn is-play", tabindex: "-1" }, "Play"))),
    );
  }
  if (m === "results") {
    const j = (k: string, n: string, w: number) => el("div", { className: "smania-judge" }, el("span", { className: "smania-judge-count", style: `color:var(--sm-j-${k})` }, n), el("span", { className: "smania-judge-label" }, k), el("span", { className: "smania-judge-bar" }, el("i", { style: `width:${w}%;background:var(--sm-j-${k})` })));
    return el(
      "div",
      { className: "sms-mock smania-results" },
      el("div", { className: "smania-results-grade" }, el("div", { className: "smania-grade is-s" }, "S"), el("div", { className: "smania-tag is-chart" }, "Full combo")),
      el("div", { className: "smania-results-body" }, el("h1", { className: "smania-detail-title" }, "Neon Rain"), el("div", { className: "smania-results-score" }, "968,420"), el("div", { className: "smania-judges" }, j("perfect", "412", 82), j("great", "61", 12), j("good", "9", 2), j("miss", "0", 0))),
    );
  }
  // Startup screen: static composition with the real classes, plus a replay of the real one.
  const replay = el("button", { type: "button", className: "smania-btn" }, "Replay startup screen");
  const themed = document.documentElement.classList.contains("smania-theme");
  replay.disabled = !themed;
  replay.title = themed ? "Plays the real startup screen now (click or press a key to skip)." : "Needs the spotify!mania theme in Spotify.";
  replay.addEventListener("click", () => startBootScreen());
  return el("div", { className: "sms-mock sms-mock-boot" }, el("div", { className: "sms-boot-card" }, logo(), el("div", { className: "sms-boot-lanes" }, el("i"), el("i"), el("i"), el("i"))), replay);
}

