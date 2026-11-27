// Chart inspector: a horizontal timeline of a chart against the analysis
// markers stored in it (downbeats, phrases, onsets). For judging generated
// charts by eye; it does not change anything.

import type { Chart } from "../core/chart/chart.ts";
import { el } from "./dom.ts";

const LANE_COLORS = ["#ffb43d", "#ff4fa3", "#ff4fa3", "#ffb43d"];

export function mountInspector(host: HTMLElement, chart: Chart): () => void {
  let pxPerSec = 160;
  const canvas = el("canvas", { className: "smania-insp-canvas" });
  const scroller = el("div", { className: "smania-insp-scroll" }, canvas);
  const zoomOut = el("button", { type: "button", className: "smania-btn is-ghost" }, "−");
  const zoomIn = el("button", { type: "button", className: "smania-btn is-ghost" }, "+");
  const p = chart.meta.generator?.params as { families?: Record<string, number>; motifReuse?: number; seed?: number; qc?: Record<string, unknown> } | undefined;
  const qc = p?.qc ?? {};
  const facts = [
    chart.meta.generator?.analysis?.bpm ? `~${Math.round(chart.meta.generator.analysis.bpm)} BPM` : "no beat grid",
    `${chart.notes.length} notes`,
    p?.families ? `patterns ${Object.entries(p.families).map(([k, v]) => `${k} ${v}`).join(", ")}` : "",
    p?.motifReuse !== undefined ? `motif repeats ${p.motifReuse}` : "",
    p?.seed !== undefined ? `seed ${p.seed}` : "",
    Object.keys(qc).length ? `QC: ${Object.entries(qc).filter(([k, v]) => k !== "laneShare" && v).map(([k, v]) => `${k} ${v}`).join(", ") || "no fixes needed"}` : "",
  ].filter(Boolean);
  const legend = el(
    "div",
    { className: "smania-insp-legend" },
    el("span", { className: "is-onset" }, "onset strength"),
    el("span", { className: "is-bar" }, "downbeat"),
    el("span", { className: "is-phrase" }, "phrase start"),
    zoomOut,
    zoomIn,
  );
  const root = el("div", { className: "smania-insp" }, el("p", { className: "smania-note is-plain" }, facts.join(" · ")), legend, scroller);
  host.append(root);

  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const dur = chart.meta.durationMs / 1000;
    const w = Math.ceil(dur * pxPerSec) + 40;
    const h = 190;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0b0918";
    ctx.fillRect(0, 0, w, h);
    const x = (ms: number) => 20 + (ms / 1000) * pxPerSec;
    const onsetTop = 8;
    const onsetH = 46;
    const laneTop = 66;
    const laneH = 28;
    // Seconds ruler.
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.font = "10px sans-serif";
    for (let s = 0; s <= dur; s += pxPerSec < 100 ? 10 : 5) ctx.fillText(`${s}s`, x(s * 1000) + 2, h - 4);
    for (const e of chart.events ?? []) {
      if (e.type === "downbeat") {
        ctx.fillStyle = "rgba(255,255,255,0.13)";
        ctx.fillRect(Math.round(x(e.t)), laneTop - 4, 1, laneH * 4 + 8);
      } else if (e.type === "phrase") {
        ctx.fillStyle = "rgba(127,200,255,0.8)";
        ctx.fillRect(Math.round(x(e.t)), 0, 2, h - 14);
      } else if (e.type === "onset") {
        const v = typeof e.value === "number" ? e.value : 0.5;
        ctx.fillStyle = "rgba(255,180,61,0.55)";
        ctx.fillRect(Math.round(x(e.t)), onsetTop + onsetH * (1 - v), 2, onsetH * v);
      }
    }
    for (let l = 0; l < 4; l++) {
      ctx.fillStyle = l % 2 ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.015)";
      ctx.fillRect(0, laneTop + l * laneH, w, laneH);
    }
    for (const n of chart.notes) {
      const y = laneTop + n.lane * laneH + 6;
      ctx.fillStyle = LANE_COLORS[n.lane]!;
      if (n.end !== undefined) {
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x(n.t), y + 5, Math.max(2, x(n.end) - x(n.t)), laneH - 22);
        ctx.globalAlpha = 1;
      }
      ctx.fillRect(x(n.t) - 2, y, 5, laneH - 12);
    }
  };
  zoomIn.addEventListener("click", () => ((pxPerSec = Math.min(800, pxPerSec * 1.5)), draw()));
  zoomOut.addEventListener("click", () => ((pxPerSec = Math.max(20, pxPerSec / 1.5)), draw()));
  draw();
  return () => root.remove();
}
