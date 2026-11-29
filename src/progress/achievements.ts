// Local achievements and cosmetic unlocks.
//
// Everything comes from real runs: each finished run (not practice, not slowed
// down, not interrupted) is turned into a RunEvent and folded into a small
// stats record; achievements are pure functions of those stats, so progress is
// transparent ("12 / 25") and nothing is random. Rewards unlock cosmetics that
// already exist (note skins, environment styles, built-in presets): nothing new
// to download, nothing to buy. Cosmetics already in use when this system first
// starts stay unlocked, and "Unlock all cosmetics" skips progression entirely.
//
// Duplicates: every run has an id (chart fingerprint + time); an id already
// counted is ignored, so a replayed notification or double call can't count twice.

export interface RunEvent {
  /** Unique per run. */
  id: string;
  /** Chart identity (id + note fingerprint). */
  chartKey: string;
  /** Song identity (Spotify uri, or title|artist). */
  songKey: string;
  difficulty: string;
  stars: number;
  /** Generator style for generated charts. */
  style: string | null;
  notes: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  fullCombo: boolean;
  /** Every judgement Perfect. */
  allPerfect: boolean;
  failed: boolean;
  mods: string[];
  /** Personal best outcome: a new best that beat an earlier one counts as an improvement. */
  pb: { isNew: boolean; hadPrevious: boolean } | null;
  /** Song time played in this run (ms). */
  playedMs?: number;
}

export interface ProgressStats {
  runs: number;
  completed: number;
  fullCombos: number;
  allPerfect: number;
  improvements: number;
  /** Best accuracy on a chart with at least MIN_NOTES notes. */
  bestAccuracy: number;
  bestCombo: number;
  bestStars: number;
  /** Distinct songs and charts completed. */
  songs: string[];
  charts: string[];
  /** Difficulties completed per song (for "every difficulty of a song"). */
  songDiffs: Record<string, string[]>;
  styles: string[];
  modClears: string[];
  marathons: number;
  bestChain: number;
  /** Total song time played (ms) since playSince (epoch ms; 0 = not tracked yet). */
  playMs: number;
  playSince: number;
  /** Ids of runs already counted (most recent 200). */
  seen: string[];
}

/** Charts shorter than this don't count for accuracy milestones (too easy to luck into). */
export const MIN_NOTES = 50;

export const emptyStats = (): ProgressStats => ({
  runs: 0, completed: 0, fullCombos: 0, allPerfect: 0, improvements: 0, bestAccuracy: 0, bestCombo: 0, bestStars: 0,
  songs: [], charts: [], songDiffs: {}, styles: [], modClears: [], marathons: 0, bestChain: 0, playMs: 0, playSince: 0, seen: [],
});

const add = (list: string[], v: string, cap = 5000) => (list.includes(v) ? list : [...list, v].slice(-cap));

/** Folds one run into the stats. Returns the same object when the run was already counted. */
export function applyRun(s: ProgressStats, e: RunEvent): ProgressStats {
  if (s.seen.includes(e.id)) return s;
  const next: ProgressStats = { ...s, runs: s.runs + 1, seen: [...s.seen, e.id].slice(-200) };
  if (e.playedMs && e.playedMs > 0) {
    next.playMs = s.playMs + e.playedMs;
    if (!s.playSince) next.playSince = Number(e.id.split("|").pop()) || Date.now();
  }
  if (e.failed) return next;
  next.completed++;
  next.songs = add(s.songs, e.songKey);
  next.charts = add(s.charts, e.chartKey);
  next.songDiffs = { ...s.songDiffs, [e.songKey]: add(s.songDiffs[e.songKey] ?? [], e.difficulty, 10) };
  if (e.fullCombo) next.fullCombos++;
  if (e.allPerfect) next.allPerfect++;
  if (e.pb?.isNew && e.pb.hadPrevious) next.improvements++;
  if (e.notes >= MIN_NOTES) next.bestAccuracy = Math.max(s.bestAccuracy, e.accuracy);
  next.bestCombo = Math.max(s.bestCombo, e.maxCombo);
  next.bestStars = Math.max(s.bestStars, e.stars);
  if (e.style) next.styles = add(s.styles, e.style);
  for (const m of e.mods) next.modClears = add(s.modClears, m);
  return next;
}

/** A marathon that reached its end (not ended early) with at least 5 songs. */
export function applyMarathon(s: ProgressStats, m: { id: string; songs: number; cleared: number; bestChain: number }): ProgressStats {
  if (s.seen.includes(m.id)) return s;
  return { ...s, seen: [...s.seen, m.id].slice(-200), marathons: s.marathons + (m.songs >= 5 && m.cleared >= 5 ? 1 : 0), bestChain: Math.max(s.bestChain, m.bestChain) };
}

// ---------- Rewards (existing cosmetics) ----------

