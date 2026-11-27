// Gameplay screen: playfield canvas + side HUD + pause overlay.
// Composition only: logic lives in Game, drawing in PlayfieldRenderer.
// Two clock modes: simulated (standalone/test charts) or synced to an external
// player through the PlaybackSource interface (Spotify).

import type { Chart } from "../core/chart/chart.ts";
import { Game, type GamePhase } from "../core/gameplay/game.ts";
import type { Judgement } from "../core/judgement/judgement.ts";
import { grade, type Grade, type HoldOutcome } from "../core/scoring/scoring.ts";
import { SimulatedClock, type SongClock } from "../core/timing/clock.ts";
import { SyncedClock, type IngestResult } from "../core/timing/synced-clock.ts";
import { FrameLoop } from "../app/frame-loop.ts";
import { KeyboardInput, keyLabel } from "../input/keyboard.ts";
import { provideDiagnostics } from "../app/diagnostics.ts";
import { positionAt, type PlaybackEvent, type PlaybackSource, type TrackInfo } from "../platform/playback.ts";
import { PlayfieldRenderer, SIDE_TEXT_ROOM } from "../render/playfield.ts";
import { playfieldConfig } from "./appearance.ts";
import type { Settings } from "../settings/settings.ts";
import { el } from "./dom.ts";
import { mountSongInfo } from "./song-info.ts";
import { bestScore, recordRun, type PbOutcome } from "./best-scores.ts";
import { mountBackground } from "../customize/backgrounds.ts";

export interface RunResult {
  chart: Chart;
  practice: boolean;
  rate: number;
  /** The Spotify track the run was synced to, if any. */
  track: { uri: string; title: string; artists: string } | null;
  score: number;
  accuracy: number;
  grade: Grade;
  maxCombo: number;
  fullCombo: boolean;
  counts: Record<Judgement, number>;
  holds: Record<HoldOutcome, number>;
  totalObjects: number;
  meanOffset: number;
  early: number;
  late: number;
  /** True when the song ended before the chart did. */
  endedEarly: boolean;
  /** Personal-best comparison (null when the run doesn't count: practice, slowed down, ended early). */
  pb: PbOutcome | null;
}

export interface GameScreenOptions {
  chart: Chart;
  settings: Settings;
  practice: boolean;
  /** Sync to this track in an external player instead of a simulated clock. */
  spotify?: { source: PlaybackSource; track: { uri: string; title: string; artists: string; contextUri?: string | undefined } };
  onFinish: (result: RunResult) => void;
  onQuit: () => void;
  /** Start the same run again from scratch (used after interruptions). */
  onRetry: () => void;
  /** Mounts time-synced lyrics for the synced track into a host; returns a disposer. */
  mountLyrics?: (host: HTMLElement, source: PlaybackSource) => () => void;
  /** Opens the Customization Studio (leaving the run). */
  onStudio?: () => void;
  /** Saves settings changed from the pause menu (note speed, offsets, effects, lyrics). */
  onSettingsChange?: (patch: Partial<Settings>) => void;
}

const HUD_INTERVAL_MS = 100;
const RESULTS_DELAY_MS = 700;

export function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Overlay = "paused" | "spotify-paused" | "jump" | "changed" | "unavailable" | "preparing" | "failed" | "resuming";

