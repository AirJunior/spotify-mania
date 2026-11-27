// The spotify!mania wordmark: "spotify" in white, a tilted magenta "!" whose
// dot is a falling note, "mania" in an amber-to-pink fill, over four lane keys.
import { el } from "./dom.ts";

export function logo(className = ""): HTMLElement {
  return el(
    "div",
    { className: `sm-logo ${className}`.trim(), role: "img", "aria-label": "spotify!mania" },
    el("span", { className: "sm-logo-a", "aria-hidden": "true" }, "spotify"),
    el("span", { className: "sm-logo-bang", "aria-hidden": "true" }, el("i")),
    el("span", { className: "sm-logo-b", "aria-hidden": "true" }, "mania"),
    el("span", { className: "sm-logo-keys", "aria-hidden": "true" }, el("i"), el("i"), el("i"), el("i")),
  );
}
