// Gameplay screen: playfield canvas + side HUD + pause overlay.
// Composition only: logic lives in Game, drawing in PlayfieldRenderer.
// Two clock modes: simulated (standalone/test charts) or synced to an external
// player through the PlaybackSource interface (Spotify).

import { createHitSounds } from "../audio/hitsounds.ts";
import { getSkinDef, isSkinDefId } from "../skins/store.ts";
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
import { bestFor, bestScore, recordRun, type PbOutcome } from "./best-scores.ts";
import { mountBackground } from "../customize/backgrounds.ts";
import { has, scoringIdentity, selectionLabel, type ModSelection } from "../core/mods/registry.ts";
import { identityChart, transformChart, type Transformed } from "../core/mods/transforms.ts";
import { failsOn, makeRuntime, noFail, windowsFor } from "../core/mods/runtime.ts";
import { NEUTRAL_RUNTIME } from "../render/playfield.ts";
import { buildTimeline, ghostAt, LeadTracker, PARTS, summarize, type GhostEvent, type GhostSummary } from "../core/gameplay/ghost.ts";
import { pickGhost, saveGhost } from "./ghosts.ts";
import { hitDeltas, sectionAnalysis, timingStats, type SectionResult } from "../progress/analytics.ts";
import { DEFAULT_RULES } from "../core/scoring/scoring.ts";
import { mountEnvironment, resolveSignal } from "./environment-setup.ts";
import { recordRunProgress } from "./progress.ts";
import type { Achievement } from "../progress/achievements.ts";
import { SIGNAL_LABELS } from "../render/environment.ts";
import type { RhythmAnalysis } from "../analysis/rhythm.ts";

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
  /** Mods the run was played with (ids), their label ("MR HY"), and the separate-records label (null = normal records). */
  mods: string[];
  modLabel: string;
  modIdentity: string | null;
  /** No Fail: song time where a fail mod would have ended the run (null = never). */
  wouldFailAt: number | null;
  /** A fail mod (Sudden Death, Perfect) ended the run. */
  failed: boolean;
  /** Marathon chain (combo carried across songs) at the end of this song, and its best so far. */
  chain: { end: number; best: number } | null;
  /** Achievements this run unlocked (shown on results, never during play). */
  unlocked: Achievement[];
  /** Comparison with the ghost raced (null when none). */
  ghost: GhostSummary | null;
  /** Hit timings of this run (taps and hold starts, ms; + = late) for the timing graph. */
  hitTiming: number[];
  /** Accuracy per section of this run (null when too few judgements). */
  sections: SectionResult[] | null;
}

