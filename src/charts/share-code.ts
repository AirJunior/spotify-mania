// Share codes: a generated chart for a Spotify song is fully determined by the
// track, the generator version, the style and the variation, so a short code
// is enough to rebuild it exactly on another machine (no files, no audio).
//
//   SM1-G4-<22-char track id>-<style>-<variation>-<difficulty>-<fingerprint>
//
// style: B balanced · R rhythm · M melodic · T technical · F flow
// difficulty: B Beginner · E Easy · N Normal · H Hard · X Expert
// fingerprint: hash of the notes, so the receiver can tell whether the rebuilt
// chart is identical (it differs if Spotify's analysis or the generator changed).

import type { ChartStyle } from "../analysis/generator/profiles.ts";
import { hashString, type Chart, type DifficultyName } from "../core/chart/chart.ts";

export interface ShareInfo {
  generator: string;
  trackUri: string;
  style: ChartStyle;
  variation: number;
  difficulty: DifficultyName;
  fingerprint: string;
}

const STYLE_CODES: Record<ChartStyle, string> = { balanced: "B", rhythm: "R", melodic: "M", technical: "T", flow: "F" };
const DIFF_CODES: Record<DifficultyName, string> = { Beginner: "B", Easy: "E", Normal: "N", Hard: "H", Expert: "X" };
const invert = <K extends string>(o: Record<K, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<string, K>;
const STYLE_OF = invert(STYLE_CODES);
const DIFF_OF = invert(DIFF_CODES);

/** Hash of what is played (note times, lanes, hold ends). */
export function notesFingerprint(chart: Chart): string {
  let s = `${chart.notes.length};`;
  for (const n of chart.notes) s += `${n.t},${n.lane},${n.end ?? ""};`;
  return hashString(s);
}

/** Why a chart has no share code, or null when it can have one. */
export function unshareableReason(chart: Chart): string | null {
  const g = chart.meta.generator;
  if (!chart.meta.generated || !g) return "Only generated charts have share codes (authored charts are files).";
  if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(chart.meta.trackId ?? "") || chart.meta.source !== "spotify-analysis") return "Only charts generated from Spotify songs have share codes (audio-file charts depend on your file).";
  if (!DIFF_CODES[chart.meta.difficulty as DifficultyName]) return "This chart's difficulty can't be shared.";
  return null;
}

export function encodeShareCode(chart: Chart): string | null {
  if (unshareableReason(chart)) return null;
  const g = chart.meta.generator!;
  const p = (g.params ?? {}) as { style?: ChartStyle; variation?: number };
  const style = STYLE_CODES[p.style ?? "balanced"] ?? "B";
  const id = chart.meta.trackId!.slice("spotify:track:".length);
  return `SM1-G${g.version}-${id}-${style}-${Math.max(0, Math.floor(p.variation ?? 0))}-${DIFF_CODES[chart.meta.difficulty as DifficultyName]}-${notesFingerprint(chart)}`;
}

/** Reads a code (whitespace and surrounding text are ignored). Returns a message string when it isn't valid. */
export function decodeShareCode(text: string): ShareInfo | string {
  const m = /SM1-G([0-9A-Za-z.]+)-([A-Za-z0-9]{22})-([BRMTF])-(\d{1,4})-([BENHX])-([0-9a-z]{1,8})/i.exec(text.trim());
  if (!m) return "That isn't a spotify!mania share code (they start with SM1-).";
  const style = STYLE_OF[m[3]!.toUpperCase()];
  const difficulty = DIFF_OF[m[5]!.toUpperCase()];
  if (!style || !difficulty) return "That share code is damaged.";
  return { generator: m[1]!, trackUri: `spotify:track:${m[2]!}`, style, variation: Number(m[4]), difficulty, fingerprint: m[6]!.toLowerCase() };
}
