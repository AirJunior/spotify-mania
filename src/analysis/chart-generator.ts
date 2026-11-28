// Automatic chart generation (v2). Pure and reproducible: the same analysis,
// song and seed always give the same charts.
//
// Pipeline (src/analysis/generator/):
//   rhythm-select  metrical grid → salience → phrase-aware note selection
//                  (motif consistency, run caps) → holds and chords
//   patterns       pattern-aware lane assignment (motifs, melodic contour)
//   refine         quality control (playability, streaks, density, chords,
//                  gaps, lane balance), with a report of every fix
// The output is a starting point for manual editing, not a transcription.

import {
  CHART_FORMAT,
  CHART_VERSION,
  DIFFICULTIES,
  compareNotes,
  hashString,
  validateChart,
  type Chart,
  type ChartEvent,
  type ChartSource,
  type DifficultyName,
  type Note,
} from "../core/chart/chart.ts";
import { rng } from "./dsp.ts";
import { assignLanes } from "./generator/patterns.ts";
import { PROFILES, STYLES, type ChartStyle } from "./generator/profiles.ts";
import { estimatePotential, type SongPotential } from "./generator/potential.ts";
import { evaluateChart, type ChartQuality } from "./generator/evaluate.ts";
import { chartStars } from "../charts/rating.ts";
import { refine } from "./generator/refine.ts";
import { buildSlots, segmenting, selectNotes, shapeEvents, type Segmenting, type Slot } from "./generator/rhythm-select.ts";
import { energyAt, type RhythmAnalysis } from "./rhythm.ts";

export { PROFILES };
export const GENERATOR = { name: "smania-autogen", version: "4" } as const;
export { CHART_STYLES, STYLE_HINTS, STYLE_LABELS, type ChartStyle } from "./generator/profiles.ts";

export interface SongInfo {
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  source: ChartSource;
  audio?: { name: string; size: number; durationMs: number };
}

export interface GenerateOptions {
  /** Different seeds give different (equally valid) lane choices. Default: derived from the song. */
  seed?: number;
  /** Multiplies the target density (used internally to keep difficulties distinct). */
  densityScale?: number;
  /** Generation style (changes salience, density, families, chords, holds). Default balanced. */
  style?: ChartStyle;
  /** Variation number: 0 is the song's default chart; others re-roll deterministically, keeping chart ids. */
  variation?: number;
  /** Internal: extra deterministic re-roll used by generateChartSet to keep difficulties in order. */
  reroll?: number;
}

const defaultSeed = (song: SongInfo) => parseInt(hashString(song.trackId ?? `${song.title}|${song.artist}`), 36) >>> 0;

/** Per-analysis work shared by every difficulty and candidate (cached per style). */
interface Prepared {
  seg: Segmenting;
  slots: Slot[];
  gridded: boolean;
  beatMs: number;
  potential: SongPotential;
  barBase: Map<number, number>;
}
const prepCache = new WeakMap<RhythmAnalysis, Map<ChartStyle, Prepared>>();
function prepare(a: RhythmAnalysis, style: ChartStyle): Prepared {
  let byStyle = prepCache.get(a);
  if (!byStyle) prepCache.set(a, (byStyle = new Map()));
  let p = byStyle.get(style);
  if (!p) {
    const seg = segmenting(a);
    const { slots, gridded, beatMs } = buildSlots(a, seg, STYLES[style]);
    const barBase = new Map<number, number>();
    for (const s2 of slots) barBase.set(s2.segment, Math.min(barBase.get(s2.segment) ?? Infinity, s2.bar));
    p = { seg, slots, gridded, beatMs, potential: estimatePotential(a, seg, slots), barBase };
    byStyle.set(style, p);
  }
  return p;
}

/**
 * How a candidate is chosen among the seeded variants (higher is better).
 * Defined components only: pattern variety, minus penalties for one shape
 * dominating (> 15 %), lane imbalance beyond 1.4×, notes off the music, and
 * fast jacks. It ranks candidates of the same song; it doesn't measure fun.
 */
export function selectionScore(q: ChartQuality): number {
  const variety = q.patternVariety ?? 0.7;
  const top = q.topPatternShare ?? 0.1;
  const imb = Number.isFinite(q.laneImbalance) ? q.laneImbalance : 4;
  return variety - 1.5 * Math.max(0, top - 0.15) - 0.3 * Math.max(0, imb - 1.4) - 0.8 * (1 - q.onsetAlignment) - (q.notes ? (2 * q.fastJacks) / q.notes : 0);
}

const CANDIDATES = 3;

