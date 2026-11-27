import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KeyboardInput, isTypingTarget } from "../src/input/keyboard.ts";

function key(type: string, code: string, extra: Record<string, unknown> = {}): Event {
  return Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, ...extra });
}

// Node's EventTarget does not remove capture-phase listeners (browsers do), so
// tests use a minimal spec-like target keyed by (listener, capture).
class FakeTarget {
  private readonly map = new Map<string, Set<string>>();
  private readonly fns = new Map<string, (e: Event) => void>();
  private nextId = 0;
  private readonly ids = new WeakMap<object, number>();
  private id(fn: object): number {
    if (!this.ids.has(fn)) this.ids.set(fn, this.nextId++);
    return this.ids.get(fn)!;
  }
  addEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void {
    const k = `${this.id(fn)}:${capture === true}`;
    this.fns.set(k, fn);
    if (!this.map.has(type)) this.map.set(type, new Set());
    this.map.get(type)!.add(k);
  }
  removeEventListener(type: string, fn: (e: Event) => void, capture?: boolean): void {
    this.map.get(type)?.delete(`${this.id(fn)}:${capture === true}`);
  }
  dispatchEvent(e: Event): boolean {
    for (const k of [...(this.map.get(e.type) ?? [])]) this.fns.get(k)!(e);
    return true;
  }
}

function setup() {
  const target = new FakeTarget() as unknown as EventTarget;
  const doc = Object.assign(new FakeTarget() as unknown as EventTarget, { visibilityState: "visible" });
  const events: string[] = [];
  let lost = 0;
  const input = new KeyboardInput({
    target,
    doc,
    now: () => 0,
    onLane: (lane, down) => events.push(`${lane}${down ? "v" : "^"}`),
    commands: { Escape: () => events.push("esc") },
    onFocusLost: () => lost++,
  });
  return { target, doc, events, input, lost: () => lost };
}

describe("KeyboardInput", () => {
  it("maps D F J K, ignores repeats, unbound keys and modifiers", () => {
    const { target, events, input } = setup();
    input.attach();
    target.dispatchEvent(key("keydown", "KeyD"));
    target.dispatchEvent(key("keydown", "KeyD", { repeat: true }));
    target.dispatchEvent(key("keydown", "KeyD")); // already down
    target.dispatchEvent(key("keydown", "KeyA"));
    target.dispatchEvent(key("keydown", "KeyF", { ctrlKey: true }));
    target.dispatchEvent(key("keyup", "KeyD"));
    target.dispatchEvent(key("keydown", "KeyK"));
    target.dispatchEvent(key("keydown", "Escape"));
    assert.deepEqual(events, ["0v", "0^", "3v", "esc"]);
  });

  it("does not duplicate listeners and cleans up on detach", () => {
    const { target, events, input } = setup();
    input.attach();
    input.attach();
    target.dispatchEvent(key("keydown", "KeyJ"));
    assert.deepEqual(events, ["2v"]);
    input.detach(); // releases held J
    target.dispatchEvent(key("keydown", "KeyJ"));
    assert.deepEqual(events, ["2v", "2^"]);
  });

  it("releases held keys on blur and when the tab is hidden", () => {
    const { target, doc, events, input, lost } = setup();
    input.attach();
    target.dispatchEvent(key("keydown", "KeyD"));
    target.dispatchEvent(new Event("blur"));
    target.dispatchEvent(key("keydown", "KeyF"));
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual(events, ["0v", "0^", "1v", "1^"]);
    assert.equal(lost(), 2);
  });

  it("remapping releases held lanes and uses new codes", () => {
    const { target, events, input } = setup();
    input.attach();
    target.dispatchEvent(key("keydown", "KeyD"));
    input.setBindings(["KeyS", "KeyD", "KeyK", "KeyL"]);
    target.dispatchEvent(key("keydown", "KeyD"));
    assert.deepEqual(events, ["0v", "0^", "1v"]);
  });

  it("detects text-entry targets", () => {
    assert.equal(isTypingTarget({ tagName: "INPUT", type: "text" } as unknown as EventTarget), true);
    assert.equal(isTypingTarget({ tagName: "INPUT", type: "range" } as unknown as EventTarget), false);
    assert.equal(isTypingTarget({ tagName: "TEXTAREA" } as unknown as EventTarget), true);
    assert.equal(isTypingTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget), true);
    assert.equal(isTypingTarget({ tagName: "BUTTON" } as unknown as EventTarget), false);
  });
});
