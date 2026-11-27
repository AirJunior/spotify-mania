// Keyboard → lane input. Bindings use KeyboardEvent.code (layout-independent).
// attach()/detach() are idempotent, so listeners can never be duplicated.

import { LANE_COUNT, type Lane } from "../core/chart/chart.ts";

export const DEFAULT_BINDINGS: readonly string[] = Object.freeze(["KeyD", "KeyF", "KeyJ", "KeyK"]);

export interface KeyboardInputOptions {
  bindings?: readonly string[];
  /** `timeStamp` is in the performance.now() domain. */
  onLane: (lane: Lane, down: boolean, timeStamp: number) => void;
  /** Non-lane keys (by code), fired on keydown without repeat. */
  commands?: Readonly<Record<string, () => void>>;
  /** Window blur or tab hidden. Held lanes are released before this fires. */
  onFocusLost?: () => void;
  target?: EventTarget;
  doc?: { readonly visibilityState: string } & EventTarget;
  now?: () => number;
}

const NON_TEXT_INPUTS = new Set(["button", "checkbox", "radio", "range", "color", "submit", "reset", "file", "image"]);

/** True when keys should go to a text field instead of the game. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { type?: string }) | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !NON_TEXT_INPUTS.has(String(el.type ?? "text").toLowerCase());
  return el.isContentEditable === true;
}

/** "KeyD" → "D", "Digit1" → "1", "Semicolon" → "Semicolon". */
export function keyLabel(code: string): string {
  return code.replace(/^Key|^Digit|^Numpad/, "");
}

export class KeyboardInput {
  private bindings: readonly string[];
  private readonly down = new Uint8Array(LANE_COUNT);
  private attached = false;
  private readonly opts: KeyboardInputOptions;
  private readonly target: EventTarget;
  private readonly now: () => number;

  constructor(opts: KeyboardInputOptions) {
    this.opts = opts;
    this.bindings = opts.bindings ?? DEFAULT_BINDINGS;
    this.target = opts.target ?? window;
    this.now = opts.now ?? (() => performance.now());
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    // Capture phase: we see keys before Spotify's own shortcut handlers.
    this.target.addEventListener("keydown", this.onKeyDown, true);
    this.target.addEventListener("keyup", this.onKeyUp, true);
    this.target.addEventListener("blur", this.onBlur);
    this.opts.doc?.addEventListener("visibilitychange", this.onVisibility);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.target.removeEventListener("keydown", this.onKeyDown, true);
    this.target.removeEventListener("keyup", this.onKeyUp, true);
    this.target.removeEventListener("blur", this.onBlur);
    this.opts.doc?.removeEventListener("visibilitychange", this.onVisibility);
    this.releaseAll();
  }

  /** Remapping hook. Releases held lanes first so nothing gets stuck. */
  setBindings(bindings: readonly string[]): void {
    if (bindings.length !== LANE_COUNT || new Set(bindings).size !== LANE_COUNT) {
      throw new Error("Bindings must be 4 distinct key codes.");
    }
    this.releaseAll();
    this.bindings = [...bindings];
  }

  get isAttached(): boolean {
    return this.attached;
  }

  getBindings(): readonly string[] {
    return this.bindings;
  }

  isDown(lane: Lane): boolean {
    return this.down[lane] === 1;
  }

  releaseAll(timeStamp = this.now()): void {
    for (let lane = 0 as Lane; lane < LANE_COUNT; lane = (lane + 1) as Lane) {
      if (this.down[lane]) {
        this.down[lane] = 0;
        this.opts.onLane(lane, false, timeStamp);
      }
    }
  }

  private readonly onKeyDown = (e: Event): void => {
    const k = e as KeyboardEvent;
    if (k.ctrlKey || k.metaKey || k.altKey || isTypingTarget(k.target)) return;
    const lane = this.bindings.indexOf(k.code) as Lane | -1;
    if (lane === -1) {
      const cmd = this.opts.commands?.[k.code];
      if (cmd && !k.repeat) {
        k.preventDefault();
        cmd();
      }
      return;
    }
    k.preventDefault();
    k.stopPropagation();
    if (k.repeat || this.down[lane]) return;
    this.down[lane] = 1;
    this.opts.onLane(lane, true, k.timeStamp);
  };

  private readonly onKeyUp = (e: Event): void => {
    const k = e as KeyboardEvent;
    const lane = this.bindings.indexOf(k.code) as Lane | -1;
    if (lane === -1) return;
    // Always honour releases (even from a text field) so keys never stick.
    if (!isTypingTarget(k.target)) {
      k.preventDefault();
      k.stopPropagation();
    }
    if (!this.down[lane]) return;
    this.down[lane] = 0;
    this.opts.onLane(lane, false, k.timeStamp);
  };

  private readonly onBlur = (): void => {
    this.releaseAll();
    this.opts.onFocusLost?.();
  };

  private readonly onVisibility = (): void => {
    if (this.opts.doc?.visibilityState === "hidden") this.onBlur();
  };
}
