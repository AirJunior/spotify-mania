// Mod presets: built-in combinations plus your own (localStorage). A preset
// stores the full selection (every mod's settings and the seed), not just names.

import { sanitizeSelection, type ModSelection } from "./registry.ts";

export interface ModPreset {
  name: string;
  selection: ModSelection;
  builtIn?: boolean;
}

const sel = (seed: number, ...mods: [string, Record<string, number | string>?][]): ModSelection => sanitizeSelection({ seed, mods: mods.map(([id, settings]) => ({ id, settings: settings ?? {} })) });

export const BUILTIN_MOD_PRESETS: readonly ModPreset[] = [
  { name: "Classic", selection: sel(1), builtIn: true },
  { name: "Challenge", selection: sel(1, ["fade", { at: 0.6 }], ["precision", { scale: 0.8 }], ["suddenDeath"]), builtIn: true },
  { name: "Speed", selection: sel(1, ["hyper", { speed: 1.8 }]), builtIn: true },
  { name: "Chaos", selection: sel(7, ["chaos", { every: "8", pool: "all" }], ["flash", { intensity: 0.4, reduced: "soft" }]), builtIn: true },
  { name: "Precision", selection: sel(1, ["precision", { scale: 0.6 }]), builtIn: true },
  { name: "Visual", selection: sel(1, ["flash", { intensity: 0.6, reduced: "soft" }], ["sudden", { hide: 0.35 }]), builtIn: true },
];

const KEY = "spotify-mania:mod-presets";
type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const kv = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function userModPresets(store: KV | null = kv()): ModPreset[] {
  try {
    const raw = JSON.parse(store?.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is { name: string; selection: unknown } => !!p && typeof p === "object" && typeof (p as { name?: unknown }).name === "string")
      .map((p) => ({ name: p.name.slice(0, 60), selection: sanitizeSelection(p.selection) }));
  } catch {
    return [];
  }
}

export const allModPresets = (store?: KV | null) => [...BUILTIN_MOD_PRESETS, ...userModPresets(store)];

const write = (list: ModPreset[], store: KV | null = kv()) => {
  try {
    store?.setItem(KEY, JSON.stringify(list.map((p) => ({ name: p.name, selection: p.selection }))));
  } catch {
    /* storage full: not saved */
  }
};

const taken = (name: string, store?: KV | null) => allModPresets(store).some((p) => p.name.toLowerCase() === name.toLowerCase());

/** Saves (or overwrites your own preset of the same name). Built-in names are protected. */
export function saveModPreset(name: string, selection: ModSelection, store?: KV | null): ModPreset {
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error("Give the preset a name.");
  if (BUILTIN_MOD_PRESETS.some((p) => p.name.toLowerCase() === n.toLowerCase())) throw new Error(`“${n}” is a built-in preset; choose another name.`);
  const p = { name: n, selection: sanitizeSelection(selection) };
  write([p, ...userModPresets(store).filter((x) => x.name.toLowerCase() !== n.toLowerCase())].slice(0, 50), store);
  return p;
}

export function renameModPreset(from: string, to: string, store?: KV | null): void {
  const list = userModPresets(store);
  const p = list.find((x) => x.name === from);
  if (!p) throw new Error("Only your own presets can be renamed.");
  const n = to.trim().slice(0, 60);
  if (!n) throw new Error("Give the preset a name.");
  if (n.toLowerCase() !== from.toLowerCase() && taken(n, store)) throw new Error(`There's already a preset called “${n}”.`);
  p.name = n;
  write(list, store);
}

export function duplicateModPreset(name: string, store?: KV | null): ModPreset {
  const src = allModPresets(store).find((x) => x.name === name);
  if (!src) throw new Error("That preset no longer exists.");
  let k = 2;
  while (taken(`${src.name} ${k}`, store)) k++;
  return saveModPreset(`${src.name} ${k}`, src.selection, store);
}

export function deleteModPreset(name: string, store?: KV | null): void {
  if (BUILTIN_MOD_PRESETS.some((p) => p.name === name)) throw new Error("Built-in presets can't be deleted.");
  write(userModPresets(store).filter((x) => x.name !== name), store);
}

export function exportModPreset(p: ModPreset): string {
  return JSON.stringify({ format: "spotify-mania-mods", version: 1, name: p.name, selection: p.selection });
}

/** Reads an exported preset (validated). Throws with a readable message. */
export function importModPreset(text: string): ModPreset {
  let raw: { format?: unknown; name?: unknown; selection?: unknown };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    throw new Error("That isn't a mod preset (not valid JSON).");
  }
  if (raw.format !== "spotify-mania-mods" || typeof raw.name !== "string") throw new Error("That isn't a spotify!mania mod preset.");
  return { name: raw.name.slice(0, 60), selection: sanitizeSelection(raw.selection) };
}
