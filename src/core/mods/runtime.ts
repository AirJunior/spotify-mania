// Runtime and scoring effects of a mod selection: what the renderer shows each
// frame (speed, visibility, flash, announcements) and the rules the judge uses
// (windows, fail conditions). Pure; the game screen calls `frame` every frame.

import { rng } from "../../analysis/dsp.ts";
import type { Chart } from "../chart/chart.ts";
import type { Judgement, JudgementWindows } from "../judgement/judgement.ts";
import { has, settingsOf, type ModSelection } from "./registry.ts";
import { boundaries, type Marker } from "./transforms.ts";

export interface RuntimeView {
  speed: number;
  hidden: number | null;
  sudden: number | null;
  flash: number;
  softFlash: boolean;
  banner: { text: string; alpha: number } | null;
}

export type Mutation = "none" | "fade" | "sudden" | "fast" | "slow";
const MUTATION_LABEL: Record<Mutation, string> = { none: "Clear", fade: "Fade", sudden: "Sudden", fast: "Speed up", slow: "Slow down" };

/**
 * Chaos plan: a mutation per segment between musical boundaries, from the seed.
 * The first segment is always clear (a warm-up), and the same mutation never
 * runs twice in a row; speed steps are mild (×1.35 / ×0.8).
 */
export function chaosPlan(chart: Chart, sel: ModSelection): { t: number; m: Mutation }[] {
  if (!has(sel, "chaos")) return [];
  const s = settingsOf(sel, "chaos");
  const pool: Mutation[] = s["pool"] === "visual" ? ["none", "fade", "sudden"] : ["none", "fade", "sudden", "fast", "slow"];
  const r = rng(((sel.seed * 2246822519) ^ 0x9e37) >>> 0 || 1);
  const plan: { t: number; m: Mutation }[] = [{ t: -Infinity, m: "none" }];
  for (const b of boundaries(chart, String(s["every"]))) {
    let m = pool[Math.floor(r() * pool.length)]!;
    if (m === plan[plan.length - 1]!.m) m = pool[(pool.indexOf(m) + 1) % pool.length]!;
    plan.push({ t: b + chart.timing.offsetMs, m });
  }
  return plan;
}

export interface Runtime {
  /** Renderer state at song time t (ms), with the song's progress 0–1. */
  frame(t: number, progress: number): RuntimeView;
  /** Upcoming announcements (for tests and the HUD). */
  announcements: Marker[];
}

export function makeRuntime(chart: Chart, sel: ModSelection, switches: Marker[], opts: { reducedMotion: boolean }): Runtime {
  const speed = has(sel, "hyper") ? Number(settingsOf(sel, "hyper")["speed"]) : 1;
  const fade = has(sel, "fade") ? Number(settingsOf(sel, "fade")["at"]) : null;
  const stealthMax = has(sel, "stealth") ? Number(settingsOf(sel, "stealth")["max"]) : null;
  const sudden = has(sel, "sudden") ? Number(settingsOf(sel, "sudden")["hide"]) : null;
  const flash = has(sel, "flash") ? Number(settingsOf(sel, "flash")["intensity"]) : 0;
  const softFlash = opts.reducedMotion || settingsOf(sel, "flash")["reduced"] !== "full";
  const plan = chaosPlan(chart, sel);
  const announcements: Marker[] = [...switches, ...plan.slice(1).map((p) => ({ t: p.t, text: `Next: ${MUTATION_LABEL[p.m]}` }))].sort((a, b) => a.t - b.t);

  const banner = (t: number): RuntimeView["banner"] => {
    // Lane switches: "Lanes … in 1" for 1.5 s before, then the switch itself for 0.7 s.
    for (const m of switches) {
      if (t >= m.t - 1500 && t < m.t) return { text: `${m.text} — get ready`, alpha: Math.min(1, (t - (m.t - 1500)) / 250) };
      if (t >= m.t && t < m.t + 700) return { text: m.text, alpha: 1 - (t - m.t) / 700 };
    }
    // Chaos: the next mutation, 2.5 s ahead.
    for (let k = 1; k < plan.length; k++) {
      const p = plan[k]!;
      if (t >= p.t - 2500 && t < p.t) return { text: `Next: ${MUTATION_LABEL[p.m]}`, alpha: Math.min(1, (t - (p.t - 2500)) / 300) };
    }
    return null;
  };

  return {
    announcements,
    frame(t, progress) {
      let m: Mutation = "none";
      for (let k = plan.length - 1; k >= 0; k--) {
        if (t >= plan[k]!.t) {
          m = plan[k]!.m;
          break;
        }
      }
      let hidden = fade;
      if (stealthMax !== null) {
        // Progressive: from fully visible to "gone by stealthMax" over the song.
        const at = 1 - (1 - stealthMax) * Math.min(1, Math.max(0, progress));
        hidden = at >= 0.97 ? null : at;
      }
      if (m === "fade") hidden = 0.6;
      return {
        speed: speed * (m === "fast" ? 1.35 : m === "slow" ? 0.8 : 1),
        hidden,
        sudden: m === "sudden" ? 0.4 : sudden,
        flash,
        softFlash,
        banner: banner(t),
      };
    },
  };
}

// ---------- Scoring ----------

/** Judgement windows under Precision (all windows scaled; the miss window keeps its relation). */
export function windowsFor(base: JudgementWindows, sel: ModSelection): JudgementWindows {
  if (!has(sel, "precision")) return base;
  const k = Number(settingsOf(sel, "precision")["scale"]);
  return { perfect: Math.round(base.perfect * k), great: Math.round(base.great * k), good: Math.round(base.good * k), earlyMiss: Math.round(base.earlyMiss * k) };
}

/** Does this judgement end the run (or, with No Fail, mark where it would have)? */
export function failsOn(sel: ModSelection, j: Judgement): boolean {
  if (has(sel, "perfect")) return j !== "perfect";
  if (has(sel, "suddenDeath")) return j === "miss";
  return false;
}
export const noFail = (sel: ModSelection) => has(sel, "noFail");
