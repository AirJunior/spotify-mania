// Mod framework: definitions, selections, compatibility and scoring identity.
//
// Four kinds of mod, kept distinct:
//   chart    — transform the chart before play (a new, validated chart is what you play);
//   runtime  — change play while it happens (speed, visibility, lane switches announced on screen);
//   scoring  — change judgement windows or fail rules;
//   cosmetic — presentation only.
// Each mod says how it affects records: "standard" (same records as no mods; the mods
// are noted on the run), "separate" (its own records and ghosts), or "cosmetic".
// Pure: no DOM, no storage.

import { hashString } from "../chart/chart.ts";

export type ModCategory = "chart" | "runtime" | "scoring" | "cosmetic";
export type ScoringClass = "standard" | "separate" | "cosmetic";

export type SettingDef =
  | { key: string; label: string; kind: "range"; min: number; max: number; step: number; default: number; unit?: "×" | "%" | "" }
  | { key: string; label: string; kind: "choice"; options: [string, string][]; default: string };

export type ModSettings = Record<string, number | string>;

export interface ModDef {
  id: string;
  name: string;
  /** Two-letter tag for badges. */
  short: string;
  icon: string;
  description: string;
  category: ModCategory;
  settings: SettingDef[];
  /** Mods this one can't be combined with, and why. */
  conflicts: { id: string; reason: string }[];
  scoring: ScoringClass;
  /** Rough difficulty factor for the badge (1 = unchanged), from the settings. */
  difficulty(s: ModSettings): number;
  /** Chart transforms run in ascending order (structure first, lanes last). */
  order?: number;
  /** Uses the transformation seed (its result depends on it). */
  seeded?: boolean;
  /** Shown when the mod has no effect on its own. */
  needs?: { anyOf: string[]; note: string };
}

/** Bumped whenever a transform's algorithm changes: older records and ghosts keep their own identity. */
export const TRANSFORM_VERSION = 1;

const pct = (s: ModSettings, k: string, d: number) => (typeof s[k] === "number" ? (s[k] as number) : d);

