// Presets: saved looks (themes), gameplay configurations, or both.
// Stored locally in a versioned envelope; imports are size-limited and fully
// re-validated (looks through sanitizeLook, gameplay through sanitizeSettings),
// so a shared file can never inject code or break the client.

import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "../settings/settings.ts";
import { BUILTIN_THEMES, TOKEN_IDS, sanitizeLook, sanitizeToken, themeLook, type Look, type TokenId, type TokenValue } from "./look.ts";

/** Settings that make up a "gameplay configuration" (look and feel of play, not timing or keys). */
export const GAMEPLAY_KEYS = [
  "noteSkin", "laneWidth", "laneGap", "heightRatio", "hitLine", "playfieldX", "laneOpacity", "noteScale", "holdStyle",
  "laneBackgrounds", "effects", "hitEffects", "particles", "glow", "showJudgement", "showOffset", "showCombo", "showScore",
  "showAccuracy", "judgementScale", "judgementY", "comboY", "judgementX", "comboX", "scoreSide", "scoreAlign", "hudScale", "nowPlayingScale", "beatPulse",
] as const satisfies readonly (keyof Settings)[];
export type GameplayConfig = Partial<Pick<Settings, (typeof GAMEPLAY_KEYS)[number]>>;

export type PresetKind = "theme" | "gameplay" | "combined";
export const PRESET_CATEGORIES = ["Dark", "Light", "Colourful", "Minimal", "Accessible", "Competitive", "Showy", "Custom"] as const;

export interface Preset {
  id: string;
  name: string;
  kind: PresetKind;
  category: string;
  favourite: boolean;
  builtIn: boolean;
  look?: Look;
  gameplay?: GameplayConfig;
  updatedAt: number;
}

export const PRESET_FORMAT = "spotify-mania-preset";
export const PALETTE_FORMAT = "spotify-mania-palette";
const KEY = "spotify-mania:presets";
const MAX_IMPORT_BYTES = 200_000;
const MAX_PRESETS = 200;

export function pickGameplay(s: Settings): GameplayConfig {
  return Object.fromEntries(GAMEPLAY_KEYS.map((k) => [k, s[k]])) as GameplayConfig;
}

/** Validates gameplay values by running them through the settings sanitiser. */
export function sanitizeGameplay(raw: unknown): GameplayConfig {
  const r = typeof raw === "object" && raw && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const clean = sanitizeSettings({ ...DEFAULT_SETTINGS, ...Object.fromEntries(GAMEPLAY_KEYS.filter((k) => k in r).map((k) => [k, r[k]])) });
  return Object.fromEntries(GAMEPLAY_KEYS.filter((k) => k in r).map((k) => [k, clean[k]])) as GameplayConfig;
}

const BUILTIN_GAMEPLAY: { id: string; name: string; category: string; gameplay: GameplayConfig }[] = [
  { id: "gp-default", name: "Standard", category: "Custom", gameplay: pickGameplay(DEFAULT_SETTINGS) },
  { id: "gp-competitive", name: "Competitive", category: "Competitive", gameplay: { noteSkin: "minimal", effects: "reduced", particles: false, glow: 0, laneBackgrounds: false, beatPulse: false, hitLine: 0.12, judgementScale: 0.85 } },
  { id: "gp-showtime", name: "Showtime", category: "Showy", gameplay: { noteSkin: "neon", effects: "full", particles: true, glow: 1, hitEffects: true, beatPulse: true, judgementScale: 1.2 } },
  { id: "gp-arrows", name: "Arrow Classic", category: "Custom", gameplay: { noteSkin: "arrows", noteScale: 1, laneGap: 6, hitLine: 0.16 } },
];

function builtIns(favs: Set<string>): Preset[] {
  return [
    ...BUILTIN_THEMES.map((t) => ({ id: `theme-${t.id}`, name: t.name, kind: "theme" as const, category: t.category, favourite: favs.has(`theme-${t.id}`), builtIn: true, look: themeLook(t.id), updatedAt: 0 })),
    ...BUILTIN_GAMEPLAY.map((g) => ({ id: g.id, name: g.name, kind: "gameplay" as const, category: g.category, favourite: favs.has(g.id), builtIn: true, gameplay: g.gameplay, updatedAt: 0 })),
  ];
}

