// Small in-app dialog for a text answer (window.prompt isn't reliable inside
// Spotify). Rendered in the themed app root; Enter confirms, Escape cancels.

import { el, overlayHost } from "./dom.ts";

export function askText(o: { title: string; message?: string; value?: string; ok: string }): Promise<string | null> {
  return new Promise((resolve) => {
    const input = el("input", { type: "text", className: "smania-filter", "aria-label": o.title, spellcheck: "false" });
    input.value = o.value ?? "";
    const ok = el("button", { type: "button", className: "smania-btn is-play" }, o.ok);
    const cancel = el("button", { type: "button", className: "smania-btn" }, "Cancel");
    const box = el("div", { className: "sm-arch-modal", role: "dialog", "aria-modal": "true", "aria-label": o.title }, el("div", { className: "sm-arch-modal-card" }, el("p", null, o.title), o.message ? el("p", { className: "smania-set-desc" }, o.message) : "", input, el("div", { className: "sm-arch-row" }, ok, cancel)));
    const done = (v: string | null) => {
      box.remove();
      resolve(v);
    };
    ok.addEventListener("click", () => input.value.trim() && done(input.value.trim()));
    cancel.addEventListener("click", () => done(null));
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") done(null);
      if (e.key === "Enter") ok.click();
    });
    overlayHost().append(box);
    input.focus();
    input.select();
  });
}
