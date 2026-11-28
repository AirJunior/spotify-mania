// Playlist marathon: a list played as one run. Each song uses its chart at the
// chosen difficulty (generated from Spotify's analysis when it has none), the
// score adds up, and the combo carries over from song to song as a "chain"
// (a miss, a skipped song or a fail breaks it). The next song's chart is
// prepared while the current one plays.

import type { ChartRecord } from "../../charts/chart-library.ts";
import { chartStars, fmtStars } from "../../charts/rating.ts";
import type { Chart, DifficultyName } from "../../core/chart/chart.ts";
import { modsLabel } from "../../core/gameplay/mods.ts";
import { el } from "../dom.ts";
import type { RunResult } from "../game-screen.ts";
import type { AppContext } from "./context.ts";
import { generateForTrack } from "./spotify-charts.ts";
import { unlockNotice } from "./achievements-screen.ts";
import { recordMarathonProgress } from "../progress.ts";

export interface MarathonSong {
  title: string;
  artists: string;
  album: string;
  trackUri: string | null;
  charts: ChartRecord[];
}

type Played = { song: MarathonSong; result: RunResult | null; skipped: string | null };

export const DIFFICULTY_ORDER: DifficultyName[] = ["Beginner", "Easy", "Normal", "Hard", "Expert"];

/** The song's chart closest to the wanted difficulty (null when it has none that can be played here). */
export function pickChart(records: readonly ChartRecord[], want: DifficultyName, playable: (c: Chart) => boolean = () => true): Chart | null {
  const target = DIFFICULTY_ORDER.indexOf(want);
  const idx = (c: Chart) => {
    const i = DIFFICULTY_ORDER.indexOf(c.meta.difficulty as DifficultyName);
    return i < 0 ? 2 : i;
  };
  const ok = records.map((r) => r.chart).filter(playable);
  ok.sort((a, b) => Math.abs(idx(a) - target) - Math.abs(idx(b) - target) || Number(b.meta.difficulty === want) - Number(a.meta.difficulty === want) || idx(a) - idx(b));
  return ok[0] ?? null;
}

/** Combined totals of a marathon (pure, for the summary and tests). */
export function marathonTotals(played: readonly Played[]): { score: number; cleared: number; skipped: number; accuracy: number | null; fullCombos: number; bestChain: number } {
  const runs = played.map((p) => p.result).filter((r): r is RunResult => !!r);
  return {
    score: runs.reduce((a, r) => a + r.score, 0),
    cleared: runs.filter((r) => !r.failed).length,
    skipped: played.length - runs.length,
    accuracy: runs.length ? runs.reduce((a, r) => a + r.accuracy, 0) / runs.length : null,
    fullCombos: runs.filter((r) => r.fullCombo).length,
    bestChain: runs.reduce((a, r) => Math.max(a, r.chain?.best ?? r.maxCombo), 0),
  };
}

const fmt = (n: number) => n.toLocaleString("en-US");

/**
 * Starts a marathon over these songs (in list order or shuffled, cut to the
 * chosen length, from the settings). Returns a message when nothing can be played.
 */