export function mountGameScreen(root: HTMLElement, o: GameScreenOptions): () => void {
  const { chart, settings } = o;
  const spotify = o.spotify ?? null;
  const practice = spotify ? false : o.practice; // Spotify playback speed can't be changed
  const rate = practice ? settings.practiceRate : 1;

  // ---- HUD (text updated in place, throttled) ----
  const scoreEl = el("div", { className: "smania-hud-score" });
  const accEl = el("div", { className: "smania-hud-acc" });
  const bestEl = el("div", { className: "smania-hud-best", hidden: true }, "New best");
  const timeEl = el("div", { className: "smania-hud-time" });
  const countEls = {
    perfect: el("dd", { className: "is-perfect" }),
    great: el("dd", { className: "is-great" }),
    good: el("dd", { className: "is-good" }),
    miss: el("dd", { className: "is-miss" }),
  };
  const holdsEl = el("dd");
  const pauseChip = el("div", { className: "smania-chip is-paused", hidden: true }, "Paused");
  const songInfoHost = el("div", { className: "smania-hud-song" });
  const lyricsHost = el("div", { className: "smania-hud-lyrics" });
  const setNowPlayingSize = (v: number) => {
    for (const h of [songInfoHost, lyricsHost]) h.style.setProperty("zoom", String(v));
  };
  setNowPlayingSize(settings.nowPlayingScale);

  // ---- Overlay ----
  const stage = el("div", { className: "smania-stage" });
  const ovTitle = el("div", { className: "smania-pause-title" });
  const ovMsg = el("p", { className: "smania-pause-msg" });
  const ovActions = el("div", { className: "smania-pause-actions" });
  const ovHint = el("div", { className: "smania-pause-hint" });
  const ovOptions = el("div", { className: "smania-pause-options", hidden: true });
  const ovKicker = el("div", { className: "smania-pause-kicker" }, spotify ? `${spotify.track.title} · ${chart.meta.difficulty}` : chart.meta.title);
  const ovMain = el("div", { className: "smania-pause-main" }, el("div", { className: "smania-pause-lanes", "aria-hidden": "true" }, el("i"), el("i"), el("i"), el("i")), ovKicker, ovTitle, ovMsg, ovActions, ovHint);
  const overlayEl = el("div", { className: "smania-pause", hidden: true, role: "dialog", "aria-live": "polite" }, el("div", { className: "smania-pause-card" }, ovMain, ovOptions));
  const stageWrap = el("div", { className: "smania-stage-wrap" }, stage);
  const sideRoom = Math.abs(settings.judgementX) > 0.25 || Math.abs(settings.comboX) > 0.25 ? SIDE_TEXT_ROOM * 2 : 0;
  stageWrap.style.setProperty("--pf-width", `${settings.laneWidth * 4 + settings.laneGap * 3 + 8 + sideRoom}px`);

  const countRow = (label: string, dd: HTMLElement) => [el("dt", null, label), dd];
  const label = spotify ? `${chart.meta.generated ? "Generated" : chart.meta.source === "builtin" ? "Test chart" : "Chart"} · ${chart.meta.difficulty}${chart.meta.level ? ` · Lv ${chart.meta.level}` : ""}` : practice ? `Practice · ${rate}×` : chart.meta.difficulty;
  root.replaceChildren(
    el(
      "div",
      { className: "smania-game", "data-score-side": settings.scoreSide, "data-score-align": settings.scoreAlign, style: `--pf-x:${settings.playfieldX};--hud-scale:${settings.hudScale}` },
      el(
        "aside",
        { className: "smania-hud is-left" },
        el("div", { className: "smania-hud-label" }, label),
        spotify ? songInfoHost : el("div", { className: "smania-hud-title" }, chart.meta.title),
        spotify ? null : el("div", { className: "smania-hud-artist" }, chart.meta.artist),
        timeEl,
        pauseChip,
        lyricsHost,
      ),
      stageWrap,
      el(
        "aside",
        { className: "smania-hud is-right" },
        scoreEl,
        bestEl,
        accEl,
        el(
          "dl",
          { className: "smania-hud-counts" },
          ...countRow("Perfect", countEls.perfect),
          ...countRow("Great", countEls.great),
          ...countRow("Good", countEls.good),
          ...countRow("Miss", countEls.miss),
          ...countRow("Holds", holdsEl),
        ),
      ),
      overlayEl,
    ),
  );
  const unmountSong = spotify ? mountSongInfo(songInfoHost, spotify.source) : null;
  let unmountLyrics = spotify && settings.showLyricsInGame && o.mountLyrics ? o.mountLyrics(lyricsHost, spotify.source) : null;

  // Gameplay background (only when the gameplay screen has its own in the look).
  const unmountBg = mountBackground(root.firstElementChild as HTMLElement, "gameplay", true);
  const renderer = new PlayfieldRenderer(stage, playfieldConfig(settings));
  // Beat pulse only when the tempo is trustworthy (authored, or confidently detected).
  const an = chart.meta.generator?.analysis;
  if (!an || an.bpmConfidence >= 0.6) renderer.setBeats(chart.timing.bpm ?? [], chart.timing.offsetMs);
  const motion = settings.effects === "full" && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const pbEligible = !practice && rate === 1;
  const prevBest = pbEligible ? bestScore(chart) : 0;
  let pb: PbOutcome | null = null;
  let shownBest = false;
  let lastScore = 0;
  let lastAcc = 1;
  let lastTier = "";
  scoreEl.hidden = !settings.showScore;
  accEl.hidden = !settings.showAccuracy;

  // ---- Clock & game ----
  const sync = spotify ? new SyncedClock() : null;
  let clock: SongClock;
  if (sync) clock = sync;
  else {
    const sim = new SimulatedClock();
    sim.rate = rate;
    clock = sim;
  }
  let hudDirty = true;
  let lastHudAt = -Infinity;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let endedEarly = false;
  // Spotify-mode state.
  let overlay: Overlay | null = null;
  let interrupted = false; // track change / unavailable: this run is over
  let startRequested = false; // we asked Spotify to play at song time 0
  let startedPlayback = false; // Spotify has actually started this run
  let lastIngest: IngestResult | null = null;
  const syncStats = { synced: 0, snaps: 0, jumps: 0, maxSlewErr: 0 };

  const game = new Game(chart, {
    clock,
    windows: settings.windows,
    countdownMs: settings.countdownMs,
    audioOffsetMs: settings.audioOffsetMs,
    resumeCountdown: !spotify,
    onJudgement: (lane, j, part, delta) => {
      renderer.onJudgement(lane, j, part, delta, performance.now());
      hudDirty = true;
    },
    onPhaseChange: (phase) => onPhase(phase),
  });

  function ingest(perf: number): void {
    if (!sync || !spotify || interrupted) return;
    const s = spotify.source.snapshot(perf);
    if (!s.available || s.track?.uri !== spotify.track.uri) return;
    const r = sync.ingest({ positionMs: s.positionMs, atPerfMs: s.atPerfMs, advancing: s.playing && !s.buffering }, perf);
    lastIngest = r;
    if (r.kind === "synced") {
      syncStats.synced++;
      startedPlayback = true;
    } else if (r.kind === "snap") syncStats.snaps++;
    else if (r.kind === "ok") syncStats.maxSlewErr = Math.max(syncStats.maxSlewErr, Math.abs(r.errorMs));
    else if (r.kind === "jump") {
      syncStats.jumps++;
      // The song looped (repeat one) or skipped after the chart was done: that is the end, not an interruption.
      if (chartDone()) {
        musicEnded(perf);
        return;
      }
      if (game.phase === "playing") {
        game.pause(perf);
        setOverlay("jump");
      }
    }
  }

  /** Song time last seen while playing (before any jump or track change). */
  let lastSongTime = -Infinity;
  /** True once every note has passed (allowing 1.5 s), so the music moving on ends the run normally. */
  const chartDone = () => lastSongTime >= game.session.lastNoteEnd - 1500;
  /**
   * The music finished (or moved on) and ended the run. It only ended *early* if
   * notes were still unplayed; those count as misses, so the score stays honest
   * and the run still counts toward personal bests.
   */
  const musicEnded = (perf: number) => {
    endedEarly = !game.session.complete;
    game.end(perf);
  };

  const loop = new FrameLoop((now) => {
    if (sync && spotify && !interrupted) {
      if (sync.waitingForStart(now) && !startRequested && game.phase !== "paused") {
        startRequested = true;
        void spotify.source.play();
      }
      ingest(now);
    }
    game.tick(now);
    if (game.phase === "playing") lastSongTime = game.songTime(now);
    renderer.draw(game, now);
    if ((hudDirty || now - lastHudAt >= 500) && now - lastHudAt >= HUD_INTERVAL_MS) updateHud(now);
  });

  const setText = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  function updateHud(now: number): void {
    lastHudAt = now;
    hudDirty = false;
    const sc = game.session.score;
    setText(scoreEl, sc.score.toLocaleString("en-US"));
    setText(accEl, `${(sc.accuracy * 100).toFixed(2)}%`);
    hudFeedback(sc.score, sc.accuracy, sc.judged > 0);
    setText(countEls.perfect, String(sc.counts.perfect));
    setText(countEls.great, String(sc.counts.great));
    setText(countEls.good, String(sc.counts.good));
    setText(countEls.miss, String(sc.counts.miss));
    setText(holdsEl, `${sc.holds.completed} / ${sc.holds.completed + sc.holds.dropped + sc.holds.missed}`);
    setText(timeEl, `Chart ${fmtTime(Math.max(0, game.songTime(now)))} / ${fmtTime(game.durationMs)}`);
  }

  /** Clears per-attempt HUD feedback (restart). */
  function resetFeedback(): void {
    lastSongTime = -Infinity;
    shownBest = false;
    bestEl.hidden = true;
    lastScore = 0;
    lastAcc = 1;
    lastTier = "";
    delete accEl.dataset["tier"];
  }

  /** Score ticks, accuracy tiers (with a flash on sharp drops) and the New best cue. */
  function hudFeedback(score: number, acc: number, started: boolean): void {
    const tier = !started ? "" : acc >= 0.98 ? "s" : acc >= 0.95 ? "a" : acc >= 0.9 ? "b" : "c";
    if (tier !== lastTier) {
      accEl.dataset["tier"] = tier;
      const rank = (t: string) => " cbas".indexOf(t || " ");
      if (motion && lastTier && rank(tier) > rank(lastTier)) accEl.animate([{ transform: "scale(1.12)" }, { transform: "none" }], { duration: 260, easing: "ease-out" });
      lastTier = tier;
    }
    if (motion && started && acc < lastAcc - 0.004) accEl.animate([{ color: "#ff5c7a" }, { color: "" }], { duration: 450, easing: "ease-out" });
    lastAcc = acc;
    if (motion && score > lastScore) scoreEl.animate([{ transform: "translateY(-2px) scale(1.04)" }, { transform: "none" }], { duration: 160, easing: "ease-out" });
    lastScore = score;
    if (!shownBest && prevBest > 0 && score > prevBest) {
      shownBest = true;
      bestEl.hidden = false;
      if (motion) bestEl.animate([{ opacity: 0, transform: "translateX(-8px) scale(0.9)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(0.3, 1.4, 0.5, 1)" });
    }
  }

  function result(): RunResult {
    const sc = game.session.score;
    return {
      chart,
      practice,
      rate,
      track: spotify?.track ?? null,
      score: sc.score,
      accuracy: sc.accuracy,
      grade: grade(sc.accuracy),
      maxCombo: sc.maxCombo,
      fullCombo: sc.fullCombo,
      counts: { ...sc.counts },
      holds: { ...sc.holds },
      totalObjects: sc.totalObjects,
      meanOffset: sc.meanOffset,
      early: sc.early,
      late: sc.late,
      endedEarly,
      pb,
    };
  }

  // ---- Overlay states ----
  const button = (text: string, primary: boolean, onClick: () => void) => {
    const b = el("button", { type: "button", className: primary ? "smania-btn is-play" : "smania-btn" }, text);
    b.addEventListener("click", onClick);
    return b;
  };
  function setOverlay(kind: Overlay | null, detail = ""): void {
    overlay = kind;
    overlayEl.hidden = kind === null;
    pauseChip.hidden = kind === null;
    if (kind === null) return;
    const title = spotify?.track.title ?? "";
    const src = spotify?.source.name ?? "Spotify";
    const views: Record<Overlay, [string, string, HTMLButtonElement[], string]> = {
      paused: ["Paused", "", [button("Resume", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], "Esc to resume"],
      "spotify-paused": ["Paused", `Playback was paused in ${src}. Resume here${src === "Spotify" ? " or in Spotify" : ""}.`, [button("Resume", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], "Esc to resume"],
      resuming: ["Resuming…", `Waiting for ${src} to play.`, [button("Quit", false, o.onQuit)], ""],
      jump: ["Playback jumped", `The song position changed in ${src}. Notes you skipped will count as misses if you continue.`, [button("Continue", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], ""],
      changed: ["Track changed", `${src} switched away from “${title}”, so this run was stopped and its score discarded.`, [button("Play again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
      unavailable: [`${src === "Spotify" ? "Spotify" : "Audio"} unavailable`, detail || `${src} stopped reporting playback.`, [button("Try again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
      preparing: ["Getting ready", `Starting “${title}”${src === "Spotify" ? " in Spotify" : ""}…`, [button("Quit", false, o.onQuit)], ""],
      failed: ["Couldn't start", detail || `${src} didn't start “${title}”.`, [button("Try again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
    };
    const [t, msg, actions, hint] = views[kind];
    ovTitle.textContent = t;
    ovMsg.textContent = msg;
    ovMsg.hidden = !msg;
    ovActions.replaceChildren(...actions);
    ovHint.textContent = hint;
    ovOptions.hidden = !(kind === "paused" || kind === "spotify-paused");
    overlayEl.classList.toggle("has-options", !ovOptions.hidden);
    if (!ovOptions.hidden) syncOptions();
    actions[0]?.focus({ preventScroll: true });
  }

  function onPhase(phase: GamePhase): void {
    if (phase === "paused" && overlay === null) setOverlay("paused");
    if (phase !== "paused" && (overlay === "paused" || overlay === "spotify-paused" || overlay === "jump" || overlay === "resuming")) setOverlay(null);
    if (phase === "countdown" || phase === "playing") {
      loop.start();
      return;
    }
    loop.stop(); // nothing moves in other phases: draw once
    const now = performance.now();
    renderer.draw(game, now);
    updateHud(now);
    if (phase === "finished") {
      const sc = game.session.score;
      if (pbEligible && !interrupted) pb = recordRun(chart, { score: sc.score, accuracy: sc.accuracy, maxCombo: sc.maxCombo, grade: grade(sc.accuracy), fullCombo: sc.fullCombo });
      finishTimer = setTimeout(() => o.onFinish(result()), RESULTS_DELAY_MS);
    }
  }

  function pause(): void {
    if (game.phase !== "countdown" && game.phase !== "playing") return;
    game.pause(performance.now());
    if (spotify && startedPlayback) void spotify.source.pause();
  }

  function resume(): void {
    if (game.phase !== "paused" || interrupted) return;
    if (!spotify || !startedPlayback) {
      game.resume(performance.now());
      return;
    }
    // Spotify drives time: ask it to play; the game resumes when it reports playing.
    setOverlay("resuming");
    void spotify.source.play();
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (overlay === "resuming") setOverlay("spotify-paused");
    }, 4000);
  }

  function restart(): void {
    clearTimeout(finishTimer);
    if (!spotify) {
      renderer.reset();
      resetFeedback();
      game.restart(performance.now());
      hudDirty = true;
      return;
    }
    void begin();
  }

  /** Spotify mode: load the track paused at 0, then start the lead-in. */
  async function begin(): Promise<void> {
    if (!spotify) return;
    interrupted = false;
    startRequested = false;
    startedPlayback = false;
    endedEarly = false;
    game.pause(performance.now());
    setOverlay("preparing");
    const ok = await spotify.source.prepare(spotify.track.uri, undefined, spotify.track.contextUri);
    if (disposed) return;
    if (!ok) {
      interrupted = true;
      setOverlay("failed", spotify.source.snapshot().available ? "" : (spotify.source.snapshot().reason ?? ""));
      return;
    }
    setOverlay(null);
    renderer.reset();
    resetFeedback();
    game.restart(performance.now());
    hudDirty = true;
  }

  // ---- Pause menu options: apply to this run immediately and save for the next ----
  const live = { scrollSpeed: settings.scrollSpeed, visualOffsetMs: settings.visualOffsetMs, effects: settings.effects, showLyricsInGame: settings.showLyricsInGame, nowPlayingScale: settings.nowPlayingScale };
  const save = (patch: Partial<Settings>) => o.onSettingsChange?.(patch);
  const optRow = (label: string, control: HTMLElement, out?: HTMLElement) => el("label", { className: "smania-po-row" }, el("span", null, label), control, out ?? "");
  const volSource = spotify?.source.setVolume ? spotify.source : null;
  const vol = el("input", { type: "range", min: 0, max: 1, step: 0.02, "aria-label": "Volume" });
  const volOut = el("output");
  vol.addEventListener("input", () => {
    volSource?.setVolume?.(Number(vol.value));
    volOut.textContent = `${Math.round(Number(vol.value) * 100)}%`;
  });
  const speed = el("input", { type: "range", min: 0.6, max: 3, step: 0.1, "aria-label": "Note speed" });
  const speedOut = el("output");
  speed.addEventListener("input", () => {
    live.scrollSpeed = Number(speed.value);
    renderer.setConfig({ scrollSpeed: live.scrollSpeed });
    speedOut.textContent = live.scrollSpeed.toFixed(1);
    renderer.draw(game, performance.now());
    save({ scrollSpeed: live.scrollSpeed });
  });
  const offset = el("input", { type: "range", min: -200, max: 200, step: 5, "aria-label": "Visual offset" });
  const offsetOut = el("output");
  offset.addEventListener("input", () => {
    live.visualOffsetMs = Number(offset.value);
    renderer.setConfig({ visualOffsetMs: live.visualOffsetMs });
    offsetOut.textContent = `${live.visualOffsetMs > 0 ? "+" : ""}${live.visualOffsetMs} ms`;
    renderer.draw(game, performance.now());
    save({ visualOffsetMs: live.visualOffsetMs });
  });
  const np = el("input", { type: "range", min: 0.6, max: 1.8, step: 0.05, "aria-label": "Now playing size" });
  const npOut = el("output");
  np.addEventListener("input", () => {
    live.nowPlayingScale = Number(np.value);
    setNowPlayingSize(live.nowPlayingScale);
    npOut.textContent = `${Math.round(live.nowPlayingScale * 100)}%`;
    save({ nowPlayingScale: live.nowPlayingScale });
  });
  const fx = el("div", { className: "smania-segs", role: "group", "aria-label": "Effects" });
  const fxButtons = (["full", "reduced", "off"] as const).map((v) => {
    const b = el("button", { type: "button", className: "smania-seg" }, v === "full" ? "Full" : v === "reduced" ? "Reduced" : "Off");
    b.addEventListener("click", () => {
      live.effects = v;
      renderer.setConfig({ effects: v });
      save({ effects: v });
      syncOptions();
    });
    fx.append(b);
    return { b, v };
  });
  const lyr = el("button", { type: "button", className: "smania-seg" });
  lyr.addEventListener("click", () => {
    live.showLyricsInGame = !live.showLyricsInGame;
    if (live.showLyricsInGame && !unmountLyrics && spotify && o.mountLyrics) unmountLyrics = o.mountLyrics(lyricsHost, spotify.source);
    lyricsHost.hidden = !live.showLyricsInGame;
    save({ showLyricsInGame: live.showLyricsInGame });
    syncOptions();
  });
  ovOptions.append(
    el("div", { className: "smania-po-title" }, "Options"),
    volSource ? optRow("Volume", vol, volOut) : "",
    optRow("Note speed", speed, speedOut),
    optRow("Visual offset", offset, offsetOut),
    optRow("Effects", fx),
    spotify && o.mountLyrics ? optRow("Lyrics", lyr) : "",
    spotify ? optRow("Now playing", np, npOut) : "",
    o.onStudio ? studioRow() : "",
  );
  function studioRow(): HTMLElement {
    const b = el("button", { type: "button", className: "smania-btn is-ghost smania-po-studio" }, "Customize in Studio");
    const note = el("span", { className: "smania-po-note" }, "Ends this run");
    let armed = false;
    b.addEventListener("click", () => {
      // A run can't continue behind the Studio, so ask once before leaving it.
      if (!armed && game.session.score.judged > 0) {
        armed = true;
        b.textContent = "Leave run and open Studio";
        return;
      }
      if (spotify && startedPlayback) void spotify.source.pause();
      o.onStudio?.();
    });
    return el("div", { className: "smania-po-row is-wide" }, b, note);
  }

  function syncOptions(): void {
    const v = volSource?.volume?.() ?? 1;
    vol.value = String(v);
    volOut.textContent = `${Math.round(v * 100)}%`;
    np.value = String(live.nowPlayingScale);
    npOut.textContent = `${Math.round(live.nowPlayingScale * 100)}%`;
    speed.value = String(live.scrollSpeed);
    speedOut.textContent = live.scrollSpeed.toFixed(1);
    offset.value = String(live.visualOffsetMs);
    offsetOut.textContent = `${live.visualOffsetMs > 0 ? "+" : ""}${live.visualOffsetMs} ms`;
    for (const { b, v: val } of fxButtons) b.setAttribute("aria-pressed", String(live.effects === val));
    lyr.textContent = live.showLyricsInGame ? "Shown" : "Hidden";
    lyr.setAttribute("aria-pressed", String(live.showLyricsInGame));
  }

  // ---- Spotify events ----
  const onPlayback = (e: PlaybackEvent) => {
    if (!spotify || interrupted || disposed || game.phase === "finished" || overlay === "preparing") return;
    const now = performance.now();
    if (e.type === "availability" && !e.available) {
      interrupted = true;
      game.pause(now);
      setOverlay("unavailable", e.reason ?? "");
      return;
    }
    if (e.type === "track") {
      if (e.track?.uri === spotify.track.uri) return;
      // Ended naturally, or moved on (crossfade, next in playlist) once the chart was essentially done.
      if (startedPlayback && e.previous?.uri === spotify.track.uri && (e.previousEndedNaturally || chartDone())) {
        musicEnded(now);
        return;
      }
      interrupted = true;
      game.pause(now);
      setOverlay("changed");
      return;
    }
    if (e.type === "state") {
      const s = spotify.source.snapshot(now);
      if (!startedPlayback) return; // during prepare/lead-in Spotify is paused on purpose
      if (!e.playing) {
        const dur = s.track?.durationMs ?? 0;
        if ((dur > 0 && positionAt(s, now) >= dur - 2500) || chartDone()) {
          musicEnded(now);
          return;
        }
        if (game.phase === "playing" || game.phase === "countdown") {
          game.pause(now);
          setOverlay("spotify-paused");
        }
      } else if (game.phase === "paused" && (overlay === "spotify-paused" || overlay === "resuming" || overlay === "paused")) {
        clearTimeout(resumeTimer);
        game.resume(now);
        ingest(now);
      }
    }
  };
  const unsubscribe = spotify ? spotify.source.subscribe(onPlayback) : null;

  // ---- Input ----
  const input = new KeyboardInput({
    bindings: settings.bindings,
    onLane: (lane, down, ts) => {
      game.input(lane, down, ts, performance.now());
      if (!loop.running) renderer.draw(game, performance.now()); // key feedback while paused
    },
    commands: {
      Escape: () => {
        if (game.phase === "paused") {
          if (overlay === "paused" || overlay === "spotify-paused" || overlay === "jump") resume();
        } else pause();
      },
    },
    onFocusLost: () => pause(),
    doc: document,
  });
  input.attach();
  renderer.setResizeHandler(() => {
    if (!loop.running) renderer.draw(game, performance.now());
  });

  const unprovide = provideDiagnostics("Game engine", () => {
    const now = performance.now();
    const sc = game.session.score;
    const info = renderer.info();
    const values = [
      { label: "State", value: `${game.phase}${overlay ? ` (${overlay})` : ""}`, status: "ok" as const },
      { label: "Chart", value: `${chart.meta.title} · ${chart.meta.difficulty} · ${chart.notes.length} notes (${chart.meta.source})` },
      { label: "Song time", value: `${(game.songTime(now) / 1000).toFixed(2)} s / ${(game.durationMs / 1000).toFixed(1)} s` },
      { label: "Clock", value: sync ? `Synced to Spotify · ${clock.running ? "advancing" : "stopped"}` : `Simulated · rate ${clock.rate}× · ${clock.running ? "running" : "stopped"}` },
      { label: "Frame loop", value: loop.running ? "running" : "stopped (idle phases draw once)" },
      { label: "Input", value: `${input.isAttached ? "attached" : "detached"} · keys ${input.getBindings().map(keyLabel).join(" ")}`, status: input.isAttached ? ("ok" as const) : ("warn" as const) },
      { label: "Renderer", value: `Canvas 2D · ${Math.round(info.cssW)}×${Math.round(info.cssH)} css px @ ${info.dpr.toFixed(2)}x · effects ${info.effects}` },
      { label: "Judged", value: `${sc.judged} / ${sc.totalObjects} · score ${sc.score} · combo ${sc.combo}` },
    ];
    if (spotify) {
      const s = spotify.source.snapshot(now);
      values.push(
        { label: "Spotify track", value: s.track ? `${s.track.title} · ${s.track.uri === spotify.track.uri ? "matches run" : "DIFFERENT from run"}` : "none", status: s.track?.uri === spotify.track.uri ? ("ok" as const) : ("warn" as const) },
        { label: "Spotify state", value: `${s.available ? "available" : "unavailable"} · ${s.playing ? "playing" : "paused"}${s.buffering ? " · buffering" : ""} · ${(positionAt(s, now) / 1000).toFixed(2)} s` },
        { label: "Sync", value: `last ${lastIngest?.kind ?? "none"}${lastIngest && "errorMs" in lastIngest ? ` (${lastIngest.errorMs.toFixed(1)} ms)` : ""} · locks ${syncStats.synced} · snaps ${syncStats.snaps} · jumps ${syncStats.jumps} · max slew error ${syncStats.maxSlewErr.toFixed(1)} ms` },
      );
    }
    return values;
  });

  if (spotify) void begin();
  else game.start(performance.now());

  return () => {
    disposed = true;
    unprovide();
    unsubscribe?.();
    unmountSong?.();
    unmountLyrics?.();
    clearTimeout(finishTimer);
    clearTimeout(resumeTimer);
    loop.stop();
    input.detach();
    renderer.dispose();
    unmountBg();
    root.replaceChildren();
  };
}
