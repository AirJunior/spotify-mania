// Compact analytics visuals (inline SVG, themed by CSS variables): a timing
// histogram, an attempts graph, a section strip and a judgement bar. Each one
// only draws data it is given; captions say what the data is and how much.

import { chartProgress, sectionAnalysis, hitDeltas, timingStats, weakestSection, type Attempt, type SectionResult, type TimingStats } from "../progress/analytics.ts";
import type { Chart } from "../core/chart/chart.ts";
import { el } from "./dom.ts";
import { bestFor } from "./best-scores.ts";
import { ghostsFor } from "./ghosts.ts";

const NS = "http://www.w3.org/2000/svg";
function svg(w: number, h: number, label: string): SVGSVGElement {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", `0 0 ${w} ${h}`);
  s.setAttribute("preserveAspectRatio", "none");
  s.setAttribute("role", "img");
  s.setAttribute("aria-label", label);
  return s;
}
function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
const ms = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(Math.round(x))} ms`;
const clock = (t: number) => `${Math.floor(Math.max(0, t) / 60000)}:${String(Math.floor((Math.max(0, t) % 60000) / 1000)).padStart(2, "0")}`;

/**
 * Early / late only when the lean is clear: bigger than 3 ms and than twice the standard error of the
 * mean (spread ÷ √hits). Otherwise a small mean is just noise, and saying "early" would mislead.
 */
export function timingLean(t: { mean: number; sd: number; n: number }): string {
  const se = t.sd / Math.sqrt(Math.max(1, t.n));
  if (Math.abs(t.mean) < Math.max(3, 2 * se)) return "No clear lean";
  return t.mean < 0 ? "Early" : "Late";
}

/** Early/late histogram with the Perfect window shaded and the mean marked. */
export function timingGraph(t: TimingStats, perfectMs: number, caption: string): HTMLElement {
  const W = 240;
  const H = 64;
  const s = svg(W, H, `Timing: mean ${ms(t.mean)}, spread ${Math.round(t.sd)} ms over ${t.n} hits`);
  const range = (t.bins.length * t.binMs) / 2;
  const x = (v: number) => ((v + range) / (2 * range)) * W;
  s.append(node("rect", { x: x(-perfectMs), y: 0, width: x(perfectMs) - x(-perfectMs), height: H - 12, class: "an-window" }));
  const max = Math.max(1, ...t.bins.map((b) => b.count));
  const bw = W / t.bins.length;
  t.bins.forEach((b, i) => {
    const h = ((H - 14) * b.count) / max;
    if (h > 0) s.append(node("rect", { x: i * bw + 0.5, y: H - 12 - h, width: Math.max(1, bw - 1), height: h, class: b.from + t.binMs <= 0 ? "an-early" : b.from >= 0 ? "an-late" : "an-mid" }));
  });
  s.append(node("line", { x1: x(0), x2: x(0), y1: 0, y2: H - 12, class: "an-zero" }));
  s.append(node("line", { x1: x(t.mean), x2: x(t.mean), y1: 0, y2: H - 12, class: "an-mean" }));
  for (const [v, label, anchor] of [[-range, `early ${range} ms`, "start"], [0, "0", "middle"], [range, `late ${range} ms`, "end"]] as const) {
    const tx = node("text", { x: Math.min(W - 1, Math.max(1, x(v))), y: H - 2, "text-anchor": anchor, class: "an-axis" });
    tx.textContent = label;
    s.append(tx);
  }
  return el(
    "figure",
    { className: "an-fig" },
    s,
    el("figcaption", null, el("b", null, `${timingLean(t)} · mean ${ms(t.mean)} · spread ±${Math.round(t.sd)} ms`), el("span", null, caption)),
  );
}

/** Accuracy over attempts (oldest → newest), best marked; full combos as filled dots. */
export function attemptsGraph(series: readonly Attempt[], caption: string): HTMLElement | null {
  if (series.length < 2) return null;
  const W = 240;
  const H = 56;
  const accs = series.map((a) => a.accuracy);
  const lo = Math.max(0, Math.min(...accs) - 0.02);
  const hi = Math.min(1, Math.max(...accs) + 0.01);
  const y = (a: number) => 4 + (H - 8) * (1 - (a - lo) / Math.max(0.01, hi - lo));
  const x = (i: number) => 6 + ((W - 12) * i) / (series.length - 1);
  const s = svg(W, H, `Accuracy over ${series.length} attempts, from ${pct(accs[0]!)} to ${pct(accs[accs.length - 1]!)}`);
  s.append(node("polyline", { points: series.map((a, i) => `${x(i)},${y(a.accuracy)}`).join(" "), class: "an-line" }));
  const best = series.reduce((a, b) => (b.score > a.score ? b : a));
  series.forEach((a, i) => {
    const c = node("circle", { cx: x(i), cy: y(a.accuracy), r: a === best ? 4 : 2.6, class: `an-dot${a.fullCombo ? " is-fc" : ""}${a === best ? " is-best" : ""}` });
    const tip = node("title", {});
    tip.textContent = `${new Date(a.at).toLocaleDateString()} · ${a.score.toLocaleString("en-US")} · ${pct(a.accuracy)} · ${a.maxCombo} combo${a.fullCombo ? " · FC" : ""}`;
    c.append(tip);
    s.append(c);
  });
  return el("figure", { className: "an-fig" }, s, el("figcaption", null, el("span", null, caption)));
}

/** Sections of one run coloured by accuracy (grey: too few notes to rate). */
export function sectionStrip(sections: readonly SectionResult[], caption: string): HTMLElement {
  const total = sections[sections.length - 1]!.end - sections[0]!.start;
  const weak = weakestSection(sections);
  const strip = el(
    "div",
    { className: "an-sections", role: "img", "aria-label": "Accuracy by section" },
    ...sections.map((sec) => {
      const band = sec.accuracy === null ? "na" : sec.accuracy >= 0.95 ? "hi" : sec.accuracy >= 0.85 ? "mid" : "lo";
      return el("i", { className: `is-${band}${sec === weak ? " is-weak" : ""}`, style: `flex-grow:${((sec.end - sec.start) / total).toFixed(4)}`, title: `${clock(sec.start)}–${clock(sec.end)} · ${sec.accuracy === null ? "too few notes to rate" : pct(sec.accuracy)} · ${sec.misses} miss${sec.misses === 1 ? "" : "es"}` });
    }),
  );
  return el(
    "figure",
    { className: "an-fig" },
    strip,
    el("figcaption", null, weak ? el("b", null, `Weakest part: ${clock(weak.start)}–${clock(weak.end)} (${pct(weak.accuracy!)}, ${weak.misses} miss${weak.misses === 1 ? "" : "es"})`) : el("b", null, "No section stands out"), el("span", null, caption)),
  );
}

/** Judgement counts as one stacked bar. */
export function judgementBar(c: { perfect: number; great: number; good: number; miss: number }): HTMLElement {
  const total = Math.max(1, c.perfect + c.great + c.good + c.miss);
  return el(
    "div",
    { className: "an-judges", role: "img", "aria-label": `Perfect ${c.perfect}, Great ${c.great}, Good ${c.good}, Miss ${c.miss}` },
    ...(["perfect", "great", "good", "miss"] as const).map((j) => el("i", { style: `flex-grow:${c[j] / total};background:var(--sm-j-${j})`, title: `${j} ${c[j]}` })),
  );
}

/** The analysis block for one chart (song select): attempts, changes, timing and sections from recorded runs. */
export function chartAnalytics(chart: Chart, perfectMs: number): HTMLElement {
  const rec = bestFor(chart);
  if (!rec) return el("p", { className: "smania-note" }, "No runs on this chart version yet.");
  const p = chartProgress(rec.history, rec.plays);
  const kept = ghostsFor(chart);
  const latest = rec.history[0];
  const deltas = kept.flatMap((g) => hitDeltas(g.run.events));
  const timing = timingStats(deltas, { min: 20 });
  const lastGhost = kept.find((g) => g.isLast);
  const sections = lastGhost ? sectionAnalysis(chart, lastGhost.run.events) : null;
  const sign = (x: number, f: (v: number) => string) => `${x > 0 ? "+" : x < 0 ? "−" : "±"}${f(Math.abs(x))}`;
  const changes = [
    p.lastChange ? `Last attempt: ${sign(p.lastChange.score, (v) => v.toLocaleString("en-US"))} score, ${sign(p.lastChange.accuracy * 100, (v) => `${v.toFixed(2)}%`)} accuracy, ${sign(p.lastChange.combo, String)} combo.` : "",
    p.overall && p.series.length > 2 ? `Over ${p.series.length} kept runs: ${sign(p.overall.accuracy * 100, (v) => `${v.toFixed(2)}%`)} accuracy, ${sign(p.overall.combo, String)} max combo.` : "",
  ].filter(Boolean);
  const offs = [...new Set(rec.history.filter((h) => h.off !== undefined).map((h) => h.off!))];
  return el(
    "div",
    { className: "an-panel" },
    el(
      "dl",
      { className: "an-kv" },
      el("dt", null, "Attempts"),
      el("dd", null, String(rec.plays)),
      el("dt", null, "Average accuracy"),
      el("dd", null, p.averageAccuracy === null ? "—" : pct(p.averageAccuracy)),
      el("dt", null, "Best combo"),
      el("dd", null, String(rec.bestCombo)),
      el("dt", null, "Played"),
      el("dd", null, rec.history.some((h) => h.ms) ? clock(rec.history.reduce((a, h) => a + (h.ms ?? 0), 0)) : "—"),
    ),
    attemptsGraph(p.series, `Accuracy of your last ${p.series.length} runs (bigger dot: best score; filled: full combo).`) ?? "",
    ...changes.map((c) => el("p", { className: "an-line" }, c)),
    latest?.counts ? el("div", { className: "an-row" }, el("span", { className: "smania-pb-label" }, "Latest run"), judgementBar(latest.counts)) : "",
    timing ? timingGraph(timing, perfectMs, `${timing.n} hits from ${kept.length} recorded run${kept.length === 1 ? "" : "s"}${offs.length === 1 ? ` · audio offset then ${offs[0]! > 0 ? "+" : ""}${offs[0]} ms` : ""}.`) : el("p", { className: "an-line" }, "Timing appears after a run is recorded with per-note data (runs since ghosts and analytics were added)."),
    sections ? sectionStrip(sections, "Your previous attempt, by part of the song.") : "",
  );
}

/** Hit-timing mean of each recent run (dots around 0), oldest → newest: shows drift and whether calibration changes helped. */
export function driftGraph(points: readonly { at: number; mean: number; off: number }[], caption: string): HTMLElement | null {
  if (points.length < 3) return null;
  const W = 240;
  const H = 56;
  const lim = Math.max(15, ...points.map((p) => Math.abs(p.mean)));
  const y = (m: number) => H / 2 - (m / lim) * (H / 2 - 4);
  const x = (i: number) => 6 + ((W - 12) * i) / (points.length - 1);
  const s = svg(W, H, `Mean hit timing of your last ${points.length} runs`);
  s.append(node("line", { x1: 0, x2: W, y1: H / 2, y2: H / 2, class: "an-zero" }));
  points.forEach((p, i) => {
    if (i > 0 && p.off !== points[i - 1]!.off) s.append(node("line", { x1: x(i) - (x(i) - x(i - 1)) / 2, x2: x(i) - (x(i) - x(i - 1)) / 2, y1: 2, y2: H - 2, class: "an-offset-change" }));
    const c = node("circle", { cx: x(i), cy: y(p.mean), r: 2.8, class: p.mean < -3 ? "an-dot is-early" : p.mean > 3 ? "an-dot is-late" : "an-dot" });
    const tip = node("title", {});
    tip.textContent = `${new Date(p.at).toLocaleDateString()} · mean ${ms(p.mean)} · audio offset ${p.off} ms`;
    c.append(tip);
    s.append(c);
  });
  return el("figure", { className: "an-fig" }, s, el("figcaption", null, el("span", null, caption)));
}
