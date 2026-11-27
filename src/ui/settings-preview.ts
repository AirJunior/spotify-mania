// Live settings preview: a short looping demo chart, auto-played with a
// varied timing pattern so every judgement, hold, chord and effect shows.

import { CHART_FORMAT, type Chart, type Lane, type Note } from "../core/chart/chart.ts";
import { Game } from "../core/gameplay/game.ts";
import { FrameLoop } from "../app/frame-loop.ts";
import { PlayfieldRenderer } from "../render/playfield.ts";
import type { Settings } from "../settings/settings.ts";
import { playfieldConfig } from "./appearance.ts";
import { el } from "./dom.ts";

function demoChart(): Chart {
  const notes: Note[] = [];
  const beat = 400;
  const at = (b: number) => 600 + Math.round(b * beat);
  [0, 1, 2, 3, 2, 1].forEach((l, i) => notes.push({ t: at(i * 0.5), lane: l as Lane }));
  notes.push({ t: at(3.5), lane: 0 }, { t: at(3.5), lane: 3 });
  notes.push({ t: at(4.5), lane: 1, end: at(6.5) });
  [3, 2, 3, 2].forEach((l, i) => notes.push({ t: at(5 + i * 0.5), lane: l as Lane }));
  [0, 1, 2, 3, 0, 1, 2, 3].forEach((l, i) => notes.push({ t: at(7.5 + i * 0.25), lane: l as Lane }));
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  return {
    format: CHART_FORMAT,
    version: 2,
    id: "settings-preview",
    meta: { trackId: null, title: "Preview", artist: "Spotify Mania", durationMs: at(10.5), difficulty: "Preview", source: "builtin" },
    timing: { offsetMs: 0, bpm: [] },
    notes,
  };
}

/** Offsets applied by the auto-player, cycling through judgements. */
const AUTO_OFFSETS = [0, 12, -30, 0, 48, -8, 0, 75, 0, -20, 130];

export function mountPreview(host: HTMLElement, initial: Settings): { update(s: Settings): void; dispose(): void } {
  const stage = el("div", { className: "smania-preview-stage" });
  host.append(el("div", { className: "smania-preview" }, stage, el("div", { className: "smania-preview-caption" }, "Preview · auto-play")));
  const chart = demoChart();
  let settings = initial;
  const renderer = new PlayfieldRenderer(stage, { ...playfieldConfig(settings), heightRatio: 1 });
  let game!: Game;
  let next = 0;
  const releases: { at: number; lane: Lane }[] = [];
  const start = (now: number) => {
    game = new Game(chart, {
      countdownMs: 0,
      windows: settings.windows,
      onJudgement: (lane, j, part, delta) => renderer.onJudgement(lane, j, part, delta, performance.now()),
    });
    renderer.reset();
    next = 0;
    releases.length = 0;
    game.start(now);
  };
  start(performance.now());
  const loop = new FrameLoop((now) => {
    const t = game.songTime(now);
    while (next < chart.notes.length && t >= chart.notes[next]!.t + AUTO_OFFSETS[next % AUTO_OFFSETS.length]!) {
      const n = chart.notes[next]!;
      game.input(n.lane, true, now, now);
      releases.push({ at: (n.end ?? n.t + 70) - t + now, lane: n.lane });
      next++;
    }
    for (let i = releases.length - 1; i >= 0; i--) {
      if (now >= releases[i]!.at) {
        game.input(releases[i]!.lane, false, now, now);
        releases.splice(i, 1);
      }
    }
    game.tick(now);
    renderer.draw(game, now);
    if (game.phase === "finished") start(now);
  });
  loop.start();
  return {
    update(s) {
      settings = s;
      renderer.setConfig({ ...playfieldConfig(s), heightRatio: 1 });
    },
    dispose() {
      loop.stop();
      renderer.dispose();
    },
  };
}
