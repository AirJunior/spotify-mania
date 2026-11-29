import { overlayHost } from "./dom.ts";
// The app's own colour picker (a saturation/brightness square, a hue bar and a
// hex field). It replaces <input type="color">, whose native dialog depends on
// Spotify's embedded browser and can stop opening after a Spotify update.
//
// It behaves like the native input for the code using it: `.value` is a
// "#rrggbb" string (get and set), and it fires bubbling "input" events while
// you pick and a "change" event when you let go. Inline mode shows the panel in
// place; otherwise a swatch button opens it as a small floating panel (on
// <body>, inside the window; Escape or a click elsewhere closes it).

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");

export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${hex2(f(5) * 255)}${hex2(f(3) * 255)}${hex2(f(1) * 255)}`;
}

export function hexToHsv(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

export type ColorInput = HTMLElement & { value: string };

/** The floating picker that is open (opening another one closes it). */
let closeOpenPicker: (() => void) | null = null;

/** Is the element inside the visible area of its scrolling containers (and the window)? */
function visibleInScroller(node: HTMLElement, r: DOMRect): boolean {
  if (!node.isConnected || r.bottom < 0 || r.top > window.innerHeight) return false;
  for (let p = node.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll" || o === "hidden") {
      const pr = p.getBoundingClientRect();
      if (r.bottom < pr.top || r.top > pr.bottom) return false;
    }
  }
  return true;
}

export function colorInput(label: string, opts: { inline?: boolean } = {}): ColorInput {
  let hsv: [number, number, number] = [0, 0, 0];
  let hex = "#000000";
  const host = document.createElement("div") as unknown as ColorInput;
  host.className = `sm-cpick${opts.inline ? " is-inline" : ""}`;

  // Panel: square + hue bar + hex field.
  const panel = document.createElement("div");
  panel.className = "sm-cpick-panel";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", label);
  const square = document.createElement("div");
  square.className = "sm-cpick-sv";
  square.tabIndex = 0;
  square.setAttribute("role", "slider");
  square.setAttribute("aria-label", `${label}: saturation and brightness (arrow keys)`);
  const knob = document.createElement("i");
  square.append(knob);
  const hue = document.createElement("input");
  hue.type = "range";
  hue.min = "0";
  hue.max = "360";
  hue.step = "1";
  hue.className = "sm-cpick-hue";
  hue.setAttribute("aria-label", `${label}: hue`);
  const field = document.createElement("input");
  field.type = "text";
  field.className = "sm-cpick-hex";
  field.spellcheck = false;
  field.setAttribute("aria-label", `${label}: hex`);
  panel.append(square, hue, field);

  const paint = () => {
    square.style.setProperty("--hue", hsvToHex(hsv[0], 1, 1));
    knob.style.left = `${hsv[1] * 100}%`;
    knob.style.top = `${(1 - hsv[2]) * 100}%`;
    hue.value = String(Math.round(hsv[0]));
    if (document.activeElement !== field) field.value = hex;
    swatch.style.background = hex;
  };
  const emit = (type: "input" | "change") => host.dispatchEvent(new Event(type, { bubbles: true }));
  const setFromHsv = (next: [number, number, number], type: "input" | "change" = "input") => {
    hsv = next;
    hex = hsvToHex(...hsv);
    paint();
    emit(type);
  };

  // Square: drag with the pointer (captured, so it keeps working outside the square), or arrow keys.
  const fromPointer = (e: PointerEvent) => {
    const r = square.getBoundingClientRect();
    setFromHsv([hsv[0], clamp01((e.clientX - r.left) / r.width), 1 - clamp01((e.clientY - r.top) / r.height)]);
  };
  square.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    square.focus();
    try {
      square.setPointerCapture(e.pointerId); // keeps the drag going outside the square
    } catch {
      /* no capturable pointer (synthetic events): the drag still works inside the square */
    }
    fromPointer(e);
    const move = (ev: PointerEvent) => fromPointer(ev);
    const up = () => {
      square.removeEventListener("pointermove", move);
      square.removeEventListener("pointerup", up);
      square.removeEventListener("pointercancel", up);
      emit("change");
    };
    square.addEventListener("pointermove", move);
    square.addEventListener("pointerup", up);
    square.addEventListener("pointercancel", up);
  });
  square.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const k = d[e.key];
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    setFromHsv([hsv[0], clamp01(hsv[1] + k[0]), clamp01(hsv[2] + k[1])], "change");
  });
  hue.addEventListener("input", (e) => {
    e.stopPropagation();
    setFromHsv([Number(hue.value), hsv[1], hsv[2]]);
  });
  hue.addEventListener("change", (e) => (e.stopPropagation(), emit("change")));
  field.addEventListener("input", (e) => e.stopPropagation());
  field.addEventListener("change", (e) => {
    e.stopPropagation();
    const v = field.value.trim().replace(/^([0-9a-f]{6})$/i, "#$1").replace(/^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
    const next = hexToHsv(v);
    if (!next) return field.classList.add("is-bad");
    field.classList.remove("is-bad");
    hsv = next;
    hex = v.toLowerCase().slice(0, 7);
    paint();
    emit("input");
    emit("change");
  });

  // Swatch (popover mode) and open/close.
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "sm-cpick-swatch";
  swatch.setAttribute("aria-label", `${label}: choose colour`);
  swatch.setAttribute("aria-expanded", "false");
  let closeFloating: (() => void) | null = null;
  const openFloating = () => {
    if (closeFloating) return closeFloating();
    closeOpenPicker?.(); // only one floating picker at a time
    panel.classList.add("is-floating");
    overlayHost().append(panel);
    /** Sticks to the swatch while you scroll; closes once the swatch scrolls out of view. */
    const place = () => {
      const r = swatch.getBoundingClientRect();
      if (!visibleInScroller(swatch, r)) return void closeFloating?.();
      const pr = panel.getBoundingClientRect();
      const left = Math.min(window.innerWidth - pr.width - 8, Math.max(8, r.left));
      const top = r.bottom + 6 + pr.height > window.innerHeight - 8 ? Math.max(8, r.top - 6 - pr.height) : r.bottom + 6;
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.min(window.innerHeight - pr.height - 8, Math.max(8, top))}px`;
    };
    place();
    let raf = 0;
    const onScroll = (e: Event) => {
      if (panel.contains(e.target as Node)) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    window.addEventListener("scroll", onScroll, true);
    swatch.setAttribute("aria-expanded", "true");
    const onDown = (e: Event) => {
      if (!panel.contains(e.target as Node) && e.target !== swatch) closeFloating?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") (e.stopPropagation(), closeFloating?.(), swatch.focus());
    };
    document.addEventListener("pointerdown", onDown, true);
    panel.addEventListener("keydown", onKey);
    window.addEventListener("resize", () => closeFloating?.(), { once: true });
    // The control left the page (screen change): don't leave the panel behind.
    const gone = setInterval(() => !host.isConnected && closeFloating?.(), 500);
    closeFloating = () => {
      window.removeEventListener("scroll", onScroll, true);
      cancelAnimationFrame(raf);
      if (closeOpenPicker === closeFloating) closeOpenPicker = null;
      document.removeEventListener("pointerdown", onDown, true);
      panel.removeEventListener("keydown", onKey);
      clearInterval(gone);
      panel.remove();
      panel.classList.remove("is-floating");
      swatch.setAttribute("aria-expanded", "false");
      closeFloating = null;
    };
    closeOpenPicker = closeFloating;
    square.focus({ preventScroll: true });
  };
  swatch.addEventListener("click", (e) => (e.stopPropagation(), openFloating()));
  if (opts.inline) host.append(panel);
  else host.append(swatch);

  Object.defineProperty(host, "value", {
    get: () => hex,
    set: (v: string) => {
      const next = hexToHsv(String(v));
      if (!next) return;
      const norm = `#${/^#?([0-9a-f]{6})/i.exec(String(v).trim())![1]!.toLowerCase()}`;
      if (norm === hex) return;
      // Keep the hue when the new colour is grey (it has none) so the bar doesn't jump.
      hsv = next[1] === 0 ? [hsv[0], 0, next[2]] : next;
      hex = norm;
      paint();
    },
  });
  paint();
  return host;
}
