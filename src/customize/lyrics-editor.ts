// Studio → Lyrics: pick a style, tune every style parameter (editing a
// built-in style starts your own Custom copy), and keep named styles.
// Global lyric settings (layout, size, colours, sources…) stay regular Studio
// settings below this panel. All changes go through the Studio's settings
// edits, so Undo / Redo cover them.

import { STYLES, STYLE_LIMITS, deleteStyle, duplicateStyle, listStyles, renameStyle, saveStyle, styleParams, type LyricStyle } from "../lyrics/styles.ts";
import type { Settings } from "../settings/settings.ts";
import { colorInput } from "../ui/color-picker.ts";
import { askText } from "../ui/dialog.ts";
import { el } from "../ui/dom.ts";

export interface LyricsEditorApi {
  settings(): Settings;
  edit(key: string, patch: Partial<Settings>): void;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const mul = (v: number) => `${v.toFixed(2)}×`;
const em = (v: number) => `${v.toFixed(2)}em`;
const px = (v: number) => `${v.toFixed(1)}px`;

export function mountLyricsEditor(api: LyricsEditorApi): { el: HTMLElement; sync(): void } {
  const root = el("div", { className: "sk lxe" });
  const syncs: (() => void)[] = [];
  const cur = (): LyricStyle => styleParams(api.settings().lyricsStyle, api.settings().lyricsCustom);
  /** Changing a parameter: built-in styles become a Custom copy first. */
  const setParam = <K extends keyof LyricStyle>(k: K, v: LyricStyle[K]) => {
    const next = { ...cur(), [k]: v } as LyricStyle;
    api.edit(`lx.${String(k)}`, { lyricsStyle: "custom", lyricsCustom: next });
  };
  const row = (label: string, control: HTMLElement, out?: HTMLElement, hint?: string) => el("div", { className: "sk-row" }, el("span", { className: "sk-label", title: hint ?? "" }, label), el("div", { className: "sk-ctl" }, control, out ?? ""));
  const range = <K extends keyof typeof STYLE_LIMITS & keyof LyricStyle>(k: K, label: string, step: number, fmt: (v: number) => string, hint?: string) => {
    const [lo, hi] = STYLE_LIMITS[k];
    const input = el("input", { type: "range", min: lo, max: hi, step, "aria-label": label });
    const out = el("output", { className: "sk-out" });
    input.addEventListener("input", () => setParam(k, Number(input.value) as LyricStyle[K]));
    syncs.push(() => {
      const v = cur()[k] as number;
      input.value = String(v);
      out.textContent = fmt(v);
    });
    return row(label, input, out, hint);
  };
  const seg = <K extends keyof LyricStyle>(k: K, label: string, opts: [LyricStyle[K], string][], hint?: string) => {
    const g = el("div", { className: "sk-seg", role: "group", "aria-label": label });
    const bs = opts.map(([v, text]) => {
      const b = el("button", { type: "button" }, text);
      b.addEventListener("click", () => setParam(k, v));
      g.append(b);
      return { b, v };
    });
    syncs.push(() => bs.forEach(({ b, v }) => b.setAttribute("aria-pressed", String(cur()[k] === v))));
    return row(label, g, undefined, hint);
  };
  const colour = (k: keyof LyricStyle["colors"], label: string) => {
    const c = colorInput(label);
    const auto = el("button", { type: "button", className: "sk-mini" }, "Auto");
    c.addEventListener("input", () => setParam("colors", { ...cur().colors, [k]: c.value }));
    auto.addEventListener("click", () => setParam("colors", { ...cur().colors, [k]: null }));
    syncs.push(() => {
      const v = cur().colors[k];
      c.value = v ?? "#ffffff";
      auto.setAttribute("aria-pressed", String(v === null));
    });
    return row(label, el("div", { className: "sk-inline" }, c, auto));
  };

  // ---------- Style cards ----------
  const cards = el("div", { className: "sk-cards lxe-cards" });
  const styleCard = (id: Settings["lyricsStyle"], name: string, hint: string, p: LyricStyle) => {
    const sample = el("div", { className: "lxe-sample", "data-font": p.font, style: `font-weight:${p.weight};text-align:${p.align};${p.upper ? "text-transform:uppercase;" : ""}letter-spacing:${p.tracking}em` }, el("span", { className: "is-sung" }, "City "), el("span", { className: "is-cur" }, "lights "), el("span", null, "hum"));
    sample.dataset["word"] = p.word;
    sample.dataset["decor"] = p.decor;
    const b = el("button", { type: "button", className: "sk-card lxe-card", "data-style": id, title: hint }, sample, el("b", null, name), el("span", null, hint));
    b.addEventListener("click", () => api.edit("lx.style", { lyricsStyle: id }));
    return b;
  };
  for (const s of STYLES) cards.append(styleCard(s.id, s.name, s.hint, s.p));
  cards.append(styleCard("custom", "Custom", "Your own settings below (edit any style to start one).", api.settings().lyricsCustom));
  syncs.push(() => {
    for (const b of cards.querySelectorAll<HTMLElement>(".lxe-card")) {
      const on = b.dataset["style"] === api.settings().lyricsStyle;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  });

  // ---------- My styles ----------
  const mine = el("div", { className: "lxe-mine" });
  const renderMine = () => {
    const list = listStyles();
    const save = el("button", { type: "button", className: "smania-btn" }, "Save current style…");
    save.addEventListener("click", async () => {
      const n = await askText({ title: "Save lyric style", message: "Keeps the current style under a name, to use again later.", value: STYLES.find((x) => x.id === api.settings().lyricsStyle)?.name ?? "My style", ok: "Save" });
      if (!n) return;
      saveStyle(n, cur());
      renderMine();
    });
    const tool = (label: string, title: string, fn: () => void, cls = "") => {
      const b = el("button", { type: "button", className: `sk-mini ${cls}`, title }, label);
      b.addEventListener("click", fn);
      return b;
    };
    mine.replaceChildren(
      el("div", { className: "sk-lib-head" }, el("h3", { className: "sms-group" }, "My styles"), save),
      list.length
        ? el(
            "div",
            { className: "lxe-list" },
            ...list.map((s) => {
              let armed = false;
              const del = tool("Delete", `Delete “${s.name}”`, () => {
                if (!armed) {
                  armed = true;
                  del.textContent = "Sure?";
                  del.classList.add("is-danger");
                  setTimeout(() => ((armed = false), (del.textContent = "Delete"), del.classList.remove("is-danger")), 3500);
                  return;
                }
                deleteStyle(s.id);
                renderMine();
              });
              return el(
                "div",
                { className: "lxe-item" },
                el("b", null, s.name),
                tool("Use", `Use “${s.name}”`, () => api.edit("lx.use", { lyricsStyle: "custom", lyricsCustom: s.p }), "is-on"),
                tool("Duplicate", `Duplicate “${s.name}”`, () => (duplicateStyle(s.id), renderMine())),
                tool("Rename", `Rename “${s.name}”`, async () => {
                  const n = await askText({ title: "Rename style", value: s.name, ok: "Rename" });
                  if (n) (renameStyle(s.id, n), renderMine());
                }),
                del,
              );
            }),
          )
        : el("p", { className: "sms-desc" }, "None yet. Tune a style and save it here."),
    );
  };
  renderMine();

  const resetStyle = el("button", { type: "button", className: "sk-mini", title: "Custom back to the Karaoke style's settings" }, "Reset custom");
  resetStyle.addEventListener("click", () => api.edit("lx.reset", { lyricsCustom: styleParams("karaoke", api.settings().lyricsCustom) }));

  root.append(
    el("h3", { className: "sms-group" }, "Style"),
    cards,
    el("div", { className: "sk-tabbar" }, el("h3", { className: "sms-group" }, "Style settings"), resetStyle),
    el("p", { className: "sms-desc sk-note" }, "Changing any of these turns the style into your own Custom copy (the built-in styles never change)."),
    el(
      "div",
      { className: "sk-editor" },
      seg("font", "Typeface", [["display", "Display"], ["ui", "Interface"], ["serif", "Serif"], ["mono", "Mono"]]),
      range("weight", "Weight", 100, (v) => String(v)),
      range("size", "Size", 0.01, mul),
      seg("align", "Alignment", [["left", "Left"], ["center", "Centre"], ["right", "Right"]]),
      seg("upper", "Capitals", [[false, "As written"], [true, "UPPER CASE"]]),
      range("tracking", "Letter spacing", 0.005, em),
      range("wordGap", "Word spacing", 0.01, em),
      range("lineGap", "Line spacing", 0.01, mul),
      range("width", "Lyrics width", 0.01, pct),
      range("visible", "Lines around the current one", 1, (v) => String(v), "How many lines show above and below before they fade out."),
      seg("layout", "Arrangement", [["list", "List"], ["focus", "Focus"], ["float", "Floating"], ["curve", "Curve"]]),
      seg("word", "Word animation", [["fill", "Fill"], ["glow", "Glow"], ["lift", "Lift"], ["reveal", "Reveal"], ["wave", "Wave"], ["none", "None"]], "How each word shows it's being sung (word-timed lyrics only; line-timed lyrics sweep)."),
      seg("letters", "Letters on long notes", [[true, "On"], [false, "Off"]], "Held words light up letter by letter."),
      seg("line", "Line entrance", [["slide", "Slide"], ["zoom", "Zoom"], ["fade", "Fade"], ["rise", "Rise"]]),
      range("scale", "Current line size", 0.01, mul),
      range("blur", "Blur away from the current line", 0.1, px),
      range("depth", "Fade with distance", 0.01, pct),
      range("glow", "Glow", 0.01, pct),
      range("outline", "Outline", 0.1, px),
      range("shadow", "Shadow", 0.01, pct),
      range("speed", "Motion speed", 0.01, mul),
      seg("decor", "Texture", [["none", "None"], ["grain", "Grain"], ["scanlines", "Scanlines"], ["grid", "Grid"]]),
      colour("active", "Current words"),
      colour("upcoming", "Upcoming lines"),
      colour("past", "Sung lines"),
      colour("translation", "Translation"),
      colour("roman", "Romanisation"),
    ),
    mine,
  );
  const sync = () => syncs.forEach((f) => f());
  sync();
  return { el: root, sync };
}