export type RewardKind = "skin" | "env" | "preset";
export interface Reward {
  kind: RewardKind;
  id: string;
  label: string;
}

// ---------- Achievements ----------

export type AchievementGroup = "Milestones" | "Skill" | "Variety" | "Charts";
export interface Achievement {
  id: string;
  title: string;
  desc: string;
  group: AchievementGroup;
  target: number;
  /** Current value toward the target (from real stats). */
  value(s: ProgressStats): number;
  /** Shown as a percentage instead of a count. */
  percent?: boolean;
  reward?: Reward;
}

const maxDiffsOnOneSong = (s: ProgressStats) => Object.values(s.songDiffs).reduce((m, d) => Math.max(m, d.length), 0);
const pct = (x: number) => Math.floor(x * 1000) / 10;

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: "first-clear", title: "Opening Act", desc: "Complete a song.", group: "Milestones", target: 1, value: (s) => s.completed },
  { id: "songs-5", title: "Setlist", desc: "Complete 5 different songs.", group: "Milestones", target: 5, value: (s) => s.songs.length, reward: { kind: "env", id: "horizon", label: "Horizon environment" } },
  { id: "songs-25", title: "Deep Cuts", desc: "Complete 25 different songs.", group: "Milestones", target: 25, value: (s) => s.songs.length },
  { id: "runs-20", title: "Regular", desc: "Play 20 runs (failed runs count).", group: "Milestones", target: 20, value: (s) => s.runs },
  { id: "first-pb", title: "One Better", desc: "Beat one of your personal bests.", group: "Milestones", target: 1, value: (s) => s.improvements },
  { id: "pb-3", title: "Personal Growth", desc: "Beat your personal best 3 times.", group: "Milestones", target: 3, value: (s) => s.improvements, reward: { kind: "env", id: "aurora", label: "Aurora environment" } },
  { id: "first-fc", title: "Unbroken", desc: "Full combo a chart (no misses).", group: "Skill", target: 1, value: (s) => s.fullCombos, reward: { kind: "skin", id: "diamonds", label: "Diamonds note skin" } },
  { id: "acc-90", title: "A Rank", desc: `Reach 90 % accuracy on a chart with ${MIN_NOTES}+ notes.`, group: "Skill", target: 90, percent: true, value: (s) => pct(s.bestAccuracy) },
  { id: "acc-95", title: "S Rank", desc: `Reach 95 % accuracy on a chart with ${MIN_NOTES}+ notes.`, group: "Skill", target: 95, percent: true, value: (s) => pct(s.bestAccuracy), reward: { kind: "skin", id: "neon", label: "Neon note skin + Showtime setup" } },
  { id: "acc-98", title: "Precision", desc: `Reach 98 % accuracy on a chart with ${MIN_NOTES}+ notes.`, group: "Skill", target: 98, percent: true, value: (s) => pct(s.bestAccuracy) },
  { id: "combo-100", title: "Hundred Hits", desc: "Reach a 100 combo.", group: "Skill", target: 100, value: (s) => s.bestCombo },
  { id: "combo-250", title: "Locked In", desc: "Reach a 250 combo.", group: "Skill", target: 250, value: (s) => s.bestCombo, reward: { kind: "env", id: "spectrum", label: "Spectrum environment" } },
  { id: "combo-500", title: "In the Zone", desc: "Reach a 500 combo.", group: "Skill", target: 500, value: (s) => s.bestCombo },
  { id: "flawless", title: "Flawless", desc: "Every judgement Perfect on a whole chart.", group: "Skill", target: 1, value: (s) => s.allPerfect },
  { id: "stars-3", title: "Climber", desc: "Complete a chart rated ★3 or higher.", group: "Charts", target: 3, value: (s) => Math.floor(s.bestStars * 100) / 100 },
  { id: "stars-4", title: "Summit", desc: "Complete a chart rated ★4 or higher.", group: "Charts", target: 4, value: (s) => Math.floor(s.bestStars * 100) / 100 },
  { id: "all-diffs", title: "All-Rounder", desc: "Complete 3 different difficulties of the same song.", group: "Charts", target: 3, value: maxDiffsOnOneSong, reward: { kind: "preset", id: "theme-sunset", label: "Sunset Synth theme" } },
  { id: "charts-10", title: "Collector", desc: "Complete 10 different charts.", group: "Charts", target: 10, value: (s) => s.charts.length },
  { id: "styles-3", title: "Style Hopper", desc: "Complete generated charts in 3 different styles.", group: "Variety", target: 3, value: (s) => s.styles.length },
  { id: "mod-clear", title: "Modded", desc: "Complete a song with any mod on.", group: "Variety", target: 1, value: (s) => s.modClears.length },
  { id: "blind", title: "Sixth Sense", desc: "Complete a song with Hidden or Sudden.", group: "Variety", target: 1, value: (s) => Number(["hidden", "fade", "stealth", "sudden"].some((m) => s.modClears.includes(m))) },
  { id: "marathon", title: "Marathon Runner", desc: "Finish a marathon of 5+ songs, clearing at least 5.", group: "Variety", target: 1, value: (s) => s.marathons, reward: { kind: "preset", id: "theme-rainbow", label: "Arcade Rainbow theme" } },
  { id: "chain-300", title: "Chain Reaction", desc: "Reach a 300 chain in a marathon (combo carried across songs).", group: "Variety", target: 300, value: (s) => s.bestChain },
];

