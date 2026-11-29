// Results after a run: grade, judgement breakdown, timing suggestion.

import { JUDGEMENTS, type Judgement } from "../../core/judgement/judgement.ts";
import { el } from "../dom.ts";
import { type RunResult } from "../game-screen.ts";

import type { AppContext } from "./context.ts";
import { mountBackground } from "../../customize/backgrounds.ts";
import { encodeShareCode } from "../../charts/share-code.ts";
import { copyText } from "./spotify-charts.ts";
import { unlockNotice } from "./achievements-screen.ts";
import { attemptsGraph, sectionStrip, timingGraph, timingLean } from "../analytics-views.ts";
import { timingStats, chartProgress } from "../../progress/analytics.ts";
import { bestFor } from "../best-scores.ts";

const LABELS: Record<Judgement, string> = { perfect: "Perfect", great: "Great", good: "Good", miss: "Miss" };

export function mountResults(ctx: AppContext, c: HTMLElement, r: RunResult): () => void {
  const hits = r.counts.perfect + r.counts.great + r.counts.good;
  const holdTotal = r.holds.completed + r.holds.dropped + r.holds.missed;
  const off = Math.round(r.meanOffset);
  const summary = [
    r.fullCombo ? (r.counts.great + r.counts.good === 0 ? "All perfect." : "Full combo.") : `${r.counts.miss} miss${r.counts.miss === 1 ? "" : "es"}.`,
    holdTotal ? `${r.holds.completed} of ${holdTotal} holds completed.` : "",
    hits === 0 ? "" : Math.abs(off) <= 3 ? "Timing on point." : `Hitting ${off < 0 ? "early" : "late"} by ${Math.abs(off)} ms on average.`,
  ].filter(Boolean);

  // Timing measured during this run (the real audio path, including Spotify's).
  let timingRow: HTMLElement | string = "";
  // Suggest a new offset only when the lean is clear of the noise (same rule as the timing graph).
  const lean = timingStats(r.hitTiming, { min: 30 });
  if (hits >= 30 && Math.abs(off) >= 4 && (!lean || timingLean(lean) !== "No clear lean")) {
    const suggested = Math.max(-300, Math.min(300, ctx.settings.audioOffsetMs + off));
    const useBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, `Use this timing: audio offset ${suggested > 0 ? "+" : ""}${suggested} ms`);
    useBtn.addEventListener("click", () => {
      ctx.setSettings({ ...ctx.settings, audioOffsetMs: suggested });
      useBtn.disabled = true;
      useBtn.textContent = `Audio offset set to ${suggested > 0 ? "+" : ""}${suggested} ms`;
    });
    timingRow = el("div", { className: "smania-detail-row" }, useBtn, el("span", { className: "smania-set-desc" }, `You hit ${Math.abs(off)} ms ${off > 0 ? "late" : "early"} on average over ${hits} hits.`));
  }
  const pbPanel = pbView(r);
  const retry = el("button", { type: "button", className: "smania-btn is-play" }, "Retry");
  const back = el("button", { type: "button", className: "smania-btn" }, "Song select");
  const again = () => (ctx.lastRun && ctx.lastRun.chart === r.chart ? ctx.play(ctx.lastRun.chart, ctx.lastRun.practice, ctx.lastRun.track, ctx.lastRun.external) : ctx.play(r.chart, r.practice, r.track));
  retry.addEventListener("click", again);
  const code = encodeShareCode(r.chart);
  const shareMsg = el("span", { className: "smania-set-desc", role: "status" });
  const share = code ? el("button", { type: "button", className: "smania-btn is-ghost", title: "Anyone with spotify!mania can rebuild this exact chart from the code" }, "Copy share code") : null;
  share?.addEventListener("click", async () => {
    shareMsg.textContent = (await copyText(code!)) ? `Copied ${code}` : code!;
  });
  back.addEventListener("click", () => ctx.go.select());

  c.append(
    el(
      "div",
      { className: "smania-results" },
      el(
        "div",
        { className: "smania-results-grade" },
        r.failed ? el("div", { className: "smania-grade is-failed", title: "Failed" }, "F") : el("div", { className: `smania-grade is-${r.grade.toLowerCase()}` }, r.grade),
        r.failed ? el("div", { className: "smania-tag is-failed" }, "Failed") : null,
        r.fullCombo ? el("div", { className: "smania-tag is-chart" }, "Full combo") : null,
        r.pb?.isNew ? el("div", { className: "smania-pb-badge" }, r.pb.previous ? "New personal best" : "First clear") : null,
      ),
      el(
        "div",
        { className: "smania-results-body" },
        el("div", { className: "smania-kicker" }, `${r.practice ? `Practice ${r.rate}× · ` : ""}${r.chart.meta.difficulty}${r.chart.meta.generated ? " · Generated chart" : ""}${r.modLabel ? ` · ${r.modLabel}` : ""}`),
        el("h1", { className: "smania-detail-title" }, r.chart.meta.title),
        el("div", { className: "smania-detail-sub" }, r.track ? `Synced to ${r.track.title} · ${r.track.artists}` : r.chart.meta.artist),
        r.failed ? el("p", { className: "smania-note is-error" }, `Failed by ${r.mods.includes("perfect") ? "Perfect" : "Sudden Death"}: the run ended at the first ${r.mods.includes("perfect") ? "non-perfect hit" : "miss"}.`) : "",
        r.modIdentity ? el("p", { className: "smania-set-desc" }, `Mod records: ${r.modIdentity}. These mods change the rules or the chart, so this run has its own personal best and ghosts, separate from normal play.`) : "",
        r.wouldFailAt !== null ? el("p", { className: "smania-note" }, `No Fail: you would have failed at ${Math.floor(r.wouldFailAt / 60000)}:${String(Math.floor((r.wouldFailAt % 60000) / 1000)).padStart(2, "0")}.`) : "",
        !r.failed && r.endedEarly ? el("p", { className: "smania-note" }, "The song ended before the chart, so the notes left counted as misses (the run still counts toward your personal best).") : "",
        el("div", { className: "smania-results-score" }, r.score.toLocaleString("en-US")),
        el(
          "div",
          { className: "smania-results-line" },
          el("span", null, el("b", null, `${(r.accuracy * 100).toFixed(2)}%`), " accuracy"),
          el("span", null, el("b", null, String(r.maxCombo)), " max combo"),
        ),
        el(
          "div",
          { className: "smania-judges" },
          ...JUDGEMENTS.map((j) =>
            el(
              "div",
              { className: "smania-judge" },
              el("span", { className: "smania-judge-count", style: `color:var(--sm-j-${j})` }, String(r.counts[j])),
              el("span", { className: "smania-judge-label" }, LABELS[j]),
              el("span", { className: "smania-judge-bar" }, el("i", { style: `width:${((r.counts[j] / Math.max(1, r.totalObjects)) * 100).toFixed(1)}%;background:var(--sm-j-${j})` })),
            ),
          ),
        ),
        pbPanel,
        analysisView(r, ctx.settings.windows.perfect, ctx.settings.audioOffsetMs),
        ghostView(r),
        unlockNotice(r.unlocked, () => ctx.go.achievements()) ?? "",
        el("p", { className: "smania-results-summary" }, summary.join(" ")),
        timingRow,
        el("div", { className: "smania-detail-row" }, retry, back, share ?? "", shareMsg),
        el("div", { className: "smania-keys is-inline" }, "R  retry  ·  Esc  song select"),
      ),
    ),
  );
  retry.focus({ preventScroll: true });
  const unmountBg = mountBackground(c.querySelector(".smania-results") as HTMLElement, "results", true);
  const offKeys = ctx.keys({
    KeyR: again,
    Escape: () => ctx.go.select(),
  });
  return () => {
    offKeys();
    unmountBg();
  };
}


