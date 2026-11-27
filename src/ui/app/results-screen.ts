// Results after a run: grade, judgement breakdown, timing suggestion.

import { JUDGEMENTS, type Judgement } from "../../core/judgement/judgement.ts";
import { el } from "../dom.ts";
import { type RunResult } from "../game-screen.ts";

import type { AppContext } from "./context.ts";
import { mountBackground } from "../../customize/backgrounds.ts";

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
  if (hits >= 30 && Math.abs(off) >= 4) {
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
  back.addEventListener("click", () => ctx.go.select());

  c.append(
    el(
      "div",
      { className: "smania-results" },
      el(
        "div",
        { className: "smania-results-grade" },
        el("div", { className: `smania-grade is-${r.grade.toLowerCase()}` }, r.grade),
        r.fullCombo ? el("div", { className: "smania-tag is-chart" }, "Full combo") : null,
        r.pb?.isNew ? el("div", { className: "smania-pb-badge" }, r.pb.previous ? "New personal best" : "First clear") : null,
      ),
      el(
        "div",
        { className: "smania-results-body" },
        el("div", { className: "smania-kicker" }, `${r.practice ? `Practice ${r.rate}× · ` : ""}${r.chart.meta.difficulty}${r.chart.meta.generated ? " · Generated chart" : ""}`),
        el("h1", { className: "smania-detail-title" }, r.chart.meta.title),
        el("div", { className: "smania-detail-sub" }, r.track ? `Synced to ${r.track.title} · ${r.track.artists}` : r.chart.meta.artist),
        r.endedEarly ? el("p", { className: "smania-note" }, "The song ended before the chart, so the notes left counted as misses (the run still counts toward your personal best).") : "",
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
        el("p", { className: "smania-results-summary" }, summary.join(" ")),
        timingRow,
        el("div", { className: "smania-detail-row" }, retry, back),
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
const pct = (a: number) => `${(a * 100).toFixed(2)}%`;

/** Personal-best comparison for this run (or why it didn't count). */
function pbView(r: RunResult): HTMLElement {
  const box = (cls: string, ...kids: (HTMLElement | string)[]) => el("div", { className: `smania-pb ${cls}` }, ...kids);
  if (!r.pb) {
    const why = r.practice ? "Practice runs" : r.rate !== 1 ? "Slowed-down runs" : "Interrupted runs";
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