/** Generates one difficulty. Always returns a valid chart. */
export function generateChart(a: RhythmAnalysis, difficulty: DifficultyName, song: SongInfo, opts: GenerateOptions = {}): Chart {
  const p = PROFILES[difficulty];
  const styleId = opts.style ?? "balanced";
  const style = STYLES[styleId];
  const variation = opts.variation ?? 0;
  // Variation and style both re-roll deterministically (a different style is a different chart).
  const seed = ((opts.seed ?? defaultSeed(song)) ^ (variation ? parseInt(hashString(`variation:${variation}`), 36) : 0) ^ (styleId !== "balanced" ? parseInt(hashString(`style:${styleId}`), 36) : 0) ^ (opts.reroll ? parseInt(hashString(`reroll:${opts.reroll}`), 36) : 0)) >>> 0;
  const prep = prepare(a, styleId);
  const { seg, slots, gridded, beatMs, potential } = prep;
  const pots = potential.sections.map((x) => x.value);
  const densityScale = opts.densityScale ?? 1;

  // Note selection is deterministic; candidates differ in shaping and lane choices.
  const chosen = selectNotes(slots, seg, p, densityScale, pots, style);
  const durationMs = Math.max(1, Math.ceil(a.durationMs));
  let best: { notes: Note[]; placed: ReturnType<typeof assignLanes>; report: ReturnType<typeof refine>["report"]; q: ChartQuality; score: number; candidate: number } | null = null;
  for (let c = 0; c < CANDIDATES; c++) {
    const rand = rng((seed ^ parseInt(hashString(difficulty), 36) ^ Math.imul(c, 0x9e3779b1)) >>> 0);
    const events = shapeEvents(chosen, seg, p, rand, pots, style);
    const placed = assignLanes(events, p, rand, beatMs, { of: (si) => seg.segments[si]?.repeatOf, barBase: (si) => prep.barBase.get(si) ?? 0 }, { potential: potential.sections, style });
    const { notes: refined, report } = refine(placed.notes, p, { slots, beatMs, energy: (t) => energyAt(a, t), keepAdjacency: style.smooth });
    const notes: Note[] = refined
      .filter((n) => n.t >= 0 && n.t <= durationMs)
      .map((n) => (n.end !== undefined && n.end > n.t + 20 && n.end <= durationMs ? { t: n.t, lane: n.lane, end: n.end, type: "hold" as const } : { t: n.t, lane: n.lane, type: "tap" as const }))
      .sort(compareNotes);
    const q = evaluateChart(notes, a, pots.length === (a.segments?.length ?? -1) ? pots : undefined);
    const score = selectionScore(q);
    if (!best || score > best.score) best = { notes, placed, report, q, score, candidate: c };
  }
  const { notes, placed, report, q } = best!;

  // How much of the potential-based target density the chart reached (supply-limited songs stay below 1).
  const target = seg.segments.reduce((acc, sg, i) => acc + (p.npsBase + p.npsRange * Math.min(1, (pots[i] ?? 0.35) * style.potentialScale)) * densityScale * ((sg.end - sg.start) / 1000) * (0.8 + 0.3 * sg.intensity), 0);
  const round = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100);

  // Analysis markers for inspection (downbeats, phrases, notable onsets).
  const events2: ChartEvent[] = [];
  for (const i of a.downbeats ?? []) if (a.beats[i] !== undefined) events2.push({ t: Math.round(a.beats[i]!), type: "downbeat" });
  for (const s2 of seg.segments) events2.push({ t: Math.round(s2.start), type: "phrase", value: Math.round(s2.intensity * 100) / 100 });
  for (const o of a.onsets) if (o.strength >= 0.15) events2.push({ t: Math.round(o.t), type: "onset", value: Math.round(o.strength * 100) / 100 });
  events2.sort((x, y) => x.t - y.t);

  const chart: Chart = {
    format: CHART_FORMAT,
    version: CHART_VERSION,
    id: `gen-${hashString(song.trackId ?? `${song.title}|${song.artist}`)}-${difficulty.toLowerCase()}${opts.seed !== undefined ? `-s${opts.seed}` : ""}`,
    meta: {
      trackId: song.trackId,
      title: song.title,
      artist: song.artist,
      ...(song.album ? { album: song.album } : {}),
      durationMs,
      difficulty,
      level: 0,
      creator: "Spotify Mania auto-generator",
      source: song.source,
      generated: true,
      generator: {
        name: GENERATOR.name,
        version: GENERATOR.version,
        params: {
          seed,
          variation,
          ...(opts.reroll ? { reroll: opts.reroll } : {}),
          style: styleId,
          gridded,
          densityScale,
          candidate: best!.candidate,
          potential: { song: round(potential.value), label: potential.label, sections: pots.map((v) => round(v)) },
          utilization: target > 0 ? round(notes.length / target) : null,
          quality: { avgNps: round(q.avgNps), peakNps: q.peakNps, onsetAlignment: round(q.onsetAlignment), patternVariety: round(q.patternVariety), topPatternShare: round(q.topPatternShare), laneImbalance: Number.isFinite(q.laneImbalance) ? round(q.laneImbalance) : null, chordRatio: round(q.chordRatio), rhythmVariety: round(q.rhythmVariety), sectionContrast: round(q.sectionContrast), potentialFollow: round(q.potentialFollow), fastJacks: q.fastJacks, longGaps: q.longGaps },
          families: placed.families,
          motifReuse: placed.motifReuse,
          repeatCopies: placed.copied,
          dropped: placed.dropped,
          qc: report,
        },
        analysis: { bpm: a.bpm, bpmConfidence: Math.round(a.bpmConfidence * 100) / 100, onsets: a.onsets.length, method: a.method },
      },
      ...(song.audio ? { audio: song.audio } : {}),
      createdAt: new Date(0).toISOString(), // fixed for reproducibility; storage stamps real times
    },
    timing: { offsetMs: 0, bpm: a.bpm ? [{ t: Math.round(a.beats[0] ?? 0), bpm: a.bpm }] : [] },
    notes,
    events: events2,
  };
  chart.meta.level = estimateLevel(chart);
  const errors = validateChart(chart);
  if (errors.length) throw new Error(`Generator produced an invalid chart: ${errors[0]}`);
  return chart;
}