interface Stored {
  version: 1;
  presets: Preset[];
  favourites: string[];
}

function read(): Stored {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "null") as Partial<Stored> | null;
    if (!raw || raw.version !== 1) return { version: 1, presets: [], favourites: [] };
    return {
      version: 1,
      presets: (Array.isArray(raw.presets) ? raw.presets : []).map(sanitizePreset).filter((p): p is Preset => !!p).slice(0, MAX_PRESETS),
      favourites: (Array.isArray(raw.favourites) ? raw.favourites : []).filter((x): x is string => typeof x === "string").slice(0, 100),
    };
  } catch {
    return { version: 1, presets: [], favourites: [] };
  }
}

function write(s: Stored): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
  } catch {
    throw new Error("Couldn't save presets (storage is full or blocked).");
  }
}

const newId = () => `p-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

function sanitizePreset(raw: unknown): Preset | null {
  if (typeof raw !== "object" || !raw) return null;
  const r = raw as Record<string, unknown>;
  const kind = (["theme", "gameplay", "combined"] as const).find((k) => k === r["kind"]);
  if (!kind) return null;
  const name = typeof r["name"] === "string" ? r["name"].replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) : "";
  const p: Preset = {
    id: typeof r["id"] === "string" && /^p-[a-z0-9-]{1,40}$/.test(r["id"]) ? r["id"] : newId(),
    name: name || "Untitled",
    kind,
    category: typeof r["category"] === "string" && (PRESET_CATEGORIES as readonly string[]).includes(r["category"]) ? r["category"] : "Custom",
    favourite: r["favourite"] === true,
    builtIn: false,
    updatedAt: typeof r["updatedAt"] === "number" && Number.isFinite(r["updatedAt"]) ? r["updatedAt"] : Date.now(),
  };
  if (kind !== "gameplay") p.look = sanitizeLook(r["look"]);
  if (kind !== "theme") p.gameplay = sanitizeGameplay(r["gameplay"]);
  return p;
}

export function listPresets(): Preset[] {
  const s = read();
  return [...builtIns(new Set(s.favourites)), ...s.presets];
}

export function savePreset(p: Omit<Preset, "id" | "builtIn" | "updatedAt"> & { id?: string }): Preset {
  const s = read();
  const clean = sanitizePreset({ ...p, id: p.id, updatedAt: Date.now() });
  if (!clean) throw new Error("Invalid preset.");
  const i = s.presets.findIndex((x) => x.id === clean.id);
  if (i >= 0) s.presets[i] = clean;
  else {
    if (s.presets.length >= MAX_PRESETS) throw new Error(`You can keep up to ${MAX_PRESETS} presets. Delete some first.`);
    s.presets.push(clean);
  }
  write(s);
  return clean;
}

export function deletePreset(id: string): void {
  const s = read();
  s.presets = s.presets.filter((p) => p.id !== id);
  write(s);
  if (activePresetId() === id) setActivePreset(null);
}

/**
 * Overwrites a custom preset's contents with the given look/settings, keeping
 * its id, name, kind, category and favourite. Built-in presets can't be changed.
 */
export function updatePreset(id: string, look: Look, settings: Settings): Preset {
  const p = read().presets.find((x) => x.id === id);
  if (!p) throw new Error("Built-in presets can't be overwritten. Use Save as new instead.");
  return savePreset({ id: p.id, name: p.name, kind: p.kind, category: p.category, favourite: p.favourite, ...(p.kind !== "gameplay" ? { look } : {}), ...(p.kind !== "theme" ? { gameplay: pickGameplay(settings) } : {}) });
}

// ---------- Active preset (the one last applied or saved) ----------
const ACTIVE_KEY = "spotify-mania:active-preset";

export function activePresetId(): string | null {
  try {
    return globalThis.localStorage?.getItem(ACTIVE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function setActivePreset(id: string | null): void {
  try {
    if (id) globalThis.localStorage?.setItem(ACTIVE_KEY, id);
    else globalThis.localStorage?.removeItem(ACTIVE_KEY);
  } catch {
    /* not persisted */
  }
}

export function activePreset(): Preset | null {
  const id = activePresetId();
  return id ? (listPresets().find((p) => p.id === id) ?? null) : null;
}

/** Stable comparison of a look, ignoring background image ids (images aren't part of shared presets). */
const lookKey = (l: Look) => JSON.stringify({ ...sanitizeLook(l), global: { ...sanitizeLook(l).global, bg: { ...sanitizeLook(l).global.bg, imageId: null } } });

/** True when the current look/settings differ from what the preset would set. */
export function presetModified(p: Preset, look: Look, settings: Settings): boolean {
  if (p.look && lookKey(p.look) !== lookKey(look)) return true;
  if (p.gameplay) for (const [k, v] of Object.entries(p.gameplay)) if (JSON.stringify(settings[k as keyof Settings]) !== JSON.stringify(v)) return true;
  return false;
}

export function renamePreset(id: string, name: string): void {
  const s = read();
  const p = s.presets.find((x) => x.id === id);
  if (!p) return;
  p.name = name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) || p.name;
  p.updatedAt = Date.now();
  write(s);
}

export function duplicatePreset(p: Preset): Preset {
  return savePreset({ name: `${p.name} copy`.slice(0, 60), kind: p.kind, category: p.builtIn ? "Custom" : p.category, favourite: false, ...(p.look ? { look: p.look } : {}), ...(p.gameplay ? { gameplay: p.gameplay } : {}) });
}

export function toggleFavourite(p: Preset): void {
  const s = read();
  if (p.builtIn) {
    s.favourites = s.favourites.includes(p.id) ? s.favourites.filter((x) => x !== p.id) : [...s.favourites, p.id];
  } else {
    const x = s.presets.find((q) => q.id === p.id);
    if (x) x.favourite = !x.favourite;
  }
  write(s);
}

// ---------- Sharing ----------

export function exportPreset(p: Preset): string {
  const look = p.look ? { ...p.look, global: { ...p.look.global, bg: { ...p.look.global.bg, imageId: null } } } : undefined;
  return JSON.stringify({ format: PRESET_FORMAT, version: 1, preset: { name: p.name, kind: p.kind, category: p.category, look, gameplay: p.gameplay } }, null, 2);
}

/** Parses a shared preset. Throws a readable message when it isn't usable. */
export function importPreset(text: string): { preset: Omit<Preset, "id" | "builtIn" | "updatedAt">; warnings: string[] } {
  if (text.length > MAX_IMPORT_BYTES) throw new Error("That file is too large to be a preset.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  const env = raw as { format?: unknown; version?: unknown; preset?: unknown };
  if (env?.format !== PRESET_FORMAT) throw new Error("That file isn't a spotify!mania preset.");
  if (env.version !== 1) throw new Error(`Unsupported preset version (${String(env.version)}).`);
  const p = sanitizePreset({ ...(env.preset as object), id: undefined });
  if (!p) throw new Error("The preset is missing its kind or contents.");
  const warnings: string[] = [];
  const hadImage = JSON.stringify(env.preset).includes("\"imageId\":\"");
  if (p.look) {
    p.look.global.bg.imageId = null;
    for (const s of Object.values(p.look.screens)) if (s?.bg) s.bg.imageId = null;
    if (hadImage) warnings.push("Background images aren't included in shared presets; those backgrounds use their colours instead.");
  }
  const { id: _id, builtIn: _b, updatedAt: _u, ...rest } = p;
  return { preset: rest, warnings };
}

export function exportPalette(tokens: Record<TokenId, TokenValue>): string {
  return JSON.stringify({ format: PALETTE_FORMAT, version: 1, tokens }, null, 2);
}

export function importPalette(text: string): Partial<Record<TokenId, TokenValue>> {
  if (text.length > 50_000) throw new Error("That file is too large to be a palette.");
  let raw: { format?: unknown; version?: unknown; tokens?: unknown };
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (raw?.format !== PALETTE_FORMAT || raw.version !== 1) throw new Error("That file isn't a spotify!mania palette.");
  const out: Partial<Record<TokenId, TokenValue>> = {};
  const t = (raw.tokens ?? {}) as Record<string, unknown>;
  for (const id of TOKEN_IDS) {
    const v = sanitizeToken(t[id]);
    if (v) out[id] = v;
  }
  if (!Object.keys(out).length) throw new Error("The palette has no usable colours.");
  return out;
}
