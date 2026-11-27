// Diagnostics: environment checks, live timing/input stats, error log, report.

import type { AudioAnalysisProbe, Check, LiveStats } from "../../integration/spicetify/probe.ts";
import { collectDiagnostics, recentErrors } from "../../app/diagnostics.ts";
import { el } from "../dom.ts";

import type { AppContext } from "./context.ts";

export function mountDiagnostics(ctx: AppContext, c: HTMLElement): () => void {
  const body = el("div", { className: "smania-diag-body" });
  const live = el("dl", { className: "smania-diag-list" });
  const analysisOut = el("p", { className: "smania-note" }, ctx.opts.environment ? "Not tested. Makes one request to Spotify for the current track." : "Unavailable outside Spotify.");
  const copyStatus = el("span", { className: "smania-note is-plain", role: "status" });
  let liveStats: LiveStats | null = null;
  let analysis: AudioAnalysisProbe | null = null;

  const row = (label: string, value: string, status?: string) =>
    [el("dt", null, status ? el("span", { className: `smania-dot is-${status}` }) : null, label), el("dd", null, value)];
  const fmtStats = (s: { meanMs: number; p95Ms: number } | null | undefined) => (s ? `mean ${s.meanMs.toFixed(1)} ms · p95 ${s.p95Ms.toFixed(1)} ms` : "waiting…");

  const sections = () => {
    const env: DiagEnv = ctx.opts.environment ? ctx.opts.environment.checks() : null;
    const app = collectDiagnostics();
    if (!app.some((s) => s.section === "Game engine")) {
      app.push({ section: "Game engine", values: [{ label: "State", value: "No game running. Start a chart to see live engine status." }] });
    }
    return { env, app };
  };
  type DiagEnv = Check[] | null;

  const render = () => {
    const { env, app } = sections();
    const errs = recentErrors();
    body.replaceChildren(
      el(
        "section",
        { className: "smania-group" },
        el("h2", { className: "smania-kicker" }, "Environment"),
        env
          ? el("dl", { className: "smania-diag-list" }, ...env.flatMap((ch) => row(ch.label, ch.detail, ch.status)))
          : el("p", { className: "smania-note" }, `Not running in Spotify. ${navigator.userAgent.includes("Spotify") ? "" : "Spicetify and Spotify versions are unavailable here."}`),
      ),
      ...app.map((s) =>
        el("section", { className: "smania-group" }, el("h2", { className: "smania-kicker" }, s.section), el("dl", { className: "smania-diag-list" }, ...s.values.flatMap((v) => row(v.label, v.value, v.status)))),
      ),
      el(
        "section",
        { className: "smania-group" },
        el("h2", { className: "smania-kicker" }, `Recent errors (${errs.length})`),
        errs.length
          ? el("ul", { className: "smania-diag-errors" }, ...errs.slice().reverse().map((e) => el("li", null, el("b", null, e.at), ` ${e.message}`, e.where ? el("span", null, ` · ${e.where}`) : null)))
          : el("p", { className: "smania-note is-plain" }, "None recorded since Spotify Mania loaded."),
      ),
    );
    const l = liveStats;
    live.replaceChildren(
      ...row("Frame interval", l ? fmtStats(l.frames) : ctx.opts.environment ? "waiting…" : "Unavailable outside Spotify"),
      ...row("Spotify progress events", l ? fmtStats(l.onprogress) : "Unavailable"),
      ...row("Position extrapolation error", l?.extrapolationDeltaMs != null ? `${l.extrapolationDeltaMs.toFixed(1)} ms` : "Unavailable"),
      ...row("Last key", l?.lastKey ? `${l.lastKey.type} ${l.lastKey.code} · handler delay ${l.lastKey.latencyMs.toFixed(1)} ms` : "press a key"),
    );
  };

  const testBtn = el("button", { type: "button", className: "smania-btn", disabled: !ctx.opts.environment }, "Test audio analysis");
  testBtn.addEventListener("click", async () => {
    testBtn.disabled = true;
    analysisOut.textContent = "Requesting…";
    analysis = await ctx.opts.environment!.audioAnalysis();
    const s = analysis.summary;
    analysisOut.textContent = s.ok ? `Available (${analysis.elapsedMs.toFixed(0)} ms): ${s.tempo?.toFixed(1) ?? "?"} BPM, ${s.counts.beats} beats, ${s.counts.sections} sections.` : `Unavailable: ${s.reason}`;
    testBtn.disabled = false;
  });
  const copyBtn = el("button", { type: "button", className: "smania-btn" }, "Copy report");
  copyBtn.addEventListener("click", async () => {
    const { env, app } = sections();
    const report = JSON.stringify({ generatedAt: new Date().toISOString(), environment: env, app, live: liveStats, analysis: analysis?.summary ?? null, errors: recentErrors() }, null, 2);
    try {
      await navigator.clipboard.writeText(report);
      copyStatus.textContent = "Copied.";
    } catch {
      const area = el("textarea", { className: "smania-report", readonly: true, "aria-label": "Diagnostics report" });
      area.value = report;
      copyStatus.replaceChildren("Clipboard blocked. Copy from here:", area);
      area.select();
    }
  });
  const back = el("button", { type: "button", className: "smania-btn is-play" }, "Done");
  back.addEventListener("click", () => ctx.go.select());

  c.append(
    el(
      "div",
      { className: "smania-settings smania-diag" },
      el("h1", { className: "smania-detail-title" }, "Diagnostics"),
      el("p", { className: "smania-note is-plain" }, "Live status of Spotify Mania on this device. Values that can't be read show as Unavailable. Refreshes every second."),
      body,
      el("section", { className: "smania-group" }, el("h2", { className: "smania-kicker" }, "Timing & input (live)"), live),
      el("section", { className: "smania-group" }, el("h2", { className: "smania-kicker" }, "Spotify audio analysis"), analysisOut, el("div", null, testBtn)),
      el("div", { className: "smania-detail-row" }, back, copyBtn, copyStatus),
    ),
  );
  render();
  const stopLive = ctx.opts.environment?.live((s) => (liveStats = s));
  const timer = setInterval(render, 1000);
  back.focus({ preventScroll: true });
  const offKeys = ctx.keys({ Escape: () => ctx.go.select() });
  return () => {
    clearInterval(timer);
    stopLive?.();
    offKeys();
  };
}

