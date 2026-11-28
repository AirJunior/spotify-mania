// Achievements: every achievement with its real progress, its reward and when
// it was unlocked, plus the "unlock all cosmetics" switch. Also the small
// unlock notice shown after a run (results, marathon), never during play.

import { ACHIEVEMENTS, isDone, rewardsOf, writeProgress, type Achievement, type AchievementGroup } from "../../progress/achievements.ts";
import { el } from "../dom.ts";
import { logo } from "../logo.ts";
import { ensureProgress } from "../progress.ts";
import type { AppContext } from "./context.ts";
import { allRecords } from "../best-scores.ts";
import { chartProgress, recentTrend } from "../../progress/analytics.ts";
import { driftGraph } from "../analytics-views.ts";

const dur = (ms: number) => (ms >= 3600000 ? `${Math.floor(ms / 3600000)} h ${Math.floor((ms % 3600000) / 60000)} min` : `${Math.max(ms > 0 ? 1 : 0, Math.round(ms / 60000))} min`);

/** Overview from personal-best records and progress stats; every number says what it covers. */
function performance(ctx: AppContext): HTMLElement {
  const st = ensureProgress(ctx.settings).stats;
  const recs = allRecords();
  const runs = recs.flatMap((r) => r.history);
  const songs = new Set(recs.map((r) => r.trackId ?? `${r.title}|${r.artist}`)).size;
  const trend = recentTrend(runs, 10);
  const grades = ["SS", "S", "A", "B", "C", "D"].map((g) => [g, recs.filter((r) => r.best.grade === g).length] as const).filter(([, n]) => n > 0);
  const timed = runs.filter((h) => h.mean !== undefined).sort((a, b) => a.at - b.at).slice(-30);
  const improved = recs
    .map((r) => ({ r, p: chartProgress(r.history, r.plays) }))
    .filter((x) => x.p.overall && x.p.series.length >= 3 && x.p.overall.accuracy > 0.005)
    .sort((a, b) => b.p.overall!.accuracy - a.p.overall!.accuracy)
    .slice(0, 3);
  const tile = (label: string, value: string, sub = "") => el("div", { className: "an-tile" }, el("span", { className: "smania-pb-label" }, label), el("b", null, value), sub ? el("span", null, sub) : "");
  const drift = driftGraph(timed.map((h) => ({ at: h.at, mean: h.mean!, off: h.off ?? 0 })), `Mean hit timing of your last ${timed.length} runs (above the line: late; dashed: audio offset changed).`);
  if (!recs.length) return el("section", { className: "smania-ach-group" }, el("h2", { className: "smania-kicker" }, "Performance"), el("p", { className: "smania-note" }, "Finish a chart (not in practice) and your performance shows up here."));
  return el(
    "section",
    { className: "smania-ach-group an-overview" },
    el("h2", { className: "smania-kicker" }, "Performance"),
    el(
      "div",
      { className: "an-tiles" },
      tile("Charts played", String(recs.length), `${songs} song${songs === 1 ? "" : "s"}`),
      tile("Attempts", String(recs.reduce((a, r) => a + r.plays, 0)), `${st.completed} completed in total`),
      tile("Play time", st.playSince ? dur(st.playMs) : "—", st.playSince ? `since ${new Date(st.playSince).toLocaleDateString()}` : "tracked from your next run"),
      trend ? tile("Recent accuracy", `${(trend.recent * 100).toFixed(2)}%`, `${trend.recent >= trend.before ? "up" : "down"} ${Math.abs((trend.recent - trend.before) * 100).toFixed(2)}% on the 10 runs before`) : tile("Recent accuracy", runs.length ? `${((runs.reduce((a, h) => a + h.accuracy, 0) / runs.length) * 100).toFixed(2)}%` : "—", `average of ${runs.length} kept run${runs.length === 1 ? "" : "s"}`),
      grades.length ? tile("Best grades", grades.map(([g, n]) => `${g} ${n}`).join(" · "), "one per chart") : "",
    ),
    drift ?? "",
    improved.length ? el("div", { className: "an-improved" }, el("span", { className: "smania-pb-label" }, "Most improved"), ...improved.map(({ r, p }) => el("p", { className: "an-line" }, el("b", null, `${r.title} · ${r.difficulty}`), ` +${(p.overall!.accuracy * 100).toFixed(2)}% accuracy over ${p.series.length} runs`))) : "",
  );
}

const GROUPS: AchievementGroup[] = ["Milestones", "Skill", "Charts", "Variety"];

