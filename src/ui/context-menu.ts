import { overlayHost } from "./dom.ts";
// The one context menu used everywhere (songs, lists, charts, presets…).
//
// - Opens at the pointer (or under the focused element from the keyboard: the
//   Menu key or Shift+F10; or a long press on touch), always inside the window.
// - Rendered on <body> (position: fixed, top layer), so scrolling containers
//   and overflow never clip it and nothing draws over it.
// - One menu at a time: opening another closes the first. Closes on Escape,
//   a click elsewhere, scrolling, resizing, or the window losing focus.
// - Keyboard: ↑ ↓ Home End to move, Enter/Space to choose, → / ← for submenus.
// - Disabled items stay visible with the reason; destructive items can ask
//   for a second click before acting.
// Menus only list actions that work for that object right now; builders return
// null when there is nothing useful, and the browser's own menu shows instead.

export interface MenuItem {
  label: string;
  /** A single glyph shown before the label. */
  icon?: string;
  /** Right-aligned hint (a key, a count). */
  hint?: string;
  action?: () => unknown;
  /** True, or the reason it can't be used now (shown under the label). */
  disabled?: boolean | string;
  submenu?: MenuEntry[];
  /** Destructive: styled as such. With `confirm`, the first choice asks again with this label. */
  danger?: boolean;
  confirm?: string;
}
export type MenuEntry = MenuItem | "-";
export type MenuBuilder = (target: HTMLElement, at: { x: number; y: number }) => MenuEntry[] | null | Promise<MenuEntry[] | null>;

/** Global switch (Settings → Interface → Right-click menus): off = the browser's own menu everywhere. */
let enabled: () => boolean = () => true;
export function setMenusEnabled(fn: () => boolean): void {
  enabled = fn;
}

let current: { root: HTMLElement; layers: HTMLElement[]; restore: HTMLElement | null; cleanup: () => void } | null = null;

export function isMenuOpen(): boolean {
  return !!current;
}

export function closeContextMenu(returnFocus = true): void {
  if (!current) return;
  const c = current;
  current = null;
  c.cleanup();
  for (const l of c.layers) l.remove();
  if (returnFocus && c.restore?.isConnected) c.restore.focus({ preventScroll: true });
}

const clean = (entries: MenuEntry[]): MenuEntry[] => {
  // No leading, trailing or doubled separators.
  const out: MenuEntry[] = [];
  for (const e of entries) {
    if (e === "-" && (!out.length || out[out.length - 1] === "-")) continue;
    out.push(e);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
};

function place(menu: HTMLElement, x: number, y: number, flipFrom?: { left: number; right: number }): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + r.width > vw - 8) left = flipFrom ? flipFrom.left - r.width : x - r.width;
  if (top + r.height > vh - 8) top = Math.max(8, vh - 8 - r.height);
  menu.style.left = `${Math.max(8, Math.round(left))}px`;
  menu.style.top = `${Math.max(8, Math.round(top))}px`;
}

/** Opens a menu at (x, y) in viewport coordinates. Returns false when there is nothing to show. */
export function openContextMenu(x: number, y: number, entries: MenuEntry[], opts: { restore?: HTMLElement | null; label?: string } = {}): boolean {
  closeContextMenu(false);
  const list = clean(entries);
  if (!list.some((e) => e !== "-")) return false;
  const layers: HTMLElement[] = [];
  const restore = opts.restore ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const build = (items: MenuEntry[], depth: number, ax: number, ay: number, flip?: { left: number; right: number }): HTMLElement => {
    // Close deeper submenus.
    for (const l of layers.splice(depth)) l.remove();
    const menu = document.createElement("div");
    menu.className = "sm-cmenu";
    menu.setAttribute("role", "menu");
    if (opts.label && depth === 0) menu.setAttribute("aria-label", opts.label);
    menu.tabIndex = -1;
    const buttons: HTMLButtonElement[] = [];
    for (const it of clean(items)) {
      if (it === "-") {
        const sep = document.createElement("div");
        sep.className = "sm-cmenu-sep";
        sep.setAttribute("role", "separator");
        menu.append(sep);
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = `sm-cmenu-item${it.danger ? " is-danger" : ""}`;
      b.setAttribute("role", "menuitem");
      const reason = typeof it.disabled === "string" ? it.disabled : "";
      if (it.disabled) b.setAttribute("aria-disabled", "true");
      if (it.submenu) b.setAttribute("aria-haspopup", "menu");
      const icon = document.createElement("span");
      icon.className = "sm-cmenu-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = it.icon ?? "";
      const text = document.createElement("span");
      text.className = "sm-cmenu-label";
      text.textContent = it.label;
      if (reason) {
        const why = document.createElement("small");
        why.textContent = reason;
        text.append(why);
      }
      const hint = document.createElement("span");
      hint.className = "sm-cmenu-hint";
      hint.textContent = it.submenu ? "›" : (it.hint ?? "");
      b.append(icon, text, hint);
      let armed = false;
      const openSub = () => {
        if (!it.submenu || it.disabled) return null;
        const r = b.getBoundingClientRect();
        const sub = build(it.submenu, depth + 1, r.right - 4, r.top - 5, { left: r.left + 4, right: r.right });
        return sub;
      };
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        if (it.disabled) return;
        if (it.submenu) {
          openSub()?.querySelector<HTMLElement>(".sm-cmenu-item:not([aria-disabled])")?.focus();
          return;
        }
        if (it.confirm && !armed) {
          armed = true;
          text.firstChild!.textContent = it.confirm;
          b.classList.add("is-armed");
          return;
        }
        closeContextMenu();
        try {
          const r = it.action?.();
          if (r instanceof Promise) r.catch((err: unknown) => console.warn("[Spotify Mania] menu action failed:", err));
        } catch (err) {
          console.warn("[Spotify Mania] menu action failed:", err);
        }
      });
      b.addEventListener("pointerenter", () => {
        b.focus({ preventScroll: true });
        if (it.submenu) openSub();
        else for (const l of layers.splice(depth + 1)) l.remove();
      });
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" && it.submenu) {
          e.preventDefault();
          openSub()?.querySelector<HTMLElement>(".sm-cmenu-item:not([aria-disabled])")?.focus();
        }
      });
      buttons.push(b);
      menu.append(b);
    }
    menu.addEventListener("keydown", (e) => {
      const enabled = buttons.filter((x) => !x.hasAttribute("aria-disabled"));
      const i = enabled.indexOf(document.activeElement as HTMLButtonElement);
      const go = (k: number) => enabled[(k + enabled.length) % enabled.length]?.focus();
      if (e.key === "ArrowDown") (e.preventDefault(), go(i + 1));
      else if (e.key === "ArrowUp") (e.preventDefault(), go(i < 0 ? -1 : i - 1));
      else if (e.key === "Home") (e.preventDefault(), go(0));
      else if (e.key === "End") (e.preventDefault(), go(-1));
      else if (e.key === "Escape" || (e.key === "ArrowLeft" && depth > 0)) {
        e.preventDefault();
        e.stopPropagation();
        if (depth === 0) closeContextMenu();
        else {
          for (const l of layers.splice(depth)) l.remove();
          layers[depth - 1]?.querySelector<HTMLElement>("[aria-haspopup]:focus, [aria-haspopup]")?.focus();
        }
      } else if (e.key === "Tab") closeContextMenu();
      e.stopPropagation(); // keys in the menu never reach the page behind (song select, game)
    });
    menu.style.left = "0px";
    menu.style.top = "0px";
    overlayHost().append(menu);
    layers[depth] = menu;
    place(menu, ax, ay, flip);
    return menu;
  };

  const root = build(list, 0, x, y);
  const onDown = (e: Event) => {
    if (!layers.some((l) => l.contains(e.target as Node))) closeContextMenu(false);
  };
  const onScroll = (e: Event) => {
    if (!layers.some((l) => l.contains(e.target as Node))) closeContextMenu(false);
  };
  const onBlur = () => closeContextMenu(false);
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onBlur);
  window.addEventListener("blur", onBlur);
  current = {
    root,
    layers,
    restore,
    cleanup: () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onBlur);
      window.removeEventListener("blur", onBlur);
    },
  };
  root.querySelector<HTMLElement>(".sm-cmenu-item:not([aria-disabled])")?.focus({ preventScroll: true });
  return true;
}

