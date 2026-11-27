// Chart management: list, filter, generate, import, export, delete, inspect.

import { KIND_LABELS, groupBySong, type ChartKind, type ChartRecord } from "../../charts/chart-library.ts";
import { analyzePcm } from "../../analysis/rhythm.ts";
import { generateChartSet } from "../../analysis/chart-generator.ts";
import { decodeAudioFile } from "../../platform/html-audio-playback.ts";
import { hashString } from "../../core/chart/chart.ts";
import { mountInspector } from "../chart-inspector.ts";
import { el } from "../dom.ts";
import { fmtTime } from "../game-screen.ts";

import type { AppContext } from "./context.ts";

export function mountCharts(ctx: AppContext, c: HTMLElement): () => void {
  let disposed = false;
  let kindFilter: "all" | ChartKind = "all";
  let query = "";
  const status = el("div", { className: "smania-charts-status", role: "status", "aria-live": "polite" });
  const list = el("div", { className: "smania-charts-list" });
  const chips = el("div", { className: "smania-chips", role: "group", "aria-label": "Filter charts" });
  const search = el("input", { className: "smania-lib-search", type: "search", placeholder: "Search charts", "aria-label": "Search charts" });
  const storeNote = el("p", { className: "smania-note is-plain" });

  const report = (title: string, lines: string[] = [], error = false) => {
    status.replaceChildren(
      el("p", { className: `smania-note${error ? " is-error" : ""}` }, title),
      ...(lines.length ? [el("ul", { className: "smania-todo" }, ...lines.slice(0, 8).map((l) => el("li", null, l)), lines.length > 8 ? el("li", null, `…and ${lines.length - 8} more`) : "")] : []),
    );
  };

  const importBtn = el("button", { type: "button", className: "smania-btn" }, "Import chart");
  importBtn.addEventListener("click", async () => {
    const file = await ctx.pickFile(".json,application/json");
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      return report(`Couldn't read “${file.name}”.`, [], true);
    }
    const res = await ctx.chartLib.import(text);
    if (!res.ok) return report(`“${file.name}” was not imported:`, res.errors, true);
    report(`Imported “${res.chart.meta.title}” (${res.chart.meta.difficulty}).`, res.warnings);
    await render();
  });

  const genBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Generate from audio file");
  genBtn.addEventListener("click", async () => {
    const file = await ctx.pickFile("audio/*");
    if (!file) return;
    genBtn.disabled = true;
    try {
      report(`Decoding “${file.name}”…`);
      const pcm = await decodeAudioFile(file);
      if (disposed) return;
      const a = await analyzePcm(pcm.samples, pcm.sampleRate, { onProgress: (p) => !disposed && report(`Analysing “${file.name}”… ${Math.round(p * 100)}%`) });
      if (disposed) return;
      const base = file.name.replace(/\.[^.]+$/, "");
      const dash = base.indexOf(" - ");
      const artist = dash > 0 ? base.slice(0, dash).trim() : "Unknown artist";
      const title = dash > 0 ? base.slice(dash + 3).trim() : base.trim() || "Untitled";
      const trackId = `file:${hashString(`${file.name}|${file.size}`)}`;
      const set = generateChartSet(a, { trackId, title, artist, source: "audio-file", audio: { name: file.name, size: file.size, durationMs: Math.round(pcm.durationMs) } });
      await ctx.chartLib.save(set);
      ctx.sessionAudio.set(trackId, file);
      report(`Generated ${set.length} charts for “${title}”.`, [
        a.bpm ? `Estimated tempo ${a.bpm} BPM (confidence ${Math.round(a.bpmConfidence * 100)}%)${a.bpmConfidence < 0.2 ? ": low, the beat grid may be wrong (half/double tempo or drift)." : "."}` : "No steady tempo found: notes follow detected onsets without a beat grid.",
        `${a.onsets.length} onsets detected over ${fmtTime(a.durationMs)}.`,
        `Levels: ${set.map((ch) => `${ch.meta.difficulty} ${ch.meta.level}`).join(" · ")}.`,
        "These are automatic estimates. Play them and expect some misplaced or missing notes.",
      ]);
      await render();
    } catch (e) {
      report(`Couldn't generate charts from “${file.name}”: ${e instanceof Error ? e.message : String(e)}`, ["Use a common audio format (MP3, AAC/M4A, WAV, OGG) that the browser can decode."], true);
    } finally {
      genBtn.disabled = false;
    }
  });

  const done = el("button", { type: "button", className: "smania-btn is-ghost" }, "Done");
  done.addEventListener("click", () => ctx.go.select());

  function download(chart: ChartRecord["chart"]): void {
    const { filename, json } = ctx.chartLib.export(chart);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = el("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    report(`Exported “${filename}”. If no download appeared, use Copy JSON instead.`);
  }

  async function render(): Promise<void> {
    await ctx.refreshCharts();
    if (disposed) return;
    storeNote.textContent =
      ctx.chartLib.store.kind === "indexeddb"
        ? `${ctx.chartRecords.length} charts. Stored in this browser profile (IndexedDB).`
        : `${ctx.chartRecords.length} charts. Storage is in-memory only here: charts will be lost on reload.`;
    const kinds: ("all" | ChartKind)[] = ["all", "built-in", "generated", "authored"];
    chips.replaceChildren(
      ...kinds.map((k) => {
        const n = k === "all" ? ctx.chartRecords.length : ctx.chartRecords.filter((r) => r.kind === k).length;
        const b = el("button", { type: "button", className: "smania-chip-btn", "aria-pressed": String(kindFilter === k) }, `${k === "all" ? "All" : KIND_LABELS[k]} ${n}`);
        b.addEventListener("click", () => {
          kindFilter = k;
          void render();
        });
        return b;
      }),
    );
    const q = query.trim().toLowerCase();
    const recs = ctx.chartRecords.filter(
      (r) => (kindFilter === "all" || r.kind === kindFilter) && (!q || `${r.chart.meta.title} ${r.chart.meta.artist} ${r.chart.meta.difficulty}`.toLowerCase().includes(q)),
    );
    const groups = groupBySong(recs);
    if (!groups.length) {
      list.replaceChildren(el("p", { className: "smania-lib-status" }, ctx.chartRecords.length ? "No charts match." : "No charts yet."));
      return;
    }
    list.replaceChildren(
      ...groups.map((g) =>
        el(
          "section",
          { className: "smania-chart-group" },
          el(
            "header",
            null,
            el("b", null, g.title),
            el("span", null, ` · ${g.artist}`),
            el(
              "span",
              { className: "smania-chart-src" },
              g.trackId?.startsWith("spotify:") ? "Spotify track" : g.trackId?.startsWith("file:") ? "Local audio file" : g.trackId?.startsWith("synthetic:") ? "No audio" : "Untracked",
            ),
          ),
          ...g.records.map((r) => chartRow(r)),
        ),
      ),
    );
  }

  function chartRow(r: ChartRecord): HTMLElement {
    const ch = r.chart;
    const holds = ch.notes.filter((n) => n.end !== undefined).length;
    const playB = el("button", { type: "button", className: "smania-btn" }, "Play");
    playB.addEventListener("click", () =>
      ctx.playChart(ch, false, (msg) => {
        report(msg);
        void ctx.supplyAudioAndPlay(ch, (m) => report(m));
      }),
    );
    const exp = el("button", { type: "button", className: "smania-btn is-ghost" }, "Export");
    exp.addEventListener("click", () => download(ch));
    const inspectHost = el("div", { className: "smania-insp-host" });
    let closeInspector: (() => void) | null = null;
    const insp = el("button", { type: "button", className: "smania-btn is-ghost", title: "Show the chart against detected beats and onsets" }, "Inspect");
    insp.addEventListener("click", () => {
      if (closeInspector) {
        closeInspector();
        closeInspector = null;
      } else closeInspector = mountInspector(inspectHost, ch);
    });
    const copy = el("button", { type: "button", className: "smania-btn is-ghost" }, "Copy JSON");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(ctx.chartLib.export(ch).json);
        report("Chart JSON copied.");
      } catch {
        const area = el("textarea", { className: "smania-report", readonly: true });
        area.value = ctx.chartLib.export(ch).json;
        status.replaceChildren(el("p", { className: "smania-note" }, "Clipboard blocked. Copy from here:"), area);
        area.select();
      }
    });
    const builtin = r.origin === "builtin";
    const del = el("button", { type: "button", className: "smania-btn is-ghost", disabled: builtin, title: builtin ? "Built-in charts can't be deleted" : "Delete this chart" }, "Delete");
    let armed = false;
    del.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        del.textContent = "Confirm delete";
        del.classList.add("is-danger");
        return;
      }
      await ctx.chartLib.remove(ch.id!);
      report(`Deleted “${ch.meta.title}” (${ch.meta.difficulty}).`);
      await render();
    });
    return el(
      "div",
      { className: "smania-chart-item" },
      el("span", { className: `smania-kind is-${r.kind}` }, KIND_LABELS[r.kind]),
      el("span", { className: "smania-chart-name" }, el("b", null, ch.meta.difficulty), ch.meta.level ? ` · Lv ${ch.meta.level}` : ""),
      el("span", { className: "smania-chart-stats" }, `${ch.notes.length} notes · ${holds} holds · ${fmtTime(ch.meta.durationMs)}${ch.meta.creator ? ` · ${ch.meta.creator}` : ""}`),
      el("span", { className: "smania-chart-actions" }, playB, insp, exp, copy, del),
      inspectHost,
    );
  }

  search.addEventListener("input", () => {
    query = search.value;
    void render();
  });

  c.append(
    el(
      "div",
      { className: "smania-settings smania-charts" },
      el("div", { className: "smania-charts-head" }, el("h1", { className: "smania-detail-title" }, "Charts"), done),
      el("div", { className: "smania-detail-row" }, genBtn, importBtn),
      el(
        "p",
        { className: "smania-note" },
        "Generate from audio file analyses a file you choose, locally on this device. It is never uploaded or stored, and Spotify's protected audio is never used. Detection works best on music with clear drums and a steady tempo.",
      ),
      status,
      el("div", { className: "smania-lib-bar" }, chips, search),
      storeNote,
      list,
    ),
  );
  void render();
  done.focus({ preventScroll: true });
  const offKeys = ctx.keys({ Escape: () => ctx.go.select() });
  return () => {
    disposed = true;
    offKeys();
  };
}

