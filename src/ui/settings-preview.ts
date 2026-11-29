// Live gameplay preview: a short looping demo chart, auto-played with a
// varied timing pattern so every judgement, hold, chord and effect shows.
//
// It uses the real renderer and the same settings → renderer mapping as the
// game (playfieldConfig), and mirrors the game screen's layout rules: the
// playfield is as wide as in game (lanes, gaps, room for side text), moved by
// the playfield position, with the score panel on its configured side.
// Not shown: the song info / lyrics panel and the in-game background artwork.

import { CHART_FORMAT, type Chart, type Lane, type Note } from "../core/chart/chart.ts";
import { Game } from "../core/gameplay/game.ts";
import { FrameLoop } from "../app/frame-loop.ts";
import { PlayfieldRenderer, SIDE_TEXT_ROOM } from "../render/playfield.ts";
import { chartSignal } from '../render/environment.ts';
import { mountEnvironment } from './environment-setup.ts';
import type { Settings } from "../settings/settings.ts";
import { playfieldConfig } from "./appearance.ts";
import { el } from "./dom.ts";

export type PreviewDensity = "light" | "normal" | "dense";

export function demoChart(density: PreviewDensity = "normal"): Chart {
  const notes: Note[] = [];
  const beat = 400;
  const at = (b: number) => 600 + Math.round(b * beat);
  [0, 1, 2, 3, 2, 1].forEach((l, i) => notes.push({ t: at(i * 0.5), lane: l as Lane }));
  notes.push({ t: at(3.5), lane: 0 }, { t: at(3.5), lane: 3 });
  notes.push({ t: at(4.5), lane: 1, end: at(6.5) });
  [3, 2, 3, 2].forEach((l, i) => notes.push({ t: at(5 + i * 0.5), lane: l as Lane }));
  [0, 1, 2, 3, 0, 1, 2, 3].forEach((l, i) => notes.push({ t: at(7.5 + i * 0.25), lane: l as Lane }));
  if (density === "dense") {
    // Extra notes a quarter beat later, in the opposite lane (never on top of a hold).
    for (const n of notes.slice()) {
      const lane = ((n.lane + 2) % 4) as Lane;
      const t = n.t + beat / 4;
      if (n.end === undefined && !notes.some((m) => m.lane === lane && (Math.abs(m.t - t) < 60 || (m.end !== undefined && t >= m.t - 60 && t <= m.end + 60)))) notes.push({ t, lane });
    }
  }
  if (density === "light") {
    const keep = notes.filter((n, i) => n.end !== undefined || i % 2 === 0);
    notes.length = 0;
    notes.push(...keep);
  }
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  return {
    format: CHART_FORMAT,
    version: 2,
    id: "settings-preview",
    meta: { trackId: null, title: "Preview", artist: "Spotify Mania", durationMs: at(10.5), difficulty: "Preview", source: "builtin" },
    timing: { offsetMs: 0, bpm: [{ t: 600, bpm: 150 }] },
    // Bars and a phrase change, so the environment preview shows rhythm and phrase reactions.
    events: [0, 4, 8].map((b) => ({ t: at(b), type: "downbeat" })).concat([{ t: at(0), type: "phrase" }, { t: at(7.5), type: "phrase" }]),
    notes,
  };
}

/** Offsets applied by the auto-player, cycling through judgements. */
const AUTO_OFFSETS = [0, 12, -30, 0, 48, -8, 0, 75, 0, -20, 130];

/** Playfield width as the game screen computes it (game-screen.ts). */
export function previewPlayfieldWidth(s: Settings): number {
  const sideRoom = Math.abs(s.judgementX) > 0.25 || Math.abs(s.comboX) > 0.25 ? SIDE_TEXT_ROOM * 2 : 0;
  return s.laneWidth * 4 + s.laneGap * 3 + 8 + sideRoom;
}

export interface PreviewControls {
  /** Auto-play, or play it yourself with your lane keys. */
  setAuto(on: boolean): void;
  setPaused(on: boolean): void;
  restart(): void;
  /** Playback speed of the demo (0.25–2). */
  setRate(r: number): void;
  setDensity(d: PreviewDensity): void;
  setHud(on: boolean): void;
}
export interface PreviewOptions {
  /** Every judgement (hit sounds in the Skin Studio). */
  onJudgement?: (lane: number, j: "perfect" | "great" | "good" | "miss", part: "tap" | "head" | "tail", combo: number) => void;
}

