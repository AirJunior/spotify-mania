// Chart model, parsing, migration and validation. Pure: no DOM, no Spotify.
// Format documentation: docs/CHART_FORMAT.md

export type Lane = 0 | 1 | 2 | 3;
export const LANE_COUNT = 4;

export const CHART_FORMAT = "spotify-mania-chart";
/** Current version written by this build. Version 1 files are migrated on load. */
export const CHART_VERSION = 2;
export const SUPPORTED_VERSIONS = [1, 2] as const;

export const DIFFICULTIES = ["Beginner", "Easy", "Normal", "Hard", "Expert"] as const;
export type DifficultyName = (typeof DIFFICULTIES)[number];

export type NoteType = "tap" | "hold";

/** A note. `end` present = hold note. Times are ms from song start. */
export interface Note {
  t: number;
  lane: Lane;
  end?: number;
  /** Optional, informative; must agree with `end`. */
  type?: NoteType;
}

/** Optional timed markers (e.g. section starts). Ignored by gameplay for now. */
export interface ChartEvent {
  t: number;
  type: string;
  value?: unknown;
}

export type ChartSource = "builtin" | "editor" | "import" | "user" | "audio-file" | "spotify-analysis" | "synthetic";
export const CHART_SOURCES: readonly ChartSource[] = ["builtin", "editor", "import", "user", "audio-file", "spotify-analysis", "synthetic"];

export interface GeneratorInfo {
  name: string;
  version: string;
  params?: Record<string, unknown>;
  /** Summary of the analysis the chart was generated from. */
  analysis?: { bpm: number | null; bpmConfidence: number; onsets: number; method: string };
}

export interface ChartMeta {
  /** Song identifier: "spotify:track:…", "file:<fingerprint>", "synthetic:…", or null. */
  trackId: string | null;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
  difficulty: string;
  /** Difficulty rating, roughly 1 (very easy) to 10 (very hard). */
  level?: number;
  creator?: string;
  source: ChartSource;
  /** True when notes were placed by the automatic generator rather than by a person. */
  generated?: boolean;
  generator?: GeneratorInfo;
  /** Local audio the chart was made for (fingerprint only; the audio itself is never stored). */
  audio?: { name: string; size: number; durationMs: number };
  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
}

export interface Chart {
  format: typeof CHART_FORMAT;
  version: 1 | 2;
  /** Chart identifier (required from version 2). */
  id?: string;
  meta: ChartMeta;
  /** offsetMs shifts every note (chart-level sync correction). bpm is informative. */
  timing: { offsetMs: number; bpm: { t: number; bpm: number }[] };
  /** Sorted by t, then lane. */
  notes: Note[];
  events?: ChartEvent[];
}

export function compareNotes(a: Note, b: Note): number {
  return a.t - b.t || a.lane - b.lane;
}

/** Short stable hash (FNV-1a, base36). */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "chart";

