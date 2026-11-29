// Precise control for every slider (input[type=range]) inside spotify!mania:
//  - mouse wheel over a focused slider: one step (Shift + wheel: ten steps)
//  - hold Shift while you start dragging: the thumb moves ten times slower
//  - double-click a slider: type an exact value (0–1 sliders take a percentage)
// Arrow keys (one step) and Page Up/Down keep working natively. Bound once per document.

import { overlayHost } from "./dom.ts";

const HINT = "Scroll or arrow keys: one step · Shift-drag: fine · Double-click: type a value";

const decimals = (n: number) => (String(n).split(".")[1] ?? "").length;

/** Snaps v to the slider's step grid and range (no float noise). */
export function snapRange(v: number, min: number, max: number, step: number): number {
  const s = step > 0 ? step : 1;
  const snapped = min + Math.round((v - min) / s) * s;
  const d = Math.max(decimals(s), decimals(min));
  return Math.min(max, Math.max(min, Number(snapped.toFixed(d))));
}

/** 0–1 sliders are typed as percentages. */
export const isPercent = (min: number, max: number) => min >= 0 && max <= 1;

const num = (r: HTMLInputElement, k: "min" | "max" | "step", d: number) => {
  const v = Number(r[k]);
  return Number.isFinite(v) && r[k] !== "" ? v : d;
};
const limits = (r: HTMLInputElement) => {
  const min = num(r, "min", 0);
  const max = num(r, "max", 100);
  return { min, max, step: r.step === "any" ? (max - min) / 1000 : num(r, "step", 1) };
};

function setValue(r: HTMLInputElement, v: number, change: boolean): void {
  const { min, max, step } = limits(r);
  const next = snapRange(v, min, max, step);
  if (Number(r.value) === next && !change) return;
  r.value = String(next);
  r.dispatchEvent(new Event("input", { bubbles: true }));
  if (change) r.dispatchEvent(new Event("change", { bubbles: true }));
}

const rangeOf = (t: EventTarget | null): HTMLInputElement | null =>
  t instanceof HTMLInputElement && t.type === "range" && !t.disabled && t.closest(".smania-root") ? t : null;

function typeValue(r: HTMLInputElement): void {
  const { min, max } = limits(r);
  const pct = isPercent(min, max);
  const box = r.getBoundingClientRect();
  const input = document.createElement("input");
  input.type = "number";
  input.className = "sm-range-type";
  input.step = "any";
  input.min = String(pct ? min * 100 : min);
  input.max = String(pct ? max * 100 : max);
  input.value = String(pct ? Math.round(Number(r.value) * 1000) / 10 : Number(r.value));
  input.setAttribute("aria-label", `${r.getAttribute("aria-label") ?? "Value"}${pct ? " (%)" : ""}`);
  input.style.left = `${Math.max(8, box.left + box.width / 2 - 50)}px`;
  input.style.top = `${Math.max(8, box.top + box.height / 2 - 16)}px`;
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    const v = Number(input.value);
    input.remove();
    if (ok && input.value.trim() !== "" && Number.isFinite(v)) setValue(r, pct ? v / 100 : v, true);
    r.focus();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  overlayHost().append(input);
  input.focus();
  input.select();
}

const bound = new WeakSet<Document>();

export function bindPreciseRanges(doc: Document = document): void {
  if (bound.has(doc)) return;
  bound.add(doc);

  doc.addEventListener("pointerover", (e) => {
    const r = rangeOf(e.target);
    if (r && !r.title) r.title = HINT;
  });

  // Wheel only once the slider has focus, so scrolling the page never grabs a slider by accident.
  doc.addEventListener(
    "wheel",
    (e) => {
      const r = rangeOf(e.target);
      if (!r || doc.activeElement !== r) return;
      const delta = e.deltaY || e.deltaX;
      if (!delta) return;
      e.preventDefault();
      const { step } = limits(r);
      setValue(r, Number(r.value) + (delta < 0 ? 1 : -1) * step * (e.shiftKey ? 10 : 1), true);
    },
    { passive: false },
  );

  // Shift-drag: relative and ten times finer than a normal drag.
  doc.addEventListener("pointerdown", (e) => {
    const r = rangeOf(e.target);
    if (!r || !e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    r.focus();
    const { min, max } = limits(r);
    const width = r.getBoundingClientRect().width || 1;
    const x0 = e.clientX;
    const v0 = Number(r.value);
    const move = (m: PointerEvent) => setValue(r, v0 + ((m.clientX - x0) / width) * (max - min) * 0.1, false);
    const up = () => {
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", up);
      doc.removeEventListener("pointercancel", up);
      r.dispatchEvent(new Event("change", { bubbles: true }));
    };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", up);
    doc.addEventListener("pointercancel", up);
  });

  doc.addEventListener("dblclick", (e) => {
    const r = rangeOf(e.target);
    if (!r) return;
    e.preventDefault();
    typeValue(r);
  });
}