/** Which rewards gate which cosmetic (a reward may also unlock related items). */
const ALSO: Record<string, Reward[]> = { "acc-95": [{ kind: "preset", id: "gp-showtime", label: "Showtime setup" }] };
export function rewardsOf(a: Achievement): Reward[] {
  return a.reward ? [a.reward, ...(ALSO[a.id] ?? [])] : [];
}
/** Every cosmetic that has to be earned, with the achievement that unlocks it. */
export const LOCKED: { reward: Reward; by: Achievement }[] = ACHIEVEMENTS.flatMap((a) => rewardsOf(a).map((reward) => ({ reward, by: a })));

export const isDone = (a: Achievement, s: ProgressStats) => a.value(s) >= a.target;

// ---------- Persistence ----------

export interface ProgressState {
  version: 1;
  stats: ProgressStats;
  /** Achievement id → unlock time. */
  unlocked: Record<string, number>;
  /** Cosmetics kept unlocked because they were in use when progression started ("kind:id"). */
  grandfathered: string[];
  /** Skip progression: every cosmetic available. */
  unlockAll: boolean;
}

export const STORE_KEY = "spotify-mania:progress";
type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const kv = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/** Reads the state, validating it (bad data falls back to an empty record). Null when none was ever saved. */
export function readProgress(store: KV | null = kv()): ProgressState | null {
  try {
    const raw = store?.getItem(STORE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<ProgressState>;
    const base = emptyStats();
    const st = (p.stats ?? {}) as Partial<ProgressStats>;
    const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const stats: ProgressStats = {
      ...base,
      runs: num(st.runs, 0), completed: num(st.completed, 0), fullCombos: num(st.fullCombos, 0), allPerfect: num(st.allPerfect, 0),
      improvements: num(st.improvements, 0), bestAccuracy: Math.min(1, num(st.bestAccuracy, 0)), bestCombo: num(st.bestCombo, 0), bestStars: num(st.bestStars, 0),
      songs: strs(st.songs), charts: strs(st.charts), styles: strs(st.styles), modClears: strs(st.modClears), seen: strs(st.seen),
      songDiffs: Object.fromEntries(Object.entries(st.songDiffs && typeof st.songDiffs === "object" ? st.songDiffs : {}).map(([k, v]) => [k, strs(v)])),
      marathons: num(st.marathons, 0), bestChain: num(st.bestChain, 0), playMs: num(st.playMs, 0), playSince: num(st.playSince, 0),
    };
    const unlocked = Object.fromEntries(Object.entries(p.unlocked && typeof p.unlocked === "object" ? p.unlocked : {}).filter(([k, v]) => ACHIEVEMENTS.some((a) => a.id === k) && typeof v === "number"));
    return { version: 1, stats, unlocked, grandfathered: strs(p.grandfathered), unlockAll: p.unlockAll === true };
  } catch {
    return { version: 1, stats: emptyStats(), unlocked: {}, grandfathered: [], unlockAll: false };
  }
}

export function writeProgress(state: ProgressState, store: KV | null = kv()): void {
  try {
    store?.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: progress for this session stays in memory */
  }
}

/** Marks newly completed achievements as unlocked; returns the new ones (each only once). */
export function settle(state: ProgressState, now = Date.now()): Achievement[] {
  const fresh = ACHIEVEMENTS.filter((a) => !state.unlocked[a.id] && isDone(a, state.stats));
  for (const a of fresh) state.unlocked[a.id] = now;
  return fresh;
}

/** Is this cosmetic available? Free items always are. */
export function cosmeticUnlocked(state: ProgressState | null, kind: RewardKind, id: string): boolean {
  const gate = LOCKED.find((l) => l.reward.kind === kind && l.reward.id === id);
  if (!gate) return true;
  if (!state) return true; // progression not started yet (first run creates it, keeping what's in use)
  return state.unlockAll || !!state.unlocked[gate.by.id] || state.grandfathered.includes(`${kind}:${id}`);
}

/** The achievement that unlocks a locked cosmetic (null when it's free or already unlocked). */
export function lockedBy(state: ProgressState | null, kind: RewardKind, id: string): Achievement | null {
  if (cosmeticUnlocked(state, kind, id)) return null;
  return LOCKED.find((l) => l.reward.kind === kind && l.reward.id === id)!.by;
}