/**
 * Gives `container` a context menu. With `selector`, each matching descendant
 * gets its own menu (one listener for a whole list). Right-click, the Menu key,
 * Shift+F10 and a long press (touch) all open it. When the builder returns
 * null, nothing is prevented and the native menu (e.g. for text) appears.
 */
export function bindContextMenu(container: HTMLElement, build: MenuBuilder, selector?: string): () => void {
  const targetOf = (t: EventTarget | null): HTMLElement | null => {
    const el = t instanceof Element ? t : null;
    if (!el) return null;
    // Text fields keep the native menu (copy, paste, spelling).
    if (el.closest("input, textarea, [contenteditable='true']")) return null;
    const hit = selector ? el.closest<HTMLElement>(selector) : container;
    return hit && container.contains(hit) ? hit : null;
  };
  let seq = 0;
  const open = async (target: HTMLElement, x: number, y: number) => {
    const n = ++seq;
    const entries = await build(target, { x, y });
    if (n !== seq || !entries || !target.isConnected) return; // a newer request won, or the item is gone
    target.classList.add("is-menu-target");
    openContextMenu(x, y, entries, { restore: target });
    const cur = current;
    if (cur) {
      const prev = cur.cleanup;
      cur.cleanup = () => (prev(), target.classList.remove("is-menu-target"));
    } else target.classList.remove("is-menu-target");
  };
  const onContext = (e: MouseEvent) => {
    if (!enabled()) return;
    const target = targetOf(e.target);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    void open(target, e.clientX, e.clientY);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) || !enabled()) return;
    const target = targetOf(e.target);
    if (!target) return;
    e.preventDefault();
    const r = target.getBoundingClientRect();
    void open(target, r.left + Math.min(40, r.width / 2), r.bottom - 4);
  };
  // Long press on touch (no right button there).
  let press: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  const cancelPress = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || !enabled()) return;
    const target = targetOf(e.target);
    if (!target) return;
    cancelPress();
    press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => ((press = null), void open(target, e.clientX, e.clientY)), 550) };
  };
  const onMove = (e: PointerEvent) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
  };
  container.addEventListener("contextmenu", onContext);
  container.addEventListener("keydown", onKey);
  container.addEventListener("pointerdown", onDown);
  container.addEventListener("pointermove", onMove);
  container.addEventListener("pointerup", cancelPress);
  container.addEventListener("pointercancel", cancelPress);
  return () => {
    cancelPress();
    container.removeEventListener("contextmenu", onContext);
    container.removeEventListener("keydown", onKey);
    container.removeEventListener("pointerdown", onDown);
    container.removeEventListener("pointermove", onMove);
    container.removeEventListener("pointerup", cancelPress);
    container.removeEventListener("pointercancel", cancelPress);
  };
}

/** Clipboard write that gives up instead of hanging (permission prompts). */
export async function copy(text: string): Promise<boolean> {
  try {
    return await Promise.race([navigator.clipboard.writeText(text).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 1200))]);
  } catch {
    return false;
  }
}