export const MOD_DEFS: readonly ModDef[] = [
  // ---- Chart transforms (structure, then lanes) ----
  {
    id: "doubleTrouble", name: "Double Trouble", short: "DT", icon: "✚", category: "chart", order: 10, scoring: "separate",
    description: "Adds notes on real musical attacks the chart left out (the generator's onset markers; otherwise between existing notes on the beat grid), within a density limit and without fast jacks.",
    settings: [
      { key: "amount", label: "Extra notes", kind: "range", min: 0.2, max: 1, step: 0.01, default: 0.5, unit: "%" },
      { key: "maxNps", label: "Density limit (notes/s)", kind: "range", min: 6, max: 16, step: 1, default: 12, unit: "" },
    ],
    conflicts: [], difficulty: (s) => 1 + 0.45 * pct(s, "amount", 0.5),
  },
  {
    id: "holdHunter", name: "Hold Hunter", short: "HH", icon: "▮", category: "chart", order: 20, scoring: "separate",
    description: "Turns taps followed by room in their lane into holds, timed to the space before the next note in that lane (never overlapping, at most two holds at once).",
    settings: [
      { key: "amount", label: "Share of taps", kind: "range", min: 0.2, max: 1, step: 0.01, default: 0.6, unit: "%" },
      { key: "minHold", label: "Shortest hold (ms)", kind: "range", min: 250, max: 800, step: 50, default: 350, unit: "" },
    ],
    conflicts: [], difficulty: (s) => 1 + 0.2 * pct(s, "amount", 0.6),
  },
  {
    id: "mirror", name: "Mirror", short: "MR", icon: "⇋", category: "chart", order: 30, scoring: "standard",
    description: "Lanes flipped left to right. The same chart, mirrored, so it shares your normal records.",
    settings: [], conflicts: [{ id: "shuffle", reason: "Shuffle already rearranges every lane; mirroring on top of it is just another shuffle." }], difficulty: () => 1,
  },
  {
    id: "shuffle", name: "Shuffle", short: "SH", icon: "⤨", category: "chart", order: 31, scoring: "separate", seeded: true,
    description: "Lanes rearranged for the whole chart, from the seed. Note timing and patterns stay the same; only which lane is which changes.",
    settings: [{ key: "kind", label: "Type", kind: "choice", options: [["random", "Random"], ["hands", "Swap hands"], ["rotate", "Rotate"]], default: "random" }],
    conflicts: [{ id: "mirror", reason: "Shuffle already rearranges every lane; mirroring on top of it is just another shuffle." }], difficulty: () => 1.02,
  },
  {
    id: "switcheroo", name: "Switcheroo", short: "SW", icon: "⟲", category: "runtime", order: 40, scoring: "separate", seeded: true,
    description: "The lane layout changes at musical boundaries (every few bars or each phrase), never during a hold. Each switch is announced on the playfield just before it happens.",
    settings: [{ key: "every", label: "Switch every", kind: "choice", options: [["8", "8 bars"], ["16", "16 bars"], ["phrase", "Phrase"]], default: "16" }],
    conflicts: [], difficulty: () => 1.15,
  },
  // ---- Runtime ----
  {
    id: "hyper", name: "Hyper", short: "HY", icon: "»", category: "runtime", scoring: "standard",
    description: "Notes scroll faster. Timing and judging are unchanged: only how early you see each note.",
    settings: [{ key: "speed", label: "Speed", kind: "range", min: 1.1, max: 2.5, step: 0.01, default: 1.5, unit: "×" }],
    conflicts: [{ id: "chaos", reason: "Chaos changes the scroll speed itself." }], difficulty: (s) => 1 + 0.1 * (pct(s, "speed", 1.5) - 1),
  },
  {
    id: "fade", name: "Fade", short: "FD", icon: "◐", category: "runtime", scoring: "standard",
    description: "Notes fade out as they approach the hit line; you hit them from memory. Hold bodies stay faintly visible.",
    settings: [{ key: "at", label: "Gone by (of the way down)", kind: "range", min: 0.35, max: 0.8, step: 0.01, default: 0.6, unit: "%" }],
    conflicts: [{ id: "stealth", reason: "Stealth already fades notes near the line, more over time." }, { id: "sudden", reason: "Fade and Sudden together leave almost nothing visible." }, { id: "chaos", reason: "Chaos switches visibility mods itself." }],
    difficulty: (s) => 1.05 + 0.15 * pct(s, "at", 0.6),
  },
  {
    id: "stealth", name: "Stealth", short: "ST", icon: "◌", category: "runtime", scoring: "standard",
    description: "Like Fade, but progressive: notes start fully visible and disappear earlier and earlier as the song goes on.",
    settings: [{ key: "max", label: "By the end, gone by", kind: "range", min: 0.3, max: 0.8, step: 0.01, default: 0.65, unit: "%" }],
    conflicts: [{ id: "fade", reason: "Stealth already fades notes near the line, more over time." }, { id: "chaos", reason: "Chaos switches visibility mods itself." }],
    difficulty: (s) => 1.04 + 0.12 * pct(s, "max", 0.65),
  },
  {
    id: "sudden", name: "Sudden", short: "SU", icon: "◒", category: "runtime", scoring: "standard",
    description: "Notes appear late, part of the way down the playfield.",
    settings: [{ key: "hide", label: "Hidden at the top", kind: "range", min: 0.2, max: 0.7, step: 0.01, default: 0.4, unit: "%" }],
    conflicts: [{ id: "fade", reason: "Fade and Sudden together leave almost nothing visible." }, { id: "chaos", reason: "Chaos switches visibility mods itself." }],
    difficulty: (s) => 1.05 + 0.2 * pct(s, "hide", 0.4),
  },
  {
    id: "chaos", name: "Chaos", short: "CH", icon: "✺", category: "runtime", scoring: "separate", seeded: true,
    description: "Every few bars a different curated mod takes over (Fade, Sudden, a speed change or nothing), chosen from the seed. The next one is shown on the playfield before it starts.",
    settings: [
      { key: "every", label: "Change every", kind: "choice", options: [["8", "8 bars"], ["16", "16 bars"], ["phrase", "Phrase"]], default: "8" },
      { key: "pool", label: "Mutations", kind: "choice", options: [["visual", "Visibility only"], ["all", "Visibility and speed"]], default: "all" },
    ],
    conflicts: [{ id: "fade", reason: "Chaos switches visibility mods itself." }, { id: "sudden", reason: "Chaos switches visibility mods itself." }, { id: "stealth", reason: "Chaos switches visibility mods itself." }, { id: "hyper", reason: "Chaos changes the scroll speed itself." }],
    difficulty: () => 1.15,
  },
  // ---- Scoring ----
  {
    id: "precision", name: "Precision", short: "PR", icon: "◎", category: "scoring", scoring: "separate",
    description: "Tighter judgement windows: Perfect, Great and Good all shrink. Its own records, since the rules differ.",
    settings: [{ key: "scale", label: "Window size", kind: "range", min: 0.5, max: 0.9, step: 0.01, default: 0.7, unit: "%" }],
    conflicts: [], difficulty: (s) => 1 + 0.6 * (1 - pct(s, "scale", 0.7)),
  },
  {
    id: "suddenDeath", name: "Sudden Death", short: "SD", icon: "☠", category: "scoring", scoring: "standard",
    description: "The first miss fails the run. A completed run counts like a normal one; a failed run doesn't count.",
    settings: [], conflicts: [{ id: "perfect", reason: "Perfect already fails on anything below Perfect, misses included." }], difficulty: () => 1.1,
  },
  {
    id: "perfect", name: "Perfect", short: "PF", icon: "✦", category: "scoring", scoring: "standard",
    description: "Anything below Perfect fails the run.",
    settings: [], conflicts: [{ id: "suddenDeath", reason: "Perfect already fails on anything below Perfect, misses included." }], difficulty: () => 1.25,
  },
  {
    id: "noFail", name: "No Fail", short: "NF", icon: "⛨", category: "scoring", scoring: "separate",
    description: "With Sudden Death or Perfect: you keep playing past the point you would have failed, and the results show where that was. Its own records. (Normal play has no fail condition, so on its own it changes nothing.)",
    settings: [], conflicts: [], difficulty: () => 0.9, needs: { anyOf: ["suddenDeath", "perfect"], note: "No effect without Sudden Death or Perfect." },
  },
  // ---- Cosmetic ----
  {
    id: "flash", name: "Flash", short: "FL", icon: "✧", category: "cosmetic", scoring: "cosmetic",
    description: "Lanes and the hit line pulse on the beat. Reduced-flash keeps the pulses soft (always on when your system asks for reduced motion).",
    settings: [
      { key: "intensity", label: "Intensity", kind: "range", min: 0.1, max: 1, step: 0.01, default: 0.5, unit: "%" },
      { key: "reduced", label: "Flashing", kind: "choice", options: [["soft", "Soft (reduced flash)"], ["full", "Full"]], default: "soft" },
    ],
    conflicts: [], difficulty: () => 1,
  },
];

