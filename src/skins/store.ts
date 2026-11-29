// Your skins (localStorage): create from a preset, rename, duplicate, delete,
// favourite, import, export. Presets ("p:<id>") are read-only; editing one makes
// your own copy first, so originals never change. The active skin is the
// noteSkin setting ("p:…", "u:…" or one of the original drawn skins).

import { presetDef, sanitizeSkin, skinAssets, SKIN_PRESETS, type SkinDef } from "./def.ts";

const KEY = "spotify-mania:skins";
export const SKIN_FILE_FORMAT = "spotify-mania-skin";

type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const kv = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

let cache: SkinDef[] | null = null;
const listeners = new Set<() => void>();
export function subscribeSkins(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function load(): SkinDef[] {
  if (cache) return cache;
  let list: SkinDef[] = [];
  try {
    const raw = JSON.parse(kv()?.getItem(KEY) ?? "null") as { skins?: unknown[] } | null;
    if (raw && Array.isArray(raw.skins)) list = raw.skins.map((s, i) => sanitizeSkin(s, `u:recovered-${i}`)).filter((s) => s.id.startsWith("u:"));
  } catch {
    list = []; // corrupted storage: start empty rather than break gameplay
  }
  const seen = new Set<string>();
  return (cache = list.filter((s) => !seen.has(s.id) && seen.add(s.id)));
}
function save(list: SkinDef[]): void {
  cache = list;
  try {
    kv()?.setItem(KEY, JSON.stringify({ v: 1, skins: list }));
  } catch {
    /* storage full or blocked: kept for this session */
  }
  for (const f of [...listeners]) f();
}

export const isSkinDefId = (id: string) => id.startsWith("p:") || id.startsWith("u:");
export const listSkins = (): SkinDef[] => load().slice();

/** A preset or one of your skins; null for an unknown id or an original drawn skin. */
export function getSkinDef(id: string): SkinDef | null {
  if (id.startsWith("p:")) return SKIN_PRESETS.some((p) => `p:${p.id}` === id) ? presetDef(id.slice(2)) : null;
  if (id.startsWith("u:")) return load().find((s) => s.id === id) ?? null;
  return null;
}

const rid = () => `u:${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
export function uniqueName(name: string, list = load()): string {
  const base = name.trim().slice(0, 40) || "My skin";
  if (!list.some((s) => s.name === base)) return base;
  for (let i = 2; ; i++) if (!list.some((s) => s.name === `${base} ${i}`)) return `${base} ${i}`;
}

/** Saves (inserts or replaces) one of your skins. */
export function putSkin(def: SkinDef, now = Date.now()): SkinDef {
  if (!def.id.startsWith("u:")) throw new Error("Presets can't be changed; duplicate one first.");
  const clean = { ...sanitizeSkin(def, def.id), id: def.id, updated: now };
  const list = load().slice();
  const i = list.findIndex((s) => s.id === def.id);
  if (i >= 0) list[i] = clean;
  else list.push({ ...clean, created: clean.created || now });
  save(list);
  return clean;
}

/** A new skin of yours, copied from any skin or preset. */
export function duplicateSkin(fromId: string, name?: string, now = Date.now()): SkinDef {
  const src = getSkinDef(fromId) ?? presetDef("custom");
  const copy: SkinDef = { ...JSON.parse(JSON.stringify(src)), id: rid(), name: uniqueName(name ?? (fromId.startsWith("p:") ? `My ${src.name}` : `${src.name} copy`)), fav: false, created: now, updated: now };
  return putSkin(copy, now);
}

export function renameSkin(id: string, name: string): void {
  const s = getSkinDef(id);
  if (!s || !id.startsWith("u:")) return;
  const n = name.trim().slice(0, 40);
  if (!n) throw new Error("A skin needs a name.");
  putSkin({ ...s, name: n });
}

export function toggleFavourite(id: string): void {
  const s = getSkinDef(id);
  if (s && id.startsWith("u:")) putSkin({ ...s, fav: !s.fav }, s.updated);
}

export function deleteSkin(id: string): void {
  save(load().filter((s) => s.id !== id));
}

// ---------- Undo support (the Studio snapshots the whole library) ----------
export const skinsSnapshot = (): string => JSON.stringify(load());
export function restoreSkins(json: string): void {
  try {
    const list = (JSON.parse(json) as unknown[]).map((s) => sanitizeSkin(s));
    save(list.filter((s) => s.id.startsWith("u:")));
  } catch {
    /* ignore a bad snapshot */
  }
}

// ---------- Files ----------

export interface SkinFile {
  format: typeof SKIN_FILE_FORMAT;
  v: 1;
  skin: SkinDef;
  assets: Record<string, string>;
}

export function skinFileJson(def: SkinDef, assets: Record<string, string>): string {
  const f: SkinFile = { format: SKIN_FILE_FORMAT, v: 1, skin: { ...def, fav: false }, assets };
  return JSON.stringify(f);
}

/** Parses an exported skin; throws a readable error for anything else. */
export function parseSkinFile(text: string): { skin: SkinDef; assets: Record<string, unknown> } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a spotify!mania skin (not JSON).");
  }
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r["format"] !== SKIN_FILE_FORMAT || typeof r["skin"] !== "object") throw new Error("That file isn't a spotify!mania skin.");
  const assets = r["assets"] && typeof r["assets"] === "object" ? (r["assets"] as Record<string, unknown>) : {};
  return { skin: sanitizeSkin(r["skin"], "u:imported"), assets };
}

/** Adds an imported skin as a new skin of yours, with asset ids remapped. */
export function addImportedSkin(skin: SkinDef, remap: Map<string, string>, now = Date.now()): SkinDef {
  const map = (id: string | null) => (id && remap.get(id)) || null;
  const snd = (s: string) => (s.startsWith("asset:") ? (remap.has(s.slice(6)) ? `asset:${remap.get(s.slice(6))}` : "none") : s);
  const d: SkinDef = JSON.parse(JSON.stringify(skin));
  d.note.images = d.note.images.map(map) as SkinDef["note"]["images"];
  d.receptor.images = d.receptor.images.map(map) as SkinDef["receptor"]["images"];
  d.sound.hit = snd(d.sound.hit);
  d.sound.lanes = d.sound.lanes.map(snd) as SkinDef["sound"]["lanes"];
  d.sound.holdEnd = snd(d.sound.holdEnd);
  d.sound.miss = snd(d.sound.miss);
  d.sound.milestone = snd(d.sound.milestone);
  return putSkin({ ...d, id: rid(), name: uniqueName(skin.name), fav: false, created: now }, now);
}

export { skinAssets };
