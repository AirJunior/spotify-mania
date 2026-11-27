// Built-in ~60 s synthetic test chart (128 BPM), written as beat-based
// patterns and emitted in the standard chart format.

import { compareNotes, type Chart, type Lane, type Note } from "../core/chart/chart.ts";

const BPM = 128;
const BEAT = 60_000 / BPM; // 468.75 ms
const START = 2000; // first note at 2 s

export function createTestChart(): Chart {
  return buildChart();
}

/** Normal and an easier variant (whole beats only, chords reduced to one note). */
export function createTestCharts(): Chart[] {
  const normal = buildChart();
  const notes: Note[] = [];
  for (const n of normal.notes) {
    const beat = (n.t - START) / BEAT;
    if (Math.abs(beat - Math.round(beat)) > 0.01) continue;
    if (notes.length && notes[notes.length - 1]!.t === n.t) continue;
    if (notes.some((m) => m.lane === n.lane && m.end !== undefined && m.end >= n.t)) continue;
    notes.push(n);
  }
  return [
    { ...normal, id: "builtin-test-pattern-easy", meta: { ...normal.meta, difficulty: "Easy", level: 1 }, notes },
    { ...normal, id: "builtin-test-pattern-normal", meta: { ...normal.meta, level: 3 } },
  ];
}

function buildChart(): Chart {
  const notes: Note[] = [];
  const at = (beat: number) => Math.round(START + beat * BEAT);
  const tap = (beat: number, lane: Lane) => notes.push({ t: at(beat), lane });
  const hold = (beat: number, lane: Lane, beats: number) => notes.push({ t: at(beat), lane, end: at(beat + beats) });

  // A (beats 0–15): single notes walking across all lanes.
  const walk: Lane[] = [0, 1, 2, 3, 3, 2, 1, 0];
  for (let b = 0; b < 16; b++) tap(b, walk[b % 8]!);

  // B (16–31): repeated notes (eighth-note jacks every other beat).
  const jackLanes: Lane[] = [0, 3, 1, 2];
  for (let b = 16; b < 32; b++) {
    const lane = jackLanes[(b - 16) % 4]!;
    tap(b, lane);
    if (b % 2 === 0) tap(b + 0.5, lane);
  }

  // C (32–47): holds on outer lanes with taps alongside.
  for (let b = 32; b < 48; b += 2) {
    const outer: Lane = (b / 2) % 2 === 0 ? 0 : 3;
    hold(b, outer, 1.5);
    tap(b, outer === 0 ? 2 : 1);
    tap(b + 1, outer === 0 ? 1 : 2);
  }

  // D (48–63): two-note chords.
  const chords: [Lane, Lane][] = [[0, 2], [1, 3], [0, 3], [1, 2]];
  for (let b = 48; b < 64; b++) {
    const [x, y] = chords[(b - 48) % 4]!;
    tap(b, x);
    tap(b, y);
  }

  // E (64–79): eighth-note stream.
  const stream: Lane[] = [0, 1, 2, 3, 2, 1];
  for (let k = 0; k < 32; k++) tap(64 + k * 0.5, stream[k % 6]!);

  // F (80–95): long inner holds with outer taps.
  for (let b = 80; b < 96; b += 4) {
    hold(b, ((b - 80) / 4) % 2 === 0 ? 1 : 2, 3);
    for (let k = 0; k < 4; k++) tap(b + k, k % 2 === 0 ? 0 : 3);
  }

  // G (96–111): simultaneous outer holds with inner taps.
  for (let b = 96; b < 112; b += 4) {
    hold(b, 0, 2);
    hold(b, 3, 2);
    tap(b + 1, 1);
    tap(b + 1.5, 2);
    tap(b + 2, 1);
    tap(b + 2.5, 2);
    tap(b + 3, 0);
    tap(b + 3, 3);
  }

  // H (112–120): singles, then a four-lane finale chord.
  const outro: Lane[] = [3, 2, 1, 0];
  for (let b = 112; b < 120; b++) tap(b, outro[(b - 112) % 4]!);
  for (const lane of [0, 1, 2, 3] as Lane[]) tap(120, lane);

  notes.sort(compareNotes);
  return {
    format: "spotify-mania-chart",
    version: 2,
    id: "builtin-test-pattern-normal",
    meta: {
      trackId: "synthetic:test-chart",
      title: "Test Pattern",
      artist: "Spotify Mania",
      durationMs: 60_000,
      difficulty: "Normal",
      creator: "built-in",
      source: "builtin",
      generated: false,
    },
    timing: { offsetMs: 0, bpm: [{ t: START, bpm: BPM }] },
    notes,
  };
}
