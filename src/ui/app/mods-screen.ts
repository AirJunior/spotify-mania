// The Mods screen: choose mods before a run (or for practice), tune them, see
// how they combine (records, difficulty, conflicts, the transformed chart) and
// keep presets. Changes are saved as you make them.

import type { Chart } from "../../core/chart/chart.ts";
import { DEFAULT_WINDOWS } from "../../core/judgement/judgement.ts";
import { allModPresets, deleteModPreset, duplicateModPreset, exportModPreset, importModPreset, renameModPreset, saveModPreset, type ModPreset } from "../../core/mods/presets.ts";
import { cleanSettings, conflictsFor, has, MOD_BY_ID, MOD_DEFS, sanitizeSelection, scoringIdentity, selectionDifficulty, toggleMod, warnings, type ModCategory, type ModDef, type ModSelection } from "../../core/mods/registry.ts";
import { windowsFor } from "../../core/mods/runtime.ts";
import { transformChart } from "../../core/mods/transforms.ts";
import { copy } from "../context-menu.ts";
import { el, overlayHost } from "../dom.ts";
import type { AppContext } from "./context.ts";

const CATS: { id: ModCategory | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chart", label: "Chart" },
  { id: "runtime", label: "Runtime" },
  { id: "scoring", label: "Scoring" },
  { id: "cosmetic", label: "Cosmetic" },
];
const SCORING_LABEL = { standard: "Normal records", separate: "Own records", cosmetic: "Cosmetic" } as const;
const NS = "http://www.w3.org/2000/svg";

/** First seconds of a chart as a little lane map (SVG). */
function laneMap(chart: Chart, seconds = 10): SVGSVGElement {
  const W = 120;
  const H = 200;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "sm-mods-map");
  const start = chart.notes[0]?.t ?? 0;
  const msToY = (t: number) => H - ((t - start) / (seconds * 1000)) * H;
  for (const n of chart.notes) {
    if (n.t - start > seconds * 1000) break;
    const r = document.createElementNS(NS, "rect");
    const y1 = msToY(n.t);
    const y2 = n.end !== undefined ? Math.max(0, msToY(n.end)) : y1 - 4;
    r.setAttribute("x", String(n.lane * 30 + 3));
    r.setAttribute("width", "24");
    r.setAttribute("y", String(Math.min(y1, y2)));
    r.setAttribute("height", String(Math.max(4, Math.abs(y1 - y2))));
    r.setAttribute("rx", "2");
    r.setAttribute("class", n.end !== undefined ? "is-hold" : `is-l${n.lane}`);
    svg.append(r);
  }
  return svg;
}

