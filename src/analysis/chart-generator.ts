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
import { PROFILES } from "./generator/profiles.ts";
import { refine } from "./generator/refine.ts";
import { buildSlots, segmenting, selectNotes, shapeEvents } from "./generator/rhythm-select.ts";
import { energyAt, type RhythmAnalysis } from "./rhythm.ts";

export { PROFILES };
export const GENERATOR = { name: "smania-autogen", version: "3" } as const;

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
}

const defaultSeed = (song: SongInfo) => parseInt(hashString(song.trackId ?? `${song.title}|${song.artist}`), 36) >>> 0;

/** Generates one difficulty. Always returns a valid chart. */
export function generateChart(a: RhythmAnalysis, difficulty: DifficultyName, song: SongInfo, opts: GenerateOptions = {}): Chart {
  const p = PROFILES[difficulty];
  const seed = opts.seed ?? defaultSeed(song);
  const rand = rng((seed ^ parseInt(hashString(difficulty), 36)) >>> 0);
  const seg = segmenting(a);
  const { slots, gridded, beatMs } = buildSlots(a, seg);
  const chosen = selectNotes(slots, seg, p, opts.densityScale ?? 1);
  const events = shapeEvents(chosen, seg, p, rand);
  const barBase = new Map<number, number>();
  for (const s of slots) barBase.set(s.segment, Math.min(barBase.get(s.segment) ?? Infinity, s.bar));
  const placed = assignLanes(events, p, rand, beatMs, { of: (si) => seg.segments[si]?.repeatOf, barBase: (si) => barBase.get(si) ?? 0 });
  const { notes: refined, report } = refine(placed.notes, p, { slots, beatMs, energy: (t) => energyAt(a, t) });

  const durationMs = Math.max(1, Math.ceil(a.durationMs));
  const notes: Note[] = refined
    .filter((n) => n.t >= 0 && n.t <= durationMs)
    .map((n) => (n.end !== undefined && n.end > n.t + 20 && n.end <= durationMs ? { t: n.t, lane: n.lane, end: n.end, type: "hold" as const } : { t: n.t, lane: n.lane, type: "tap" as const }))
    .sort(compareNotes);

  // Analysis markers for inspection (downbeats, phrases, notable onsets).
  const events2: ChartEvent[] = [];
  for (const i of a.downbeats ?? []) if (a.beats[i] !== undefined) events2.push({ t: Math.round(a.beats[i]!), type: "downbeat" });
  for (const s of seg.segments) events2.push({ t: Math.round(s.start), type: "phrase", value: Math.round(s.intensity * 100) / 100 });
  for (const o of a.onsets) if (o.strength >= 0.15) events2.push({ t: Math.round(o.t), type: "onset", value: Math.round(o.strength * 100) / 100 });
  events2.sort((x, y) => x.t - y.t);

  const chart: Chart = {
    format: CHART_FORMAT,
    version: CHART_VERSION,
    id: `gen-${hashString(song.trackId ?? `${song.title}|${song.artist}`)}-${difficulty.toLowerCase()}${opts.seed !== undefined ? `-s${seed}` : ""}`,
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
        params: { seed, gridded, densityScale: opts.densityScale ?? 1, families: placed.families, motifReuse: placed.motifReuse, repeatCopies: placed.copied, dropped: placed.dropped, qc: report },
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

/** All five difficulties, with each harder one guaranteed denser than the last where the music allows. */
export function generateChartSet(a: RhythmAnalysis, song: SongInfo, opts: GenerateOptions = {}): Chart[] {
  const out: Chart[] = [];
  for (const d of DIFFICULTIES) {
    let scale = 1;
    let c = generateChart(a, d, song, { ...opts, densityScale: scale });
    const prev = out[out.length - 1];
    for (let tries = 0; prev && tries < 2 && activeNps(c) < activeNps(prev) * 1.12; tries++) {
      scale *= 1.3;
      c = generateChart(a, d, song, { ...opts, densityScale: scale });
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