export const MOD_BY_ID = new Map(MOD_DEFS.map((d) => [d.id, d]));

export interface ModConfig {
  id: string;
  settings: ModSettings;
}
export interface ModSelection {
  mods: ModConfig[];
  /** Seed for seeded transforms (Shuffle, Switcheroo, Chaos). */
  seed: number;
}

export const emptySelection = (): ModSelection => ({ mods: [], seed: 1 });

/** Settings with defaults filled in and values kept in range. */
export function cleanSettings(def: ModDef, raw: unknown): ModSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: ModSettings = {};
  for (const s of def.settings) {
    const v = r[s.key];
    if (s.kind === "range") {
      // Snapped to the step and rounded to its decimals (0.3, not 0.30000000000000004), so saved values compare equal.
      const dec = (String(s.step).split(".")[1] ?? "").length;
      out[s.key] = typeof v === "number" && Number.isFinite(v) ? Number(Math.min(s.max, Math.max(s.min, Math.round(v / s.step) * s.step)).toFixed(dec)) : s.default;
    }
    else out[s.key] = typeof v === "string" && s.options.some(([o]) => o === v) ? v : s.default;
  }
  return out;
}

/** Old saved mod ids (before the framework) → new ones. */
const LEGACY: Record<string, string> = { random: "shuffle", hidden: "fade" };

/**
 * A valid selection from anything stored (including the old plain list of ids).
 * Unknown mods are dropped; of two conflicting mods the one listed first stays.
 */