export function openModsScreen(ctx: AppContext, o: { chart: Chart | null; target?: "play" | "practice"; onClose?: () => void }): () => void {
  let target: "play" | "practice" = o.target ?? "play";
  let cat: ModCategory | "all" = "all";
  let query = "";
  let focus: string = MOD_DEFS[0]!.id;
  let pending: { id: string; clash: { id: string; reason: string }[] } | null = null;
  const get = (): ModSelection => (target === "play" ? ctx.settings.mods : ctx.settings.practiceMods);
  const put = (sel: ModSelection) => ctx.setSettings({ ...ctx.settings, ...(target === "play" ? { mods: sanitizeSelection(sel) } : { practiceMods: sanitizeSelection(sel) }) });

  const root = el("div", { className: "sm-mods", role: "dialog", "aria-modal": "true", "aria-label": "Mods" });
  const tiles = el("div", { className: "sm-mods-tiles", role: "group", "aria-label": "Mods" });
  const detail = el("aside", { className: "sm-mods-detail" });
  const combo = el("div", { className: "sm-mods-combo" });
  const search = el("input", { type: "search", className: "smania-filter", placeholder: "Search mods", "aria-label": "Search mods", spellcheck: "false" });
  search.addEventListener("input", () => ((query = search.value.trim().toLowerCase()), render()));
  const cats = el("div", { className: "sm-mods-cats", role: "tablist" });
  const targets = el("div", { className: "smania-segs", role: "group", "aria-label": "Mods for" });
  const close = el("button", { type: "button", className: "smania-btn is-play" }, "Done");
  close.addEventListener("click", () => dispose());
  root.append(
    el(
      "div",
      { className: "sm-mods-card" },
      el("header", { className: "sm-mods-head" }, el("h1", { className: "sm-mods-title" }, "Mods"), targets, cats, search, close),
      el("div", { className: "sm-mods-body" }, tiles, detail),
      combo,
    ),
  );

  function render(): void {
    const sel = get();
    targets.replaceChildren(
      ...(["play", "practice"] as const).map((t) => {
        const b = el("button", { type: "button", className: "smania-seg", "aria-pressed": String(target === t), title: t === "practice" ? "Practice keeps its own mods (practice runs never count for records)" : "Mods for normal runs" }, t === "play" ? "For play" : "For practice");
        b.addEventListener("click", () => ((target = t), (pending = null), render()));
        return b;
      }),
    );
    cats.replaceChildren(
      ...CATS.map((c) => {
        const b = el("button", { type: "button", className: "sm-mods-cat", role: "tab", "aria-selected": String(cat === c.id) }, c.label);
        b.addEventListener("click", () => ((cat = c.id), render()));
        return b;
      }),
    );
    const shown = MOD_DEFS.filter((d) => (cat === "all" || d.category === cat) && (!query || `${d.name} ${d.short} ${d.description}`.toLowerCase().includes(query)));
    tiles.replaceChildren(
      ...(shown.length
        ? shown.map((d) => {
            const on = has(sel, d.id);
            const blocked = !on && conflictsFor(sel, d.id).length > 0;
            const b = el(
              "button",
              { type: "button", className: `sm-mod-tile is-${d.category}${on ? " is-on" : ""}${blocked ? " is-blocked" : ""}${focus === d.id ? " is-focus" : ""}`, "aria-pressed": String(on), title: blocked ? `Conflicts with ${conflictsFor(sel, d.id).map((c) => MOD_BY_ID.get(c.id)!.name).join(", ")}` : d.description },
              el("span", { className: "sm-mod-icon", "aria-hidden": "true" }, d.icon),
              el("b", null, d.name),
              el("span", { className: "sm-mod-short" }, d.short),
              el("span", { className: `sm-mod-score is-${d.scoring}` }, SCORING_LABEL[d.scoring]),
            );
            b.addEventListener("click", () => {
              focus = d.id;
              const next = toggleMod(get(), d.id);
              if (next) {
                pending = null;
                put(next);
              } else pending = { id: d.id, clash: conflictsFor(get(), d.id) };
              render();
            });
            b.addEventListener("focus", () => {
              if (focus !== d.id) ((focus = d.id), renderDetail());
            });
            return b;
          })
        : [el("p", { className: "smania-set-desc" }, "No mod matches.")]),
    );
    renderDetail();
    renderCombo();
  }

  function renderDetail(): void {
    const sel = get();
    const d: ModDef = MOD_BY_ID.get(focus)!;
    const cfg = sel.mods.find((m) => m.id === d.id);
    const settings = cfg?.settings ?? cleanSettings(d, null);
    const controls = d.settings.map((s) => {
      if (s.kind === "range") {
        const out = el("output");
        const r = el("input", { type: "range", min: s.min, max: s.max, step: s.step, "aria-label": s.label, disabled: !cfg });
        const show = (v: number) => (out.textContent = s.unit === "%" ? `${Math.round(v * 100)}%` : s.unit === "×" ? `${v.toFixed(2)}×` : String(v));
        r.value = String(settings[s.key]);
        show(Number(r.value));
        r.addEventListener("input", () => {
          show(Number(r.value));
          const cur = get();
          put({ ...cur, mods: cur.mods.map((m) => (m.id === d.id ? { ...m, settings: { ...m.settings, [s.key]: Number(r.value) } } : m)) });
          renderCombo();
          if (d.id === "precision") renderDetail();
        });
        return el("label", { className: "sm-mods-set is-range" }, el("span", null, s.label), out, r);
      }
      const seg = el("div", { className: "smania-segs", role: "group", "aria-label": s.label });
      for (const [v, label] of s.options) {
        const b = el("button", { type: "button", className: "smania-seg", "aria-pressed": String(settings[s.key] === v), disabled: !cfg }, label);
        b.addEventListener("click", () => {
          const cur = get();
          put({ ...cur, mods: cur.mods.map((m) => (m.id === d.id ? { ...m, settings: { ...m.settings, [s.key]: v } } : m)) });
          renderDetail();
          renderCombo();
        });
        seg.append(b);
      }
      return el("div", { className: "sm-mods-set" }, el("span", null, s.label), seg);
    });
    let precision: HTMLElement | string = "";
    if (d.id === "precision") {
      const base = ctx.settings.windows ?? DEFAULT_WINDOWS;
      const w = windowsFor(base, { ...sel, mods: [{ id: "precision", settings }] });
      precision = el("p", { className: "sm-mods-windows" }, `Perfect ±${base.perfect}→±${w.perfect} ms · Great ±${base.great}→±${w.great} · Good ±${base.good}→±${w.good}`);
    }
    const conflict = pending && pending.id === d.id
      ? (() => {
          const rep = el("button", { type: "button", className: "smania-btn is-play" }, `Use ${d.name} instead`);
          rep.addEventListener("click", () => {
            const next = toggleMod(get(), d.id, true);
            if (next) put(next);
            pending = null;
            render();
          });
          const keep = el("button", { type: "button", className: "smania-btn" }, "Keep what I have");
          keep.addEventListener("click", () => ((pending = null), render()));
          return el("div", { className: "sm-mods-conflict", role: "alert" }, ...pending.clash.map((c) => el("p", null, el("b", null, `${d.name} and ${MOD_BY_ID.get(c.id)!.name} can't be combined. `), c.reason)), el("div", { className: "smania-detail-row" }, rep, keep));
        })()
      : "";
    detail.replaceChildren(
      el("div", { className: `sm-mods-hero is-${d.category}` }, el("span", { className: "sm-mod-icon is-big", "aria-hidden": "true" }, d.icon), el("div", null, el("div", { className: "smania-kicker" }, `${d.category} mod · ${SCORING_LABEL[d.scoring]}`), el("h2", null, d.name))),
      el("p", { className: "sm-mods-desc" }, d.description),
      conflict,
      ...controls,
      precision,
      d.conflicts.length ? el("p", { className: "smania-set-desc" }, `Can't be combined with: ${[...new Set(d.conflicts.map((c) => MOD_BY_ID.get(c.id)!.name))].join(", ")}.`) : "",
      d.needs ? el("p", { className: "smania-set-desc" }, d.needs.note) : "",
      !cfg && d.settings.length ? el("p", { className: "smania-set-desc" }, "Turn the mod on to change its settings.") : "",
    );
  }

  function renderCombo(): void {
    const sel = get();
    const id = scoringIdentity(sel);
    const warn = warnings(sel);
    const seed = el("input", { type: "number", min: 1, max: 999999, className: "sm-mods-seed", "aria-label": "Seed" });
    seed.value = String(sel.seed);
    seed.addEventListener("change", () => (put({ ...get(), seed: Number(seed.value) || 1 }), renderCombo()));
    const dice = el("button", { type: "button", className: "smania-btn is-ghost", title: "New random seed" }, "🎲");
    dice.addEventListener("click", () => (put({ ...get(), seed: 1 + Math.floor(Math.random() * 999998) }), renderCombo()));
    const seeded = sel.mods.some((m) => MOD_BY_ID.get(m.id)!.seeded);
    const reset = el("button", { type: "button", className: "smania-btn is-ghost" }, "Reset");
    reset.addEventListener("click", () => (put({ mods: [], seed: get().seed }), (pending = null), render()));
    // Chart preview: what you'd actually play.
    let preview: HTMLElement | string = "";
    if (o.chart) {
      try {
        const t = transformChart(o.chart, sel);
        const holds = (c: Chart) => c.notes.filter((n) => n.end !== undefined).length;
        preview = el(
          "div",
          { className: "sm-mods-preview" },
          el("figure", null, laneMap(o.chart), el("figcaption", null, "Original")),
          el("figure", null, laneMap(t.chart), el("figcaption", null, t.applied.length ? "With mods" : "Unchanged")),
          el("p", { className: "smania-set-desc" }, `${o.chart.meta.difficulty}: ${o.chart.notes.length} notes, ${holds(o.chart)} holds → ${t.chart.notes.length} notes, ${holds(t.chart)} holds${t.markers.length ? `; ${t.markers.length} lane switches` : ""}. The original chart isn't changed.`),
        );
      } catch (e) {
        preview = el("p", { className: "smania-note is-error" }, e instanceof Error ? e.message : String(e));
      }
    }
    // Presets.
    const presets = allModPresets();
    const pick = el("select", { className: "smania-style-select", "aria-label": "Mod presets" }, el("option", { value: "" }, "Presets…"), ...presets.map((p) => el("option", { value: p.name }, `${p.name}${p.builtIn ? "" : " (yours)"}`)));
    const msg = el("span", { className: "smania-set-desc", role: "status" });
    const chosen = (): ModPreset | undefined => presets.find((p) => p.name === pick.value);
    const act = (label: string, fn: () => void | Promise<void>, title = "") => {
      const b = el("button", { type: "button", className: "smania-btn is-ghost", title }, label);
      b.addEventListener("click", async () => {
        try {
          await fn();
        } catch (e) {
          msg.textContent = e instanceof Error ? e.message : String(e);
        }
      });
      return b;
    };
    const nameBox = el("input", { type: "text", className: "smania-filter sm-mods-name", placeholder: "Preset name", "aria-label": "Preset name" });
    pick.addEventListener("change", () => (nameBox.value = chosen() && !chosen()!.builtIn ? chosen()!.name : nameBox.value));
    combo.replaceChildren(
      el(
        "div",
        { className: "sm-mods-active" },
        ...(sel.mods.length
          ? sel.mods.map((m) => {
              const d = MOD_BY_ID.get(m.id)!;
              const b = el("button", { type: "button", className: `sm-mod-badge is-${d.category}`, title: d.description }, el("span", { "aria-hidden": "true" }, d.icon), d.short);
              b.addEventListener("click", () => ((focus = d.id), render()));
              return b;
            })
          : [el("span", { className: "smania-set-desc" }, "No mods: normal play.")]),
        el("span", { className: "sm-mods-mult", title: "Rough difficulty of the combination" }, `Difficulty ×${selectionDifficulty(sel).toFixed(2)}`),
        el("span", { className: `sm-mods-records${id ? " is-separate" : ""}` }, id ? `Own records: ${id.label}` : "Normal records"),
      ),
      ...warn.map((w) => el("p", { className: "smania-note" }, w)),
      el("div", { className: "sm-mods-row" }, el("label", { className: "sm-mods-seedbox", title: seeded ? "Same seed, same result" : "Only Shuffle, Switcheroo and Chaos use the seed" }, el("span", null, "Seed"), seed, dice), reset),
      preview,
      el(
        "div",
        { className: "sm-mods-row sm-mods-presets" },
        pick,
        act("Apply", () => {
          const p = chosen();
          if (!p) throw new Error("Choose a preset first.");
          put(p.selection);
          pending = null;
          render();
        }),
        nameBox,
        act("Save as", () => {
          const p = saveModPreset(nameBox.value, get());
          msg.textContent = `Saved “${p.name}”.`;
          renderCombo();
        }, "Save the current mods (with settings and seed) under this name"),
        act("Rename", () => {
          const p = chosen();
          if (!p || p.builtIn) throw new Error("Choose one of your presets to rename.");
          renameModPreset(p.name, nameBox.value);
          renderCombo();
        }),
        act("Duplicate", () => {
          const p = chosen();
          if (!p) throw new Error("Choose a preset first.");
          msg.textContent = `Saved “${duplicateModPreset(p.name).name}”.`;
          renderCombo();
        }),
        act("Delete", () => {
          const p = chosen();
          if (!p || p.builtIn) throw new Error("Only your own presets can be deleted.");
          deleteModPreset(p.name);
          renderCombo();
        }),
        act("Export", async () => {
          const p = chosen() ?? { name: nameBox.value || "My mods", selection: get() };
          const text = exportModPreset(p);
          msg.textContent = (await copy(text)) ? "Copied the preset to the clipboard." : text;
        }, "Copy the chosen preset (or the current mods) as text"),
        act("Import", () => {
          const p = importModPreset(nameBox.value);
          const saved = saveModPreset(BUILTIN_MOD_PRESETS_NAMES.has(p.name.toLowerCase()) ? `${p.name} (imported)` : p.name, p.selection);
          msg.textContent = `Imported “${saved.name}”.`;
          renderCombo();
        }, "Paste an exported preset into the name box, then Import"),
        msg,
      ),
    );
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      dispose();
    }
    e.stopPropagation(); // keys stay in the Mods screen (song select doesn't move underneath)
  };
  root.addEventListener("keydown", onKey);
  overlayHost().append(root);
  render();
  close.focus();
  let closed = false;
  function dispose(): void {
    if (closed) return;
    closed = true;
    root.remove();
    o.onClose?.();
  }
  return dispose;
}

const BUILTIN_MOD_PRESETS_NAMES = new Set(["classic", "challenge", "speed", "chaos", "precision", "visual"]);