/** Marathon progress shown in the HUD (combo carries over between songs). */
export interface MarathonHud {
  index: number;
  count: number;
  totalScore: number;
  chain: number;
  bestChain: number;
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
  /** Mods for this run (default: the saved ones). */
  mods?: ModSelection;
  /** Part of a playlist marathon. */
  marathon?: MarathonHud;
  /** Marathon: leave the whole marathon (pause menu). */
  onEndMarathon?: () => void;
  /** Music signals for the reactive environment: the local audio file being played, or Spotify's analysis. */
  audioFile?: File | null;
  spotifyAnalysis?: (uri: string) => Promise<RhythmAnalysis | null>;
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
  // ---- Mods: the transformed chart is what is played; records and ghosts belong to its identity chart ----
  const sel: ModSelection = o.mods ?? (practice ? settings.practiceMods : settings.mods);
  const mods = sel.mods.map((m) => m.id);
  let transformed: Transformed;
  try {
    transformed = transformChart(chart, sel);
  } catch (e) {
    // No silent fallback to the unmodded chart: say what failed.
    const back = el("button", { type: "button", className: "smania-btn is-play" }, "Back to song select");
    back.addEventListener("click", () => o.onQuit());
    root.replaceChildren(el("div", { className: "smania-results" }, el("div", { className: "smania-results-body" }, el("div", { className: "smania-kicker" }, "Mods"), el("h1", { className: "smania-detail-title" }, "This chart can't be played with these mods"), el("p", { className: "smania-note is-error" }, e instanceof Error ? e.message : String(e)), el("p", { className: "smania-set-desc" }, "Change or turn off the mod named above (song select → Mods) and try again."), back)));
    return () => {};
  }
  const played = transformed.chart;
  const { chart: idChart, label: idLabel } = identityChart(chart, transformed, sel);
  /** Played note → note of the identity (base) chart, so recordings line up with it. */
  const origIndex = transformed.index;
  /** Lane each base note is played in now (lane mods), for drawing the ghost. */
  const baseLane = new Uint8Array(transformed.base.notes.length);
  played.notes.forEach((n, i) => (baseLane[origIndex[i]!] = n.lane));
  let wouldFailAt: number | null = null;
  // ---- Ghost rival: a recorded run on this exact chart version (none recorded = no ghost) ----
  const ghostOpt = pickGhost(idChart, settings.ghostSource);
  const ghostTl = ghostOpt ? buildTimeline(idChart, ghostOpt.run, DEFAULT_RULES) : null;
  let lead = new LeadTracker(DEFAULT_RULES.maxScore);
  const recording: GhostEvent[] = [];
  let ghostSummary: GhostSummary | null = null;
  const ghostEl = el("div", { className: "smania-hud-ghost", hidden: !ghostTl || !settings.ghostCompare });
  let ghostFlashUntil = 0;
  const marathon = o.marathon ?? null;
  let chain = marathon?.chain ?? 0;
  let bestChain = marathon?.bestChain ?? 0;
  let failed = false;
  let failPending = false;
  const marathonEl = el("div", { className: "smania-hud-marathon", hidden: !marathon });
  // ---- Scoreboard (osu!mania / Quaver style): you against your personal best, re-ranked live ----
  const pbRecord = bestFor(idChart);
  type BoardRow = { key: string; name: string; li: HTMLElement; score: HTMLElement; sub: HTMLElement; rank: HTMLElement; value: number };
  const boardRows: BoardRow[] = [];
  const board = el("ol", { className: "smania-board", "aria-label": "Scoreboard", hidden: !settings.showScoreboard });
  const addRow = (key: string, name: string, sub: string, value: number) => {
    const rank = el("span", { className: "smania-board-rank" });
    const score = el("b", null, value.toLocaleString("en-US"));
    const subEl = el("span", { className: "smania-board-sub" }, sub);
    const li = el("li", { className: `smania-board-row is-${key}` }, rank, el("span", { className: "smania-board-name" }, name), score, subEl);
    board.append(li);
    boardRows.push({ key, name, li, score, sub: subEl, rank, value });
  };
  if (pbRecord) addRow("pb", "Personal best", `${pbRecord.best.grade} · ${(pbRecord.best.accuracy * 100).toFixed(2)}%${pbRecord.best.fullCombo ? " · FC" : ""}`, pbRecord.best.score);
  addRow("you", "You", "", 0);
  let youRank = -1;
  /** Live values in; rows re-ranked (ties keep the recorded score above). */
  const updateBoard = (you: number, youSub: string, ghost: { score: number; sub: string } | null) => {
    for (const r of boardRows) {
      if (r.key === "you") r.value = you;
      if (r.key === "ghost" && ghost) r.value = ghost.score;
    }
    const you$ = boardRows.find((r) => r.key === "you")!;
    you$.score.textContent = you.toLocaleString("en-US");
    you$.sub.textContent = youSub;
    const g$ = boardRows.find((r) => r.key === "ghost");
    if (g$ && ghost) (g$.score.textContent = Math.round(ghost.score).toLocaleString("en-US")), (g$.sub.textContent = ghost.sub);
    const order = [...boardRows].sort((a, b) => b.value - a.value || (a.key === "you" ? 1 : b.key === "you" ? -1 : 0));
    order.forEach((r, i) => {
      r.li.style.setProperty("--rank", String(i));
      r.rank.textContent = `#${i + 1}`;
    });
    const nowRank = order.indexOf(you$);
    if (youRank >= 0 && nowRank < youRank && motion) you$.li.animate([{ filter: "brightness(1.8)" }, { filter: "none" }], { duration: 500, easing: "ease-out" });
    youRank = nowRank;
  };
  if (ghostTl && ghostOpt) addRow("ghost", "Ghost", "", 0);
  board.style.setProperty("--rows", String(boardRows.length));
  updateBoard(0, "", ghostTl ? { score: 0, sub: "" } : null);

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
        el("div", { className: "smania-hud-label" }, label, mods.length ? el("span", { className: "smania-hud-mods", title: idLabel ? `Mods · separate records (${idLabel})` : "Mods · normal records" }, selectionLabel(sel)) : ""),
        marathonEl,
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
        board,
        scoreEl,
        bestEl,
        ghostEl,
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
  // Skin hit sounds (Studio → Skin → Sounds): our own Web Audio, separate from Spotify's player.
  const hitSounds = createHitSounds();
  hitSounds.set(isSkinDefId(settings.noteSkin) ? (getSkinDef(settings.noteSkin)?.sound ?? null) : null);
  const runtimeMods = sel.mods.some((m) => ["hyper", "fade", "stealth", "sudden", "flash", "chaos", "switcheroo"].includes(m.id));
  const runtime = runtimeMods ? makeRuntime(played, sel, transformed.markers, { reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches }) : null;
  // Flash needs a beat grid even when the judgement-line pulse is off.
  if (has(sel, "flash")) renderer.setBeats(played.timing.bpm ?? [], played.timing.offsetMs);
  if (ghostTl && settings.ghostMarks !== "none") {
    const off = chart.timing.offsetMs;
    const n = ghostTl.times.length;
    const targets = new Float64Array(n);
    const lanes = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const note = idChart.notes[ghostTl.notes[k]!]!;
      targets[k] = (PARTS[ghostTl.parts[k]!] === "tail" ? note.end! : note.t) + off;
      lanes[k] = baseLane[ghostTl.notes[k]!]!;
    }
    renderer.setGhost({ times: ghostTl.times, targets, lanes, judgements: ghostTl.judgements, style: settings.ghostMarks, opacity: settings.ghostOpacity });
  }
  const gameRoot = root.firstElementChild as HTMLElement;
  const env = mountEnvironment(gameRoot, stage, settings);
  const stopSignal = resolveSignal({ chart, spotifyUri: spotify && !o.audioFile ? spotify.track.uri : null, spotifyAnalysis: o.spotifyAnalysis, audioFile: o.audioFile ?? null }, (sig) => env.renderer.setSignal(sig));
  // Beat pulse only when the tempo is trustworthy (authored, or confidently detected).
  const an = chart.meta.generator?.analysis;
  if (!an || an.bpmConfidence >= 0.6) renderer.setBeats(chart.timing.bpm ?? [], chart.timing.offsetMs);
  const motion = settings.effects === "full" && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const pbEligible = !practice && rate === 1;
  const prevBest = pbEligible ? bestScore(idChart) : 0;
  let pb: PbOutcome | null = null;
  let unlocked: Achievement[] = [];
  let hitTiming: number[] = [];
  let sections: SectionResult[] | null = null;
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
  /** Spotify-synced runs: countdown length to show once the rewound music is playing (0 = none). */
  let pendingCountdown = 0;
  let endedEarly = false;
  // Spotify-mode state.
  let overlay: Overlay | null = null;
  let interrupted = false; // track change / unavailable: this run is over
  let startRequested = false; // we asked Spotify to play at song time 0
  let startedPlayback = false; // Spotify has actually started this run
  let lastIngest: IngestResult | null = null;
  const syncStats = { synced: 0, snaps: 0, jumps: 0, maxSlewErr: 0 };

  const game = new Game(played, {
    clock,
    windows: windowsFor(settings.windows, sel),
    countdownMs: settings.countdownMs,
    audioOffsetMs: settings.audioOffsetMs,
    resumeCountdown: !spotify,
    resumeCountdownMs: settings.resumeCountdownMs,
    onJudgement: (lane, j, part, delta, noteIndex) => {
      const orig = origIndex[noteIndex] ?? -1;
      if (orig >= 0) recording.push({ note: orig, part, j, delta });
      renderer.onJudgement(lane, j, part, delta, performance.now());
      hudDirty = true;
      if (j === "miss") hitSounds.miss();
      else if (part === "tail") hitSounds.holdEnd(lane);
      else hitSounds.hit(lane);
      if (DEFAULT_RULES.breaksCombo[j]) chain = 0;
      else if (++chain > bestChain) bestChain = chain;
      hitSounds.combo(game.session.score.combo);
      if (!failed && failsOn(sel, j)) {
        // No Fail: note where the run would have ended, and keep going.
        if (noFail(sel)) wouldFailAt ??= Math.max(0, game.songTime(performance.now()));
        else failPending = true; // handled after the judgement, outside the session update
      }
    },
    onPhaseChange: (phase) => onPhase(phase),
  });

  function ingest(perf: number): void {
    if (!sync || !spotify || interrupted || coasting) return;
    const s = spotify.source.snapshot(perf);
    if (!s.available || s.track?.uri !== spotify.track.uri) return;
    if (s.track?.durationMs) trackDurMs = s.track.durationMs;
    // Stopped and back at (or near) the start after reaching the end of the song: the song is over.
    if (startedPlayback && !s.playing && s.positionMs < 1500 && furthestPosition() > 5000 && (chartDone() || nearTrackEnd(13000))) {
      musicEnded(perf);
      return;
    }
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
      if (chartDone() || nearTrackEnd(13000)) {
        musicEnded(perf);
        return;
      }
      if (game.phase === "playing") {
        game.pause(perf);
        setOverlay("jump");
      }
    }
  }

  /**
   * Furthest song time reached while playing. Never moves backwards: at the end of a track Spotify
   * may report "paused at 0:00", which must not look like the run is back at the start.
   */
  let lastSongTime = -Infinity;
  /** Spotify's length of the track (ms), seen while playing. */
  let trackDurMs = 0;
  /** The music ended near the end of the song: the game finishes the remaining notes on its own clock. */
  let coasting = false;
  /** Position Spotify would report for our furthest song time. */
  const furthestPosition = () => lastSongTime + settings.audioOffsetMs;
  /** Within the last `ms` of the track (by the furthest point reached). */
  const nearTrackEnd = (ms: number) => trackDurMs > 0 && furthestPosition() >= trackDurMs - ms;
  /** True once every note has passed (allowing 1.5 s), so the music moving on ends the run normally. */
  const chartDone = () => lastSongTime >= game.session.lastNoteEnd - 1500;
  /**
   * The music finished (or moved on) and ended the run. It only ended *early* if
   * notes were still unplayed; those count as misses, so the score stays honest
   * and the run still counts toward personal bests.
   */
  const musicEnded = (perf: number) => {
    // Notes left in the last stretch (crossfade, or audio offset delaying the final notes): play them out
    // on the game's own clock instead of cutting them off. At most ~13 s (Spotify's longest crossfade).
    if (sync && !coasting && !game.session.complete && (game.phase === "playing" || game.phase === "paused") && game.session.lastNoteEnd - lastSongTime <= 13000) {
      coasting = true;
      sync.coast(perf);
      if (game.phase === "paused") {
        setOverlay(null);
        game.resume(perf);
      }
      return;
    }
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
    if (failPending) fail(now);
    if (game.phase === "playing") lastSongTime = Math.max(lastSongTime, game.songTime(now));
    renderer.runtime = runtime ? runtime.frame(game.songTime(now), game.progress(now)) : NEUTRAL_RUNTIME;
    renderer.draw(game, now);
    env.draw(game.songTime(now), now, game.phase === "playing");
    if ((hudDirty || now - lastHudAt >= 500) && now - lastHudAt >= HUD_INTERVAL_MS) updateHud(now);
  });

  const setText = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  /** A fail mod was triggered: the run ends now (remaining notes count as misses). */
  function fail(perf: number): void {
    failPending = false;
    if (failed || game.phase === "finished" || game.phase === "idle") return;
    failed = true;
    root.querySelector(".smania-game")?.classList.add("is-failed");
    if (spotify && startedPlayback && !coasting) void spotify.source.pause();
    game.end(perf);
  }

  function updateHud(now: number): void {
    lastHudAt = now;
    hudDirty = false;
    const sc = game.session.score;
    if (settings.showScoreboard) {
      const g = ghostTl ? ghostAt(ghostTl, game.songTime(now)) : null;
      updateBoard(sc.score, `${(sc.accuracy * 100).toFixed(2)}% · ${sc.combo}x`, g ? { score: g.score, sub: `${(g.accuracy * 100).toFixed(2)}% · ${g.combo}x` } : null);
    }
    if (ghostTl && settings.ghostCompare && game.phase !== "idle") {
      const t = game.songTime(now);
      const g = ghostAt(ghostTl, t);
      const diff = sc.score - g.score;
      const changed = sc.judged > 0 ? lead.update(t, diff) : null;
      if (changed) ghostFlashUntil = now + 1800;
      const who = ghostOpt!.label === "Personal best" ? "your PB" : ghostOpt!.label === "Previous attempt" ? "your last run" : "the ghost";
      const text = now < ghostFlashUntil ? (lead.lead === "ahead" ? `Overtook ${who}` : `Fell behind ${who}`) : `${diff >= 0 ? "+" : "−"}${Math.abs(Math.round(diff)).toLocaleString("en-US")} vs ${ghostOpt!.label.toLowerCase()} · combo ${sc.combo} / ${g.combo}`;
      setText(ghostEl, text);
      ghostEl.dataset["side"] = Math.abs(diff) < DEFAULT_RULES.maxScore * 0.004 ? "even" : diff > 0 ? "ahead" : "behind";
      ghostEl.classList.toggle("is-flash", now < ghostFlashUntil);
    }
    if (marathon) setText(marathonEl, `Marathon ${marathon.index + 1} / ${marathon.count} · ${(marathon.totalScore + sc.score).toLocaleString("en-US")} total · chain ${chain}`);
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
    coasting = false;
    env.restart();
    recording.length = 0;
    lead = new LeadTracker(DEFAULT_RULES.maxScore);
    ghostSummary = null;
    ghostFlashUntil = 0;
    failed = false;
    failPending = false;
    chain = marathon?.chain ?? 0;
    root.querySelector(".smania-game")?.classList.remove("is-failed");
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
      mods: [...mods],
      modLabel: selectionLabel(sel),
      modIdentity: idLabel,
      wouldFailAt,
      failed,
      chain: marathon ? { end: chain, best: bestChain } : null,
      unlocked,
      ghost: ghostSummary,
      hitTiming,
      sections,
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
      paused: ["Paused", marathon ? `Marathon: song ${marathon.index + 1} of ${marathon.count}.` : "", [button("Resume", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], "Esc to resume"],
      "spotify-paused": ["Paused", `Playback was paused in ${src}. Resume here${src === "Spotify" ? " or in Spotify" : ""}.`, [button("Resume", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], "Esc to resume"],
      resuming: ["Resuming…", `Waiting for ${src} to play.`, [button("Quit", false, o.onQuit)], ""],
      jump: ["Playback jumped", `The song position changed in ${src}. Notes you skipped will count as misses if you continue.`, [button("Continue", true, resume), button("Restart", false, restart), button("Quit", false, o.onQuit)], ""],
      changed: ["Track changed", `${src} switched away from “${title}”, so this run was stopped and its score discarded.`, [button("Play again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
      unavailable: [`${src === "Spotify" ? "Spotify" : "Audio"} unavailable`, detail || `${src} stopped reporting playback.`, [button("Try again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
      preparing: ["Getting ready", `Starting “${title}”${src === "Spotify" ? " in Spotify" : ""}…`, [button("Quit", false, o.onQuit)], ""],
      failed: ["Couldn't start", detail || `${src} didn't start “${title}”.`, [button("Try again", true, o.onRetry), button("Quit", false, o.onQuit)], ""],
    };
    const [t, msg, actions, hint] = views[kind];
    if (marathon) {
      // In a marathon, quitting skips to the next song; the whole marathon can be ended from any overlay.
      for (const b of actions) if (b.textContent === "Quit") b.textContent = "Skip song";
      if (o.onEndMarathon) actions.push(button("End marathon", false, o.onEndMarathon));
    }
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
    if (phase === "playing" && pendingCountdown) {
      renderer.setResumeCountdown(performance.now() + pendingCountdown);
      pendingCountdown = 0;
    }
    if (phase === "paused") renderer.setResumeCountdown(null);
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
      env.finish();
      const sc = game.session.score;
      const timing = timingStats(hitDeltas(recording), { min: 1 });
      const playedMs = Math.round(Math.max(0, Math.min(game.durationMs, lastSongTime > 0 ? lastSongTime : game.songTime(performance.now()))));
      hitTiming = hitDeltas(recording);
      sections = sectionAnalysis(idChart, recording);
      if (pbEligible && !interrupted && !failed)
        pb = recordRun(idChart, {
          score: sc.score, accuracy: sc.accuracy, maxCombo: sc.maxCombo, grade: grade(sc.accuracy), fullCombo: sc.fullCombo,
          counts: { ...sc.counts }, ...(mods.length ? { mods: selectionLabel(sel) } : {}), ...(timing ? { mean: Math.round(timing.mean * 10) / 10, sd: Math.round(timing.sd * 10) / 10 } : {}), off: settings.audioOffsetMs, ms: playedMs,
        });
      // Achievements count every real run (failed ones too, as plays); practice and slowed-down runs don't.
      if (ghostTl && ghostOpt) ghostSummary = summarize(ghostOpt.label, ghostOpt.run, ghostTl, { score: sc.score, accuracy: sc.accuracy, maxCombo: sc.maxCombo, counts: sc.counts }, lead);
      // Record this run as a ghost (only real, complete-enough runs: not practice, slowed down, interrupted or failed).
      if (pbEligible && !interrupted && !failed) saveGhost(idChart, { score: sc.score, accuracy: sc.accuracy, maxCombo: sc.maxCombo, fullCombo: sc.fullCombo, mods, selection: sel, events: recording });
      if (pbEligible && !interrupted) unlocked = recordRunProgress(settings, { chart: idChart, score: sc.score, accuracy: sc.accuracy, maxCombo: sc.maxCombo, fullCombo: sc.fullCombo, counts: sc.counts, failed, mods, pb, playedMs });
      finishTimer = setTimeout(() => o.onFinish(result()), RESULTS_DELAY_MS);
    }
  }

  function pause(): void {
    if (game.phase !== "countdown" && game.phase !== "playing") return;
    game.pause(performance.now());
    if (spotify && startedPlayback && !coasting) void spotify.source.pause();
  }

  function resume(): void {
    if (game.phase !== "paused" || interrupted) return;
    if (!spotify || !startedPlayback || coasting) {
      game.resume(performance.now());
      return;
    }
    // Spotify drives time. Rewind the music by the countdown and play: the notes scroll back in with it and you
    // reach the point where you paused as the countdown ends (notes before it were already played).
    const back = settings.resumeCountdownMs;
    if (back > 0) {
      pendingCountdown = back;
      const target = game.songTime(performance.now());
      void spotify.source.seek(Math.max(0, target + settings.audioOffsetMs - back)).then(() => playSpotify());
      return;
    }
    playSpotify();
  }

  /** Spotify-synced: the resume countdown ran out (or there is none). */
  function playSpotify(): void {
    if (!spotify) return;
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
  const vol = el("input", { type: "range", min: 0, max: 1, step: 0.01, "aria-label": "Volume" });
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
  const np = el("input", { type: "range", min: 0.6, max: 1.8, step: 0.01, "aria-label": "Now playing size" });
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
      if (spotify && startedPlayback && !coasting) void spotify.source.pause();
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
    if (!spotify || interrupted || disposed || coasting || game.phase === "finished" || overlay === "preparing") return;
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
      // (nearTrackEnd covers crossfade, which moves on up to 12 s before the end.)
      if (startedPlayback && e.previous?.uri === spotify.track.uri && (e.previousEndedNaturally || chartDone() || nearTrackEnd(13000))) {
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
        if ((dur > 0 && positionAt(s, now) >= dur - 2500) || chartDone() || nearTrackEnd(2500)) {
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
      { label: "Environment", value: settings.effects === "off" || settings.envStyle === "off" ? "off" : `${settings.envStyle} · signal: ${env.renderer.signalKind ? SIGNAL_LABELS[env.renderer.signalKind] : "none yet"} · ${env.renderer.stats.draws} draws · resolution ${Math.round(env.renderer.stats.scale * 100)} %${env.renderer.stats.slowFrames ? ` (lowered ${env.renderer.stats.slowFrames}× for speed)` : ""}` },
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
    hitSounds.dispose();
    stopSignal();
    env.dispose();
    unmountBg();
    root.replaceChildren();
  };
}