const fmtValue = (a: Achievement, v: number) => (a.percent ? `${Math.min(v, a.target).toFixed(1)} %` : String(Math.min(Math.floor(v * 100) / 100, a.target)));

export function mountAchievements(ctx: AppContext, c: HTMLElement): () => void {
  const render = () => {
    const state = ensureProgress(ctx.settings);
    const done = ACHIEVEMENTS.filter((a) => state.unlocked[a.id]).length;
    const all = el("input", { type: "checkbox" });
    all.checked = state.unlockAll;
    all.addEventListener("change", () => {
      state.unlockAll = all.checked;
      writeProgress(state);
      render();
    });
    const card = (a: Achievement) => {
      const v = a.value(state.stats);
      const at = state.unlocked[a.id];
      const got = !!at || isDone(a, state.stats);
      const frac = Math.max(0, Math.min(1, v / a.target));
      const rewards = rewardsOf(a);
      return el(
        "li",
        { className: `smania-ach${got ? " is-done" : ""}` },
        el("span", { className: "smania-ach-icon", "aria-hidden": "true" }, got ? "★" : "☆"),
        el(
          "div",
          { className: "smania-ach-body" },
          el("b", null, a.title),
          el("span", { className: "smania-ach-desc" }, a.desc),
          got
            ? el("span", { className: "smania-ach-when" }, at ? `Unlocked ${new Date(at).toLocaleDateString()}` : "Unlocked")
            : el("div", { className: "smania-ach-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(a.target), "aria-valuenow": String(Math.min(v, a.target)) }, el("i", { style: `width:${(frac * 100).toFixed(1)}%` }), el("span", null, `${fmtValue(a, v)} / ${a.percent ? `${a.target} %` : a.target}`)),
          rewards.length ? el("span", { className: `smania-ach-reward${got || state.unlockAll ? " is-open" : ""}` }, `${got || state.unlockAll ? "Unlocked" : "Unlocks"}: ${rewards.map((r) => r.label).join(" · ")}`) : "",
        ),
      );
    };
    const back = el("button", { type: "button", className: "smania-btn is-ghost" }, "Back");
    back.addEventListener("click", () => ctx.go.select());
    c.replaceChildren(
      el(
        "div",
        { className: "smania-achievements" },
        el("header", { className: "smania-topline" }, logo(), el("div", { className: "smania-topline-actions" }, back)),
        el(
          "div",
          { className: "smania-ach-head" },
          el("div", null, el("div", { className: "smania-kicker" }, "Progress"), el("h1", { className: "smania-detail-title" }, "Progress"), el("p", { className: "smania-detail-sub" }, `${done} of ${ACHIEVEMENTS.length} unlocked · counted from your real runs on this computer (not practice or slowed-down runs). Rewards unlock note skins, environment styles and presets that are already in the app; nothing is random and nothing is for sale.`)),
          el("div", { className: "smania-ach-meter", "aria-hidden": "true" }, el("i", { style: `width:${((done / ACHIEVEMENTS.length) * 100).toFixed(1)}%` })),
          el("label", { className: "smania-ach-all" }, all, el("span", null, "Unlock all cosmetics (skip progression; achievements still track)")),
        ),
        performance(ctx),
        el("h2", { className: "smania-ach-title" }, "Achievements"),
        ...GROUPS.map((g) => el("section", { className: "smania-ach-group" }, el("h2", { className: "smania-kicker" }, g), el("ul", { className: "smania-ach-list" }, ...ACHIEVEMENTS.filter((a) => a.group === g).map(card)))),
      ),
    );
  };
  render();
  return ctx.keys({ Escape: () => ctx.go.select() });
}

/** Restrained notice listing achievements just unlocked (null when there are none). */
export function unlockNotice(list: readonly Achievement[], onView?: () => void): HTMLElement | null {
  if (!list.length) return null;
  const view = onView ? el("button", { type: "button", className: "smania-btn is-ghost" }, "View achievements") : null;
  view?.addEventListener("click", onView!);
  return el(
    "div",
    { className: "smania-unlocks", role: "status" },
    ...list.map((a) => {
      const rewards = rewardsOf(a);
      return el("div", { className: "smania-unlock" }, el("span", { className: "smania-ach-icon", "aria-hidden": "true" }, "★"), el("div", null, el("b", null, `Achievement: ${a.title}`), el("span", null, rewards.length ? `${a.desc} Unlocked ${rewards.map((r) => r.label).join(" and ")}.` : a.desc)));
    }),
    view ?? "",
  );
}