/** Deterministic id from song + difficulty + content. */
export function makeChartId(chart: Pick<Chart, "meta" | "notes">): string {
  const m = chart.meta;
  const content = `${m.trackId ?? ""}|${m.title}|${m.artist}|${m.difficulty}|${m.source}|${chart.notes.length}|${chart.notes[0]?.t ?? 0}|${chart.notes.at(-1)?.t ?? 0}`;
  return `${slug(m.title)}-${slug(m.difficulty)}-${hashString(content)}`;
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** Returns human-readable problems; an empty array means the chart is valid. */
export function validateChart(chart: Chart): string[] {
  const errors: string[] = [];
  if (chart?.format !== CHART_FORMAT) errors.push(`Unknown format "${String(chart?.format)}".`);
  if (!(SUPPORTED_VERSIONS as readonly unknown[]).includes(chart?.version)) errors.push(`Unsupported chart version ${String(chart?.version)} (supported: ${SUPPORTED_VERSIONS.join(", ")}).`);
  if (chart?.version === 2 && !nonEmpty(chart.id)) errors.push("Missing chart id.");
  const m = chart?.meta;
  if (!m || typeof m !== "object") {
    errors.push("Missing metadata.");
    return errors;
  }
  if (!nonEmpty(m.title)) errors.push("Missing metadata: title.");
  if (!nonEmpty(m.artist)) errors.push("Missing metadata: artist.");
  if (!nonEmpty(m.difficulty)) errors.push("Missing metadata: difficulty.");
  if (!(typeof m.durationMs === "number" && m.durationMs > 0)) errors.push("meta.durationMs must be a positive number.");
  if (m.level !== undefined && !(typeof m.level === "number" && m.level >= 0 && m.level <= 20)) errors.push("meta.level must be a number from 0 to 20.");
  if (m.source !== undefined && !CHART_SOURCES.includes(m.source)) errors.push(`Unknown chart source "${String(m.source)}".`);
  if (!Number.isFinite(chart.timing?.offsetMs)) errors.push("timing.offsetMs must be a number.");
  if (chart.timing?.bpm !== undefined && !(Array.isArray(chart.timing.bpm) && chart.timing.bpm.every((b) => Number.isFinite(b?.t) && b.bpm > 0 && b.bpm < 1000))) {
    errors.push("timing.bpm must be a list of { t, bpm } with positive BPM.");
  }
  if (!Array.isArray(chart.notes)) {
    errors.push("notes must be an array.");
    return errors;
  }
  const laneLast: (Note | null)[] = [null, null, null, null];
  let prev: Note | null = null;
  chart.notes.forEach((n, i) => {
    const at = `Note ${i} (t=${n?.t}, lane=${n?.lane})`;
    if (!n || typeof n !== "object") return void errors.push(`Note ${i}: not an object.`);
    if (!Number.isFinite(n.t) || n.t < 0) return void errors.push(`${at}: t must be a non-negative number.`);
    if (!Number.isInteger(n.lane) || n.lane < 0 || n.lane >= LANE_COUNT) return void errors.push(`${at}: lane must be 0–3.`);
    if (n.end !== undefined && !(Number.isFinite(n.end) && n.end > n.t)) return void errors.push(`${at}: hold end must be after its start.`);
    if (n.end !== undefined && n.end - n.t < 20) errors.push(`${at}: hold is too short (${n.end - n.t} ms, minimum 20 ms).`);
    if (n.type !== undefined && n.type !== (n.end !== undefined ? "hold" : "tap")) errors.push(`${at}: type "${n.type}" doesn't match the note (${n.end !== undefined ? "has" : "has no"} end time).`);
    if (prev && compareNotes(prev, n) > 0) errors.push(`${at}: notes are not sorted by time.`);
    const last = laneLast[n.lane];
    if (last) {
      if (last.t === n.t && last.end === undefined && n.end === undefined) errors.push(`${at}: duplicate note.`);
      else if (n.t <= (last.end ?? last.t)) errors.push(last.end !== undefined ? `${at}: starts inside the hold at t=${last.t} in lane ${n.lane}.` : `${at}: overlaps the previous note in lane ${n.lane}.`);
    }
    laneLast[n.lane] = n;
    if (typeof m.durationMs === "number" && (n.end ?? n.t) > m.durationMs) errors.push(`${at}: ends after the chart duration.`);
    prev = n;
  });
  if (chart.events !== undefined) {
    if (!Array.isArray(chart.events)) errors.push("events must be an array.");
    else chart.events.forEach((e, i) => {
      if (!e || !Number.isFinite(e.t) || e.t < 0 || !nonEmpty(e.type)) errors.push(`Event ${i}: needs a non-negative t and a type.`);
    });
  }
  return errors;
}

/** Non-fatal observations (shown on import, never block play). */
export function chartWarnings(chart: Chart): string[] {
  const w: string[] = [];
  if (chart.notes.length === 0) w.push("The chart has no notes.");
  const seconds = chart.meta.durationMs / 1000;
  if (seconds > 0 && chart.notes.length / seconds > 25) w.push("Very dense chart (over 25 notes per second).");
  const shortHolds = chart.notes.filter((n) => n.end !== undefined && n.end - n.t < 60).length;
  if (shortHolds) w.push(`${shortHolds} hold${shortHolds === 1 ? " is" : "s are"} shorter than 60 ms.`);
  return w;
}

export type ParseResult = { ok: true; chart: Chart; warnings: string[] } | { ok: false; errors: string[] };

/**
 * Parses chart JSON (string or object) from an untrusted source: rejects
 * corrupt data, migrates version 1, sorts notes, then validates.
 */
export function parseChart(input: unknown): ParseResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, errors: ["The file is not valid JSON (it may be corrupt or truncated)."] };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["The file does not contain a chart object."] };
  const r = raw as Record<string, unknown>;
  if (r["format"] !== CHART_FORMAT) return { ok: false, errors: [`Not a Spotify Mania chart (format "${String(r["format"])}").`] };
  const version = r["version"];
  if (typeof version !== "number" || !(SUPPORTED_VERSIONS as readonly number[]).includes(version)) {
    return { ok: false, errors: [`Unsupported chart version ${String(version)}. This build reads versions ${SUPPORTED_VERSIONS.join(" and ")}.`] };
  }
  const warnings: string[] = [];
  const meta = { ...(r["meta"] as ChartMeta) };
  if (meta && typeof meta === "object") {
    meta.trackId = typeof meta.trackId === "string" && meta.trackId ? meta.trackId : null;
    meta.source ??= "import";
    meta.creator ??= "unknown";
  }
  const notes = Array.isArray(r["notes"]) ? (r["notes"] as Note[]).map((n) => (n && typeof n === "object" ? { ...n } : n)) : (r["notes"] as Note[]);
  if (Array.isArray(notes) && notes.every((n) => n && Number.isFinite(n.t) && Number.isFinite(n.lane))) {
    const sorted = [...notes].sort(compareNotes);
    if (sorted.some((n, i) => n !== notes[i])) warnings.push("Notes were not in time order and have been sorted.");
    notes.splice(0, notes.length, ...sorted);
  }
  const chart: Chart = {
    format: CHART_FORMAT,
    version: CHART_VERSION,
    id: typeof r["id"] === "string" && r["id"] ? (r["id"] as string) : "",
    meta,
    timing: (r["timing"] as Chart["timing"]) ?? { offsetMs: 0, bpm: [] },
    notes,
    ...(r["events"] !== undefined ? { events: r["events"] as ChartEvent[] } : {}),
  };
  if (version === 1) warnings.push("Upgraded from chart format version 1.");
  if (!chart.id && meta && Array.isArray(notes)) chart.id = makeChartId(chart);
  const errors = validateChart(chart);
  if (errors.length) return { ok: false, errors };
  return { ok: true, chart, warnings: [...warnings, ...chartWarnings(chart)] };
}

/** Pretty JSON for export (the documented file format). */
export function serializeChart(chart: Chart): string {
  return JSON.stringify(chart, null, 2);
}