const fmt = (n: number) => n.toLocaleString("en-US");
const signed = (n: number, f: (x: number) => string = (x) => fmt(Math.round(x))) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${f(Math.abs(n))}`;
const clock = (ms: number) => `${Math.floor(Math.max(0, ms) / 60000)}:${String(Math.floor((Math.max(0, ms) % 60000) / 1000)).padStart(2, "0")}`;

/** This run's timing and sections, and the chart's attempts so far (only what was recorded). */
function analysisView(r: RunResult, perfectMs: number, offsetMs: number): HTMLElement | string {
  const t = timingStats(r.hitTiming, { min: 10 });
  const rec = r.pb ? bestFor(r.chart) : null;
  const prog = rec ? chartProgress(rec.history, rec.plays) : null;
  const parts = [
    t ? timingGraph(t, perfectMs, `This run · ${t.n} hits · measured with audio offset ${offsetMs > 0 ? "+" : ""}${offsetMs} ms`) : "",
    r.sections ? sectionStrip(r.sections, "This run, by part of the song.") : "",
    prog ? (attemptsGraph(prog.series, `Accuracy over your last ${prog.series.length} runs of this chart (${prog.attempts} in total).`) ?? "") : "",
  ].filter(Boolean);
  return parts.length ? el("details", { className: "an-results", open: true }, el("summary", null, "Analysis"), el("div", { className: "an-grid" }, ...parts)) : "";
}

/** How this run compared with the ghost it raced. */
function ghostView(r: RunResult): HTMLElement | string {
  const g = r.ghost;
  if (!g) return "";
  const won = g.scoreDiff > 0;
  const stat = (label: string, value: string, up: boolean | null) => el("div", { className: "smania-pb-stat" }, el("span", { className: "smania-pb-label" }, label), el("b", { className: up === null ? "" : up ? "is-up" : "is-down" }, value));
  const judg = (["perfect", "great", "good", "miss"] as const).filter((j) => g.countDiff[j] !== 0).map((j) => `${signed(g.countDiff[j], String)} ${j}`).join(" · ");
  const story = g.leadChanges.slice(0, 4).map((c) => `${c.to === "ahead" ? "took the lead" : "fell behind"} at ${clock(c.t)}`);
  const lines = [
    story.length ? `You ${story.join(", then ")}${g.leadChanges.length > 4 ? ", …" : ""}.` : won ? "Ahead the whole way." : g.scoreDiff < 0 ? "Behind the whole way." : "",
    [g.biggestLead >= 1 ? `Biggest lead ${fmt(Math.round(g.biggestLead))}` : "", g.biggestDeficit <= -1 ? `biggest gap ${fmt(Math.round(-g.biggestDeficit))}` : ""].filter(Boolean).join(" · ").replace(/^b/, "B").replace(/(.)$/, "$1."),
    judg ? `Judgements vs ghost: ${judg}.` : "",
    g.ghostIncomplete ? "The ghost run didn't reach the end of the chart (the song ended or it was cut short), so the comparison after that point is against fewer notes." : "",
  ].filter(Boolean);
  return el(
    "div",
    { className: `smania-ghost-sum${won ? " is-won" : ""}` },
    el("span", { className: "smania-pb-label" }, `Ghost · ${g.label} (${new Date(g.at).toLocaleDateString()})`),
    el("div", { className: "smania-ghost-stats" }, stat("Score", signed(g.scoreDiff), g.scoreDiff === 0 ? null : won), stat("Accuracy", signed(g.accuracyDiff * 100, (x) => `${x.toFixed(2)}%`), g.accuracyDiff === 0 ? null : g.accuracyDiff > 0), stat("Max combo", signed(g.comboDiff, String), g.comboDiff === 0 ? null : g.comboDiff > 0)),
    ...lines.map((l) => el("p", { className: "smania-ghost-line" }, l)),
  );
}
const pct = (a: number) => `${(a * 100).toFixed(2)}%`;

/** Personal-best comparison for this run (or why it didn't count). */
function pbView(r: RunResult): HTMLElement {
  const box = (cls: string, ...kids: (HTMLElement | string)[]) => el("div", { className: `smania-pb ${cls}` }, ...kids);
  if (!r.pb) {
    const why = r.failed ? "Failed runs" : r.practice ? "Practice runs" : r.rate !== 1 ? "Slowed-down runs" : "Interrupted runs";
    return box("is-muted", el("span", { className: "smania-pb-label" }, "Personal best"), el("span", null, `${why} don't count toward personal bests.`));
  }
  const { isNew, previous, record } = r.pb;
  const stat = (label: string, value: string, delta?: string, up?: boolean) =>
    el("div", { className: "smania-pb-stat" }, el("span", { className: "smania-pb-label" }, label), el("b", null, value), delta ? el("span", { className: `smania-pb-delta${up ? " is-up" : up === false ? " is-down" : ""}` }, delta) : "");
  if (isNew && !previous) {
    return box("is-new", stat("Personal best", fmt(record.best.score), "first clear", true), stat("Plays", String(record.plays)));
  }
  const prev = previous!;
  if (isNew) {
    const dAcc = r.accuracy - prev.accuracy;
    return box(
      "is-new",
      stat("Previous best", fmt(prev.score), `+${fmt(r.score - prev.score)}`, true),
      stat("Accuracy then", pct(prev.accuracy), `${dAcc >= 0 ? "+" : "−"}${Math.abs(dAcc * 100).toFixed(2)}%`, dAcc >= 0),
      stat("Plays", String(record.plays)),
    );
  }
  return box(
    "",
    stat("Personal best", fmt(prev.score), `−${fmt(prev.score - r.score)} this run`, false),
    stat("Best accuracy", pct(record.bestAccuracy)),
    stat("Best combo", String(record.bestCombo)),
    stat("Plays", String(record.plays)),
  );
}