export function sanitizeSelection(raw: unknown): ModSelection {
  const list: unknown[] = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as ModSelection).mods) ? (raw as ModSelection).mods : [];
  const seedRaw = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as ModSelection).seed : 1;
  const out: ModConfig[] = [];
  for (const item of list) {
    const id0 = typeof item === "string" ? item : item && typeof item === "object" ? (item as ModConfig).id : null;
    const id = id0 ? (LEGACY[id0] ?? id0) : null;
    const def = id ? MOD_BY_ID.get(id) : undefined;
    if (!def || out.some((m) => m.id === id)) continue;
    if (out.some((m) => def.conflicts.some((c) => c.id === m.id))) continue;
    out.push({ id: def.id, settings: cleanSettings(def, typeof item === "object" ? (item as ModConfig).settings : null) });
  }
  out.sort((a, b) => MOD_DEFS.findIndex((d) => d.id === a.id) - MOD_DEFS.findIndex((d) => d.id === b.id));
  return { mods: out, seed: typeof seedRaw === "number" && Number.isFinite(seedRaw) ? Math.max(1, Math.floor(seedRaw)) % 1_000_000 || 1 : 1 };
}

export const has = (sel: ModSelection, id: string) => sel.mods.some((m) => m.id === id);
export const settingsOf = (sel: ModSelection, id: string): ModSettings => sel.mods.find((m) => m.id === id)?.settings ?? {};

/** Conflicts that enabling `id` would cause, with reasons. */
export function conflictsFor(sel: ModSelection, id: string): { id: string; reason: string }[] {
  const def = MOD_BY_ID.get(id);
  if (!def) return [];
  return def.conflicts.filter((c) => has(sel, c.id));
}

/** Turns a mod on (resolving conflicts only when `replace` is true) or off. Returns null when blocked by a conflict. */
export function toggleMod(sel: ModSelection, id: string, replace = false): ModSelection | null {
  if (has(sel, id)) return { ...sel, mods: sel.mods.filter((m) => m.id !== id) };
  const def = MOD_BY_ID.get(id);
  if (!def) return sel;
  const clash = conflictsFor(sel, id);
  if (clash.length && !replace) return null;
  return sanitizeSelection({ seed: sel.seed, mods: [...sel.mods.filter((m) => !clash.some((c) => c.id === m.id)), { id, settings: cleanSettings(def, null) }] });
}

/** Warnings for a selection: mods without effect, plus readable notes. */
export function warnings(sel: ModSelection): string[] {
  const out: string[] = [];
  for (const m of sel.mods) {
    const d = MOD_BY_ID.get(m.id)!;
    if (d.needs && !d.needs.anyOf.some((x) => has(sel, x))) out.push(`${d.name}: ${d.needs.note}`);
  }
  return out;
}

/** "MR HY FD" (empty string without mods). */
export const selectionLabel = (sel: ModSelection) => sel.mods.map((m) => MOD_BY_ID.get(m.id)?.short ?? "").filter(Boolean).join(" ");

/** Combined difficulty factor (product, rounded). */
export const selectionDifficulty = (sel: ModSelection) => Math.round(sel.mods.reduce((a, m) => a * MOD_BY_ID.get(m.id)!.difficulty(m.settings), 1) * 100) / 100;

/**
 * Scoring identity: null for runs that share normal records (no mods, or only
 * standard/cosmetic ones), otherwise a key built from the separate-record mods,
 * their settings, the seed when a seeded mod is on, and the transform version.
 */
export function scoringIdentity(sel: ModSelection): { key: string; label: string } | null {
  const sep = sel.mods.filter((m) => MOD_BY_ID.get(m.id)!.scoring === "separate");
  if (!sep.length) return null;
  const seeded = sel.mods.some((m) => MOD_BY_ID.get(m.id)!.seeded);
  const canon = sep.map((m) => `${m.id}(${Object.keys(m.settings).sort().map((k) => `${k}=${m.settings[k]}`).join(",")})`).join("+");
  const key = `v${TRANSFORM_VERSION}:${canon}${seeded ? `#${sel.seed}` : ""}`;
  return { key: hashString(key), label: sep.map((m) => MOD_BY_ID.get(m.id)!.short).join(" ") + (seeded ? ` · seed ${sel.seed}` : "") };
}