export function mountPreview(host: HTMLElement, initial: Settings, opts: PreviewOptions = {}): { update(s: Settings): void; dispose(): void; controls: PreviewControls } {
  const stage = el("div", { className: "smania-preview-stage" });
  const scoreEl = el("div", { className: "smania-preview-score" });
  const accEl = el("div", { className: "smania-preview-acc" });
  const hud = el("div", { className: "smania-preview-hud" }, scoreEl, accEl);
  const field = el("div", { className: "smania-preview-field" }, stage, hud);
  const note = el("div", { className: "smania-preview-caption" });
  host.append(el("div", { className: "smania-preview" }, field, note));
  let chart = demoChart();
  let settings = initial;
  // A virtual clock, so the demo can pause and change speed (game and effects slow down together).
  let vnow = performance.now();
  let lastReal = vnow;
  let rate = 1;
  let paused = false;
  let auto = true;
  let hudOn = true;
  const renderer = new PlayfieldRenderer(stage, { ...playfieldConfig(settings), heightRatio: 1 });
  // The same environment renderer as the game, driven by the demo chart's beat grid (the preview has no music).
  const env = mountEnvironment(field, stage, settings);
  env.renderer.setSignal(chartSignal(chart));
  let game!: Game;
  let next = 0;
  const releases: { at: number; lane: Lane }[] = [];

  /** Width, position and HUD placement, following the same settings as the game screen. */
  const layout = () => {
    const s = settings;
    const box = field.clientWidth || 360;
    const w = Math.min(box, previewPlayfieldWidth(s));
    stage.style.width = `${w}px`;
    stage.style.transform = `translateX(${Math.round((s.playfieldX * (box - w)) / 2)}px)`;
    hud.dataset["side"] = s.scoreSide;
    hud.dataset["align"] = s.scoreAlign;
    hud.style.setProperty("--hud-scale", String(s.hudScale));
    scoreEl.hidden = !s.showScore;
    accEl.hidden = !s.showAccuracy;
    hud.hidden = !hudOn || (!s.showScore && !s.showAccuracy);
    const clipped = previewPlayfieldWidth(s) > box;
    const what = auto ? "auto-play" : `play it: ${s.bindings.map((b) => b.replace(/^Key/, "")).join(" ")}`;
    note.textContent = clipped ? `Preview · ${what} · lanes narrowed to fit this pane (full width in game)` : `Preview · ${what}`;
  };
  const resize = new ResizeObserver(() => layout());
  resize.observe(field);

  const start = (now: number) => {
    game = new Game(chart, {
      countdownMs: 0,
      windows: settings.windows,
      onJudgement: (lane, j, part, delta) => {
        renderer.onJudgement(lane, j, part, delta, vnow);
        opts.onJudgement?.(lane, j, part, game.session.score.combo);
      },
    });
    renderer.reset();
    env.restart();
    next = 0;
    releases.length = 0;
    game.start(now);
  };
  layout();
  start(performance.now());
  let lastScore = -1;
  // Play it yourself: your lane keys while the preview is in "Play" mode.
  const keyLane = (e: KeyboardEvent) => settings.bindings.indexOf(e.code);
  const onKey = (e: KeyboardEvent) => {
    if (auto || paused || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const lane = keyLane(e);
    if (lane < 0) return;
    e.preventDefault();
    game.input(lane as Lane, e.type === "keydown", vnow, vnow);
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  const loop = new FrameLoop((real) => {
    if (!paused) vnow += Math.min(100, real - lastReal) * rate;
    lastReal = real;
    const now = vnow;
    const t = game.songTime(now);
    while (auto && next < chart.notes.length && t >= chart.notes[next]!.t + AUTO_OFFSETS[next % AUTO_OFFSETS.length]!) {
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
    env.draw(game.songTime(now), now, true);
    const sc = game.session.score;
    if (sc.score !== lastScore) {
      lastScore = sc.score;
      scoreEl.textContent = sc.score.toLocaleString("en-US");
      accEl.textContent = `${(sc.accuracy * 100).toFixed(2)}%`;
    }
    if (game.phase === "finished") start(now + 400);
  });
  loop.start();
  return {
    update(s) {
      settings = s;
      renderer.setConfig({ ...playfieldConfig(s), heightRatio: 1 });
      env.update(s);
      layout();
    },
    controls: {
      setAuto(on) {
        auto = on;
        for (const r of releases) game.input(r.lane, false, vnow, vnow);
        releases.length = 0;
        start(vnow);
        layout();
      },
      setPaused(on) {
        paused = on;
      },
      restart() {
        start(vnow);
      },
      setRate(r) {
        rate = Math.min(2, Math.max(0.25, r));
      },
      setDensity(d) {
        chart = demoChart(d);
        env.renderer.setSignal(chartSignal(chart));
        start(vnow);
      },
      setHud(on) {
        hudOn = on;
        layout();
      },
    },
    dispose() {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      loop.stop();
      resize.disconnect();
      renderer.dispose();
      env.dispose();
    },
  };
}