const activeNps = (c: Chart) => {
  if (c.notes.length < 2) return 0;
  return c.notes.length / Math.max(1, (c.notes[c.notes.length - 1]!.t - c.notes[0]!.t) / 1000);
};

/**
 * All five difficulties. Each harder one must be clearly harder than the last
 * (denser, or higher in stars) where the music allows; otherwise its density
 * is raised a little (at most twice). Songs without the material for more stay close.
 */
export function generateChartSet(a: RhythmAnalysis, song: SongInfo, opts: GenerateOptions = {}): Chart[] {
  const out: Chart[] = [];
  for (const d of DIFFICULTIES) {
    let scale = 1;
    let c = generateChart(a, d, song, { ...opts, densityScale: scale });
    const prev = out[out.length - 1];
    const harder = (x: Chart) => !prev || activeNps(x) >= activeNps(prev) * 1.12 || chartStars(x) >= chartStars(prev) * 1.1;
    for (let tries = 0; prev && tries < 2 && !harder(c); tries++) {
      scale *= 1.3;
      c = generateChart(a, d, song, { ...opts, densityScale: scale });
    }
    // Denser but rated lower than the difficulty below (lane choices): try two re-rolls, keep the hardest.
    for (let k = 1; prev && k <= 2 && chartStars(c) < chartStars(prev); k++) {
      const alt = generateChart(a, d, song, { ...opts, densityScale: scale, reroll: k });
      if (chartStars(alt) > chartStars(c)) c = alt;
    }
    out.push(c);
  }
  return out;
}

/**
 * Difficulty rating (1–10) from density, peak density, chords, holds and
 * pattern movement. An estimate for generated and imported charts alike.
 */
export function estimateLevel(chart: Chart): number {
  const n = chart.notes;
  if (!n.length) return 1;
  const first = n[0]!.t;
  const last = Math.max(...n.map((x) => x.end ?? x.t));
  const span = Math.max(1, (last - first) / 1000);
  const avg = n.length / span;
  let peak = 0;
  for (let i = 0, j = 0; i < n.length; i++) {
    while (n[i]!.t - n[j]!.t > 4000) j++;
    peak = Math.max(peak, (i - j + 1) / 4);
  }
  const times = new Map<number, number>();
  for (const x of n) times.set(x.t, (times.get(x.t) ?? 0) + 1);
  const chordRatio = [...times.values()].filter((c) => c > 1).length / times.size;
  const holdRatio = n.filter((x) => x.end !== undefined).length / n.length;
  let moves = 0;
  for (let i = 1; i < n.length; i++) if (n[i]!.lane !== n[i - 1]!.lane && n[i]!.t - n[i - 1]!.t < 200) moves++;
  const fastMovement = moves / n.length;
  const level = 0.4 + 0.85 * avg + 0.35 * peak + 4 * chordRatio + 1.2 * holdRatio + 1.5 * fastMovement;
  return Math.round(Math.max(1, Math.min(10, level)) * 10) / 10;
}
