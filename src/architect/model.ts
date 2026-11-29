// Playlist Architect: the track model and the features the optimiser uses.
//
// Sources, and nothing else:
// - playlist metadata: title, artists, album, duration, position;
// - Spotify's audio analysis summary per track (tempo, loudness, key/mode with
//   confidence, attack density), the same data the chart generator reads;
// - what spotify!mania knows locally: charts and plays per song (familiarity).
// There is no genre data here (it would need Web API calls this app doesn't
// make), so genre is never used or claimed.

import type { TrackSummary } from "../integration/spicetify/spotify-analysis.ts";

export interface ArchTrack {
  uri: string;
  /** Row id in the playlist (needed to move or remove that exact row). */
  uid: string | null;
  title: string;
  artists: string[];
  artistUris: string[];
  album: string;
  albumUri: string | null;
  durationMs: number;
  artUrl: string | null;
}

export interface TrackFeatures {
  /** 0–1, estimated from Spotify's analysis (loudness, attack density, tempo); null without analysis. */
  energy: number | null;
  /** BPM when Spotify is reasonably confident (≥ 0.3), else null. */
  bpm: number | null;
  /** Camelot wheel position (1–12) and letter (A minor / B major) when the key is reliable (confidence ≥ 0.4). */
  camelot: { n: number; letter: "A" | "B" } | null;
  /** 0–1: how familiar the song is to you here (plays and charts in spotify!mania). */
  familiarity: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const norm = (x: number, lo: number, hi: number) => clamp01((x - lo) / (hi - lo));

/**
 * Energy estimate. Weights: loudness 55 % (−20 … −4 dB), attack density 25 % (1 … 6 strong attacks
 * per second), tempo 20 % (70 … 170 BPM). An estimate from analysis metadata, not a measurement
 * of the audio; null when there is no summary.
 */
export function energyOf(s: TrackSummary | null): number | null {
  if (!s || s.loudness === null) return null;
  const tempo = s.tempo && s.tempoConfidence >= 0.3 ? norm(s.tempo, 70, 170) : 0.5;
  return Math.round((0.55 * norm(s.loudness, -20, -4) + 0.25 * norm(s.attackRate, 1, 6) + 0.2 * tempo) * 1000) / 1000;
}

/** Pitch class (0 = C) + mode → Camelot (8B = C major, 5A = C minor). */
const MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
export function camelotOf(s: TrackSummary | null): TrackFeatures["camelot"] {
  if (!s || s.key < 0 || s.key > 11 || (s.mode !== 0 && s.mode !== 1) || s.keyConfidence < 0.4) return null;
  return s.mode === 1 ? { n: MAJOR[s.key]!, letter: "B" } : { n: MINOR[s.key]!, letter: "A" };
}
export const camelotLabel = (c: TrackFeatures["camelot"]) => (c ? `${c.n}${c.letter}` : "—");

/** Harmonic distance on the Camelot wheel: 0 same, 1 neighbour or relative key, 2+ further. */
export function keyDistance(a: TrackFeatures["camelot"], b: TrackFeatures["camelot"]): number | null {
  if (!a || !b) return null;
  const step = Math.min(Math.abs(a.n - b.n), 12 - Math.abs(a.n - b.n));
  if (a.letter === b.letter) return step;
  return step === 0 ? 1 : step + 1;
}

/** Tempo difference in BPM, allowing half/double time (a 70 BPM song next to a 140 BPM one is close). */
export function tempoDistance(a: number | null, b: number | null): number | null {
  if (!a || !b) return null;
  return Math.min(Math.abs(a - b), Math.abs(a * 2 - b), Math.abs(a - b * 2));
}

export function featuresOf(s: TrackSummary | null, familiarity: number): TrackFeatures {
  return {
    energy: energyOf(s),
    bpm: s?.tempo && s.tempoConfidence >= 0.3 ? Math.round(s.tempo * 10) / 10 : null,
    camelot: camelotOf(s),
    familiarity: clamp01(familiarity),
  };
}

// ---------- Duplicates and comparison ----------

/** Title without version noise: "Song - Remastered 2011", "Song (Live)", "(feat. X)", "[Radio Edit]". */
export function baseTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s*[([](feat|ft|with)\.?[^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+.*$/, "")
    .replace(/\s*[([][^)\]]*(remaster|live|edit|version|mix|mono|stereo|acoustic|demo|deluxe)[^)\]]*[)\]]/g, "")
    .replace(/[^a-z0-9À-￿]+/g, " ")
    .trim();
}

export interface DuplicateGroup {
  kind: "exact" | "version";
  /** Indexes into the track list; the first is the one kept. */
  indexes: number[];
}

/** Exact duplicates (same track twice) and likely other versions (same base title and first artist). */
export function findDuplicates(tracks: readonly ArchTrack[]): DuplicateGroup[] {
  const out: DuplicateGroup[] = [];
  const byUri = new Map<string, number[]>();
  tracks.forEach((t, i) => byUri.set(t.uri, [...(byUri.get(t.uri) ?? []), i]));
  for (const idx of byUri.values()) if (idx.length > 1) out.push({ kind: "exact", indexes: idx });
  const byBase = new Map<string, number[]>();
  tracks.forEach((t, i) => {
    const key = `${baseTitle(t.title)}|${(t.artists[0] ?? "").toLowerCase()}`;
    byBase.set(key, [...(byBase.get(key) ?? []), i]);
  });
  for (const idx of byBase.values()) {
    const uris = new Set(idx.map((i) => tracks[i]!.uri));
    if (uris.size > 1) out.push({ kind: "version", indexes: [...uris].map((u) => idx.find((i) => tracks[i]!.uri === u)!) });
  }
  return out;
}

/** Two playlists side by side: in both, only in A, only in B (by track uri). */
export function comparePlaylists(a: readonly ArchTrack[], b: readonly ArchTrack[]): { both: ArchTrack[]; onlyA: ArchTrack[]; onlyB: ArchTrack[] } {
  const inB = new Set(b.map((t) => t.uri));
  const inA = new Set(a.map((t) => t.uri));
  const uniq = (xs: readonly ArchTrack[]) => xs.filter((t, i) => xs.findIndex((x) => x.uri === t.uri) === i);
  return { both: uniq(a.filter((t) => inB.has(t.uri))), onlyA: uniq(a.filter((t) => !inB.has(t.uri))), onlyB: uniq(b.filter((t) => !inA.has(t.uri))) };
}
