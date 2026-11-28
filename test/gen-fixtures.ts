// Synthetic test material for the chart generator (no copyrighted audio):
// - audio: rendered drum/pluck/pad tracks analysed by the built-in analysis;
// - spotify: Spotify-style analysis data built section by section, with known
//   rhythm grid, syncopation, melody and loudness, so a song's "potential" is
//   known by construction (sparse ballad … dense syncopated drum and bass).

import type { Spec } from "./synth.ts";

export const AUDIO_FIXTURES: Record<string, Spec> = {
  sparse80: { bpm: 80, bars: 12, kick: "x...............", pads: [[220, 277, 330], [175, 220, 262]] },
  ballad72: { bpm: 72, bars: 12, kick: "x.......x.......", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", pads: [[220, 277, 330], [196, 247, 294]] },
  rock90: { bpm: 90, bars: 16, kick: "x.......x.x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
  shuffle100: { bpm: 100, bars: 14, steps: 3, kick: "x.....x.....", snare: "...x.....x..", hat: "x.xx.xx.xx.x" },
  syncop110: { bpm: 110, bars: 16, kick: "x..x..x...x..x..", snare: "....x.......x...", hat: "xxxxxxxxxxxxxxxx", pluck: "x..x..x.x.x..x.." },
  house128: { bpm: 128, bars: 20, kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...x." },
  busy140: { bpm: 140, bars: 24, kick: "x..x..x...x.x...", snare: "....x..x....x.x.", hat: "xxxxxxxxxxxxxxxx", pluck: "x.xxx.x.xx.xx.x." },
  fast160: { bpm: 160, bars: 24, kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
  tempoChange: { bpm: (b) => (b < 10 ? 100 : 125), bars: 20, kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
};

interface SectionSpec {
  bars: number;
  /** Rhythm per bar: one char per 16th; "X" accent, "x" hit, "." none. */
  rhythm: string;
  /** Loudness (dB, about -30…-4). */
  loud: number;
  /** Melodic movement: 0 = repeated note, 1 = wide steps. */
  melody: number;
  /** Attack sharpness 0–1 (drums high, pads low). */
  attack: number;
}

const tone = (pc: number) => Array.from({ length: 12 }, (_, k) => (k === ((pc % 12) + 12) % 12 ? 1 : 0.07));

/** Builds Spotify audio-analysis JSON (as Spicetify.getAudioData returns) from sections. */
export function spotifySong(bpm: number, sections: SectionSpec[]): Record<string, unknown> {
  const beat = 60 / bpm;
  const sixteenth = beat / 4;
  const beats: { start: number; duration: number; confidence: number }[] = [];
  const bars: { start: number }[] = [];
  const segments: Record<string, unknown>[] = [];
  const secs: Record<string, unknown>[] = [];
  let t = 0;
  let pcWalk = 0;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const s of sections) {
    const start = t;
    for (let bar = 0; bar < s.bars; bar++) {
      bars.push({ start: t });
      for (let b = 0; b < 4; b++) beats.push({ start: t + b * beat, duration: beat, confidence: 0.9 });
      // One segment per hit; a held note fills until the next hit.
      const hits = [...s.rhythm].map((c, i) => ({ c, i })).filter((x) => x.c !== ".");
      if (!hits.length) segments.push({ start: t, duration: 4 * beat, confidence: 0.3, loudness_start: s.loud - 2, loudness_max: s.loud, pitches: tone(pcWalk), timbre: [0, 40, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0] });
      hits.forEach((h, k) => {
        const st = t + h.i * sixteenth;
        const next = hits[k + 1] ? t + hits[k + 1]!.i * sixteenth : t + 16 * sixteenth;
        pcWalk += Math.round((rnd() * 2 - 1) * 5 * s.melody);
        const accent = h.c === "X";
        segments.push({
          start: st,
          duration: next - st,
          confidence: 0.5 + 0.5 * s.attack,
          loudness_start: s.loud - (accent ? 22 : 12) * s.attack - 3,
          loudness_max: s.loud + (accent ? 2 : 0),
          pitches: tone(pcWalk),
          timbre: [0, 30 + 40 * (pcWalk % 3), 0, 100 * s.attack * (accent ? 1 : 0.7), 0, 0, 0, 0, 0, 0, 0, 0],
        });
      });
      t += 4 * beat;
    }
    secs.push({ start, duration: t - start, loudness: s.loud, key: 0, key_confidence: 0.2, tempo: bpm });
  }
  return { track: { duration: t, tempo: bpm, tempo_confidence: 0.9 }, beats, bars, tatums: [], segments, sections: secs };
}

const verse = (loud: number, rhythm: string, melody = 0.3, attack = 0.7, bars = 8): SectionSpec => ({ bars, rhythm, loud, melody, attack });

export const SPOTIFY_FIXTURES: Record<string, Record<string, unknown>> = {
  // Low potential: slow, sparse, soft.
  ambient70: spotifySong(70, [verse(-26, "X.......x.......", 0.2, 0.2, 6), verse(-22, "X.......x...x...", 0.3, 0.25, 8), verse(-26, "X...............", 0.2, 0.2, 6)]),
  ballad76: spotifySong(76, [verse(-20, "X...x...x...x...", 0.4, 0.4), verse(-14, "X...x.x.x...x.x.", 0.5, 0.5), verse(-20, "X...x...x...x...", 0.4, 0.4), verse(-14, "X...x.x.x...x.x.", 0.5, 0.5)]),
  // Moderate potential: steady eighths, a busier chorus.
  pop110: spotifySong(110, [verse(-16, "X.x.x.x.X.x.x.x.", 0.3), verse(-10, "X.x.xxx.X.x.xxx.", 0.4, 0.8), verse(-16, "X.x.x.x.X.x.x.x.", 0.3), verse(-9, "X.x.xxx.X.x.xxx.", 0.4, 0.8)]),
  pianoMelodic96: spotifySong(96, [verse(-18, "X.xxX.xxX.xxX.xx", 0.9, 0.35), verse(-14, "XxxxXxxxX.xxXxxx", 1, 0.4), verse(-18, "X.xxX.xxX.xxX.xx", 0.9, 0.35)]),
  // High potential: dense sixteenths, syncopation, accents; a quiet breakdown.
  edm128: spotifySong(128, [verse(-14, "X.x.X.x.X.x.X.x.", 0.2, 0.9), verse(-6, "XxxxXxxxXxxxXxxx", 0.3, 0.95), verse(-20, "X.......X.......", 0.4, 0.4, 4), verse(-5, "XxxxXxxXxxXxXxxx", 0.3, 0.95)]),
  dnb174: spotifySong(174, [verse(-10, "X.x.x.xXx.x.X.x.", 0.3, 0.95), verse(-6, "X.xXx.xXX.xXx.xX", 0.4, 0.95, 12), verse(-8, "XxxXxxXxXxxXxXxx", 0.4, 0.95, 12)]),
  syncFunk116: spotifySong(116, [verse(-12, "X..x..x.X..x.x..", 0.5, 0.85), verse(-8, "X.xx.xx.X.xx.xxx", 0.6, 0.9), verse(-12, "X..x..x.X..x.x..", 0.5, 0.85), verse(-8, "X.xx.xx.X.xx.xxx", 0.6, 0.9)]),
};
