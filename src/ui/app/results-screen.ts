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
      ),
      el(
        "div",
        { className: "smania-results-body" },
        el("div", { className: "smania-kicker" }, `${r.practice ? `Practice ${r.rate}× · ` : ""}${r.chart.meta.difficulty}${r.chart.meta.generated ? " · Generated chart" : ""}`),
        el("h1", { className: "smania-detail-title" }, r.chart.meta.title),
        el("div", { className: "smania-detail-sub" }, r.track ? `Synced to ${r.track.title} · ${r.track.artists}` : r.chart.meta.artist),
        r.endedEarly ? el("p", { className: "smania-note" }, "The song ended before the chart, so the remaining notes counted as misses.") : "",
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