export function startMarathon(ctx: AppContext, all: readonly MarathonSong[], o: { name: string; contextUri?: string | undefined }): string | null {
  const s = ctx.settings;
  const want = s.marathonDifficulty;
  const spotifyOk = !!ctx.opts.playback;
  // Audio-file charts need their file; built-in and Spotify charts play directly.
  const playableChart = (c: Chart) => (c.meta.source === "audio-file" ? false : c.meta.trackId?.startsWith("spotify:track:") ? spotifyOk : true);
  const canPlay = (x: MarathonSong) => x.charts.some((r) => playableChart(r.chart)) || (!!x.trackUri?.startsWith("spotify:track:") && spotifyOk && !!ctx.opts.spotifyAnalysis);
  let songs = all.filter(canPlay);
  if (s.marathonShuffle) {
    songs = [...songs];
    for (let i = songs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [songs[i], songs[j]] = [songs[j]!, songs[i]!];
    }
  }
  if (s.marathonLength > 0) songs = songs.slice(0, s.marathonLength);
  if (!songs.length) return "No song in this list can be played in a marathon (Spotify songs need Spotify; audio-file charts need their file).";

  const played: Played[] = [];
  let chain = 0;
  let bestChain = 0;
  let total = 0;
  let over = false;
  const charts = new Map<number, Promise<Chart | string>>();
  const startedAt = Date.now();

  function chartFor(i: number): Promise<Chart | string> {
    const hit = charts.get(i);
    if (hit) return hit;
    const song = songs[i]!;
    const p = (async (): Promise<Chart | string> => {
      const have = pickChart(song.charts, want, playableChart);
      if (have) return have;
      if (!song.trackUri) return "No playable chart.";
      try {
        const set = await generateForTrack(ctx, { uri: song.trackUri, title: song.title, artists: song.artists, album: song.album }, { style: ctx.settings.chartStyle, variation: 0 });
        song.charts = ctx.chartRecords.filter((r) => r.chart.meta.trackId === song.trackUri);
        return pickChart(song.charts, want, playableChart) ?? set[0]!;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    })();
    charts.set(i, p);
    return p;
  }

  async function playAt(i: number): Promise<void> {
    if (over) return;
    if (i >= songs.length) return summary();
    const song = songs[i]!;
    ctx.showScreen("marathon", (c) => {
      c.append(screen("Marathon", `Song ${i + 1} of ${songs.length}`, el("p", { className: "smania-marathon-next" }, "Getting the chart for ", el("b", null, song.title), ` · ${song.artists}…`), endButton()));
      return () => {};
    });
    const chart = await chartFor(i);
    if (over) return;
    if (i + 1 < songs.length) void chartFor(i + 1); // ready by the time this song ends
    if (typeof chart === "string") {
      played.push({ song, result: null, skipped: chart });
      chain = 0;
      return playAt(i + 1);
    }
    const track = chart.meta.trackId?.startsWith("spotify:track:") ? { uri: chart.meta.trackId, title: song.title, artists: song.artists, contextUri: o.contextUri } : null;
    ctx.play(chart, false, track, null, {
      marathon: { index: i, count: songs.length, totalScore: total, chain, bestChain },
      onFinish: (r) => {
        played.push({ song, result: r, skipped: null });
        total += r.score;
        chain = r.chain?.end ?? 0;
        bestChain = Math.max(bestChain, r.chain?.best ?? 0);
        if (r.failed) return summary(`Failed on “${song.title}” (${modsLabel(r.mods)}).`);
        interlude(i, r);
      },
      onQuit: () => {
        played.push({ song, result: null, skipped: "Skipped." });
        chain = 0;
        interlude(i, null);
      },
      onEndMarathon: () => summary(),
    });
  }

  function endButton(): HTMLElement {
    const b = el("button", { type: "button", className: "smania-btn" }, "End marathon");
    b.addEventListener("click", () => summary());
    return b;
  }

  function screen(kicker: string, title: string, ...body: (HTMLElement | string)[]): HTMLElement {
    return el("div", { className: "smania-marathon" }, el("div", { className: "smania-marathon-card" }, el("div", { className: "smania-kicker" }, `${kicker} · ${o.name}`), el("h1", { className: "smania-detail-title" }, title), ...body));
  }

  /** Between songs: the last result, the running totals and the next song, continuing on its own. */
  function interlude(i: number, r: RunResult | null): void {
    if (i + 1 >= songs.length) return summary();
    const next = songs[i + 1]!;
    const WAIT = 6000;
    ctx.showScreen("marathon", (c) => {
      const go = el("button", { type: "button", className: "smania-btn is-play" }, "Next song");
      const bar = el("i");
      go.addEventListener("click", () => void playAt(i + 1));
      c.append(
        screen(
          "Marathon",
          r ? `${r.grade} · ${fmt(r.score)}` : "Song skipped",
          r ? el("p", { className: "smania-detail-sub" }, `${songs[i]!.title} · ${(r.accuracy * 100).toFixed(2)}% · ${r.maxCombo} combo${r.fullCombo ? " · FC" : ""}`) : "",
          el("dl", { className: "smania-marathon-stats" }, el("dt", null, "Total"), el("dd", null, fmt(total)), el("dt", null, "Chain"), el("dd", null, String(chain)), el("dt", null, "Best chain"), el("dd", null, String(bestChain)), el("dt", null, "Songs"), el("dd", null, `${i + 1} / ${songs.length}`)),
          unlockNotice(r?.unlocked ?? []) ?? "",
          el("p", { className: "smania-marathon-next" }, "Next: ", el("b", null, next.title), ` · ${next.artists}`),
          el("div", { className: "smania-marathon-wait", "aria-hidden": "true" }, bar),
          el("div", { className: "smania-detail-row" }, go, endButton()),
          el("div", { className: "smania-keys is-inline" }, "Enter  next song  ·  Esc  end marathon"),
        ),
      );
      go.focus({ preventScroll: true });
      bar.animate([{ width: "0%" }, { width: "100%" }], { duration: WAIT, easing: "linear", fill: "forwards" });
      const timer = setTimeout(() => void playAt(i + 1), WAIT);
      const off = ctx.keys({ Enter: () => void playAt(i + 1), NumpadEnter: () => void playAt(i + 1), Escape: () => summary() });
      return () => {
        clearTimeout(timer);
        off();
      };
    });
  }

  function summary(reason = ""): void {
    if (over) return;
    over = true;
    const t = marathonTotals(played);
    // Only a marathon played to its last song counts toward achievements.
    const finished = !reason && played.length === songs.length;
    const unlocked = finished ? recordMarathonProgress(ctx.settings, { id: `marathon|${startedAt}`, songs: songs.length, cleared: t.cleared, bestChain: Math.max(bestChain, t.bestChain) }) : [];
    ctx.showScreen("marathon", (c) => {
      const again = el("button", { type: "button", className: "smania-btn is-play" }, "Play again");
      again.addEventListener("click", () => void startMarathon(ctx, all, o));
      const back = el("button", { type: "button", className: "smania-btn" }, "Song select");
      back.addEventListener("click", () => ctx.go.select());
      const rows = played.map((p) =>
        el(
          "li",
          { className: `smania-marathon-row${p.result?.failed ? " is-failed" : p.result ? "" : " is-skipped"}` },
          el("span", { className: "smania-marathon-grade" }, p.result ? (p.result.failed ? "F" : p.result.grade) : "–"),
          el("span", { className: "smania-marathon-song" }, el("b", null, p.song.title), el("span", null, p.song.artists)),
          el("span", { className: "smania-marathon-score" }, p.result ? `${fmt(p.result.score)} · ${(p.result.accuracy * 100).toFixed(1)}%${p.result ? ` · ★${fmtStars(chartStars(p.result.chart))}` : ""}` : (p.skipped ?? "")),
        ),
      );
      c.append(
        screen(
          "Marathon complete",
          fmt(t.score),
          reason ? el("p", { className: "smania-note is-error" }, reason) : "",
          el(
            "dl",
            { className: "smania-marathon-stats" },
            el("dt", null, "Songs cleared"),
            el("dd", null, `${t.cleared} / ${songs.length}`),
            el("dt", null, "Average accuracy"),
            el("dd", null, t.accuracy === null ? "—" : `${(t.accuracy * 100).toFixed(2)}%`),
            el("dt", null, "Best chain"),
            el("dd", null, String(Math.max(bestChain, t.bestChain))),
            el("dt", null, "Full combos"),
            el("dd", null, String(t.fullCombos)),
          ),
          unlockNotice(unlocked, () => ctx.go.achievements()) ?? "",
          played.length ? el("ol", { className: "smania-marathon-list" }, ...rows) : el("p", { className: "smania-note" }, "No songs were played."),
          el("div", { className: "smania-detail-row" }, again, back),
        ),
      );
      again.focus({ preventScroll: true });
      const off = ctx.keys({ Escape: () => ctx.go.select() });
      return off;
    });
  }

  void playAt(0);
  return null;
}
