// Settings page: categories with described controls, per-category reset,
// a live preview, key rebinding and links to timing calibration.

import { APP_VERSION } from "../app/version.ts";
import { UPDATE_NOTICE_EVENT, checkForUpdate, nextPatch, type UpdateNoticeDetail } from "../integration/update-check.ts";
import { validateWindows, type JudgementWindows } from "../core/judgement/judgement.ts";
import { keyLabel } from "../input/keyboard.ts";
import {
  CATEGORIES,
  DEFAULT_BINDINGS,
  LIMITS,
  PRACTICE_RATES,
  RESERVED_KEYS,
  duplicateLanes,
  resetSettings,
  sanitizeSettings,
  type Settings,
} from "../settings/settings.ts";
import { el, scrollToInContainer } from "./dom.ts";
import { mountPreview } from "./settings-preview.ts";

export interface SettingsContext {
  get(): Settings;
  /** Validates, stores, applies. */
  set(next: Settings): void;
  hasHoverPreviews: boolean;
  onDone(): void;
  onCalibrate(): void;
  /** Opens the Customization Studio (look, gameplay visuals, presets). */
  onStudio?(): void;
  keys(map: Record<string, (e: KeyboardEvent) => void>): () => void;
}

type NumKey = keyof typeof LIMITS;
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const SECTIONS: { id: keyof typeof CATEGORIES; title: string }[] = [
  { id: "gameplay", title: "Gameplay" },
  { id: "timing", title: "Timing" },
  { id: "appearance", title: "Look & feel" },
  { id: "controls", title: "Controls" },
  { id: "music", title: "Music" },
  { id: "interface", title: "Interface" },
  { id: "general", title: "General" },
];

export function mountSettingsScreen(c: HTMLElement, ctx: SettingsContext): () => void {
  let s = ctx.get();
  const refreshers: (() => void)[] = [];
  let preview: { update(s: Settings): void; dispose(): void } | null = null;
  const commit = (patch: Partial<Settings>) => {
    s = sanitizeSettings({ ...s, ...patch });
    ctx.set(s);
    preview?.update(s);
    for (const r of refreshers) r();
  };

  const field = (label: string, desc: string, control: HTMLElement, out?: HTMLElement) =>
    el("div", { className: "smania-set" }, el("div", { className: "smania-set-text" }, el("span", { className: "smania-set-label" }, label), el("span", { className: "smania-set-desc" }, desc)), el("div", { className: "smania-set-ctl" }, control, out ?? ""));

  const slider = (key: NumKey, label: string, desc: string, step: number, fmt: (v: number) => string) => {
    const [min, max] = LIMITS[key];
    const input = el("input", { type: "range", min, max, step, "aria-label": label });
    const out = el("output", { className: "smania-set-out" });
    const sync = () => {
      input.value = String(s[key as keyof Settings]);
      out.textContent = fmt(s[key as keyof Settings] as number);
    };
    input.addEventListener("input", () => commit({ [key]: Number(input.value) } as Partial<Settings>));
    refreshers.push(sync);
    sync();
    return field(label, desc, input, out);
  };

  /** Check now (skips the once-a-day limit) and a labelled preview of the sidebar notice. */
  const updateTester = () => {
    const status = el("span", { className: "smania-set-desc", role: "status" });
    const notify = (d: UpdateNoticeDetail) => window.dispatchEvent(new CustomEvent(UPDATE_NOTICE_EVENT, { detail: d }));
    const preview = el("button", { type: "button", className: "smania-btn is-ghost" }, "Preview notice");
    preview.addEventListener("click", () => {
      notify({ version: nextPatch(APP_VERSION), preview: true });
      status.textContent = "Shown in the sidebar (marked as a preview; Skip won't be remembered).";
    });
    const check = el("button", { type: "button", className: "smania-btn" }, "Check now");
    check.addEventListener("click", async () => {
      check.disabled = true;
      status.textContent = "Checking…";
      const v = await checkForUpdate({ force: true });
      check.disabled = false;
      if (v) notify({ version: v });
      status.textContent = v ? `Version ${v} is available: see the sidebar.` : `No newer version found (this is ${APP_VERSION}, or GitHub couldn't be reached).`;
    });
    return el("div", { className: "smania-set" }, el("div", { className: "smania-set-text" }, el("span", { className: "smania-set-label" }, "Test the update notice"), status), el("div", { className: "smania-set-ctl" }, check, preview));
  };

  const toggle = (key: BoolKey, label: string, desc: string) => {
    const input = el("input", { type: "checkbox", "aria-label": label });
    const sync = () => (input.checked = s[key] as boolean);
    input.addEventListener("change", () => commit({ [key]: input.checked } as Partial<Settings>));
    refreshers.push(sync);
    sync();
    return field(label, desc, input);
  };

  const segmented = <K extends keyof Settings>(key: K, label: string, desc: string, options: [Settings[K], string][]) => {
    const group = el("div", { className: "smania-segs", role: "group", "aria-label": label });
    const buttons = options.map(([value, text]) => {
      const b = el("button", { type: "button", className: "smania-seg" }, text);
      b.addEventListener("click", () => commit({ [key]: value } as Partial<Settings>));
      group.append(b);
      return { b, value };
    });
    const sync = () => buttons.forEach(({ b, value }) => b.setAttribute("aria-pressed", String(JSON.stringify(s[key]) === JSON.stringify(value))));
    refreshers.push(sync);
    sync();
    return field(label, desc, group);
  };

  // Judgement windows (validated as a set).
  const windowMsg = el("p", { className: "smania-set-desc", role: "status" });
  const windowKeys: (keyof JudgementWindows)[] = ["perfect", "great", "good", "earlyMiss"];
  const windowInputs = windowKeys.map((k) => el("input", { type: "number", min: 5, max: 300, step: 1, "aria-label": `${k} window (ms)` }));
  windowInputs.forEach((inp) =>
    inp.addEventListener("change", () => {
      const next = { ...s.windows };
      windowInputs.forEach((x, i) => (next[windowKeys[i]!] = Number(x.value)));
      const errs = validateWindows(next);
      windowMsg.textContent = errs.length ? errs.join(" ") : "Saved.";
      windowMsg.classList.toggle("is-error", errs.length > 0);
      if (!errs.length) commit({ windows: next });
    }),
  );
  refreshers.push(() => windowInputs.forEach((x, i) => (x.value = String(s.windows[windowKeys[i]!]))));
  const windowsField = el(
    "div",
    { className: "smania-set is-block" },
    el("div", { className: "smania-set-text" }, el("span", { className: "smania-set-label" }, "Judgement windows (± ms)"), el("span", { className: "smania-set-desc" }, "How far from the note a press can be and still earn each judgement. Hold releases use these × 1.5.")),
    el("div", { className: "smania-windows" }, ...windowKeys.map((k, i) => el("label", { className: "smania-window" }, el("span", null, k === "earlyMiss" ? "Early miss" : k[0]!.toUpperCase() + k.slice(1)), windowInputs[i]!))),
    windowMsg,
  );

  // Key bindings: click a lane, press a key; duplicates swap; reserved keys refused.
  const bindMsg = el("p", { className: "smania-set-desc", role: "status" }, "Click a lane, then press the key you want for it.");
  let capturing = -1;
  const bindButtons = [0, 1, 2, 3].map((lane) => {
    const b = el("button", { type: "button", className: "smania-key", "aria-label": `Lane ${lane + 1} key` });
    b.addEventListener("click", () => {
      capturing = lane;
      bindMsg.textContent = `Press a key for lane ${lane + 1}. Esc cancels.`;
      syncKeys();
    });
    return b;
  });
  const syncKeys = () => {
    const dup = duplicateLanes(s.bindings);
    bindButtons.forEach((b, i) => {
      b.textContent = capturing === i ? "…" : keyLabel(s.bindings[i]!);
      b.classList.toggle("is-capturing", capturing === i);
      b.classList.toggle("is-conflict", dup.includes(i));
    });
  };
  refreshers.push(syncKeys);
  syncKeys();
  const onCapture = (e: KeyboardEvent) => {
    if (capturing < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "Escape") {
      capturing = -1;
      bindMsg.textContent = "Cancelled.";
      return syncKeys();
    }
    if (RESERVED_KEYS.has(e.code) || !/^[A-Za-z0-9]+$/.test(e.code)) {
      bindMsg.textContent = `${e.code || e.key} is reserved or unsupported. Pick another key.`;
      return;
    }
    const next = [...s.bindings];
    const dup = next.indexOf(e.code);
    if (dup >= 0 && dup !== capturing) next[dup] = next[capturing]!; // swap instead of conflicting
    next[capturing] = e.code;
    bindMsg.textContent = dup >= 0 && dup !== capturing ? `${keyLabel(e.code)} was on lane ${dup + 1}; the two lanes swapped keys.` : "Saved.";
    capturing = -1;
    commit({ bindings: next });
  };
  window.addEventListener("keydown", onCapture, true);
  const resetKeys = el("button", { type: "button", className: "smania-btn is-ghost" }, `Reset to ${DEFAULT_BINDINGS.map(keyLabel).join(" ")}`);
  resetKeys.addEventListener("click", () => {
    capturing = -1;
    bindMsg.textContent = "Keys reset.";
    commit({ bindings: [...DEFAULT_BINDINGS] });
  });

  const ms = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)} ms`;
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  const calibrateBtn = el("button", { type: "button", className: "smania-btn" }, "Open timing calibration");
  calibrateBtn.addEventListener("click", ctx.onCalibrate);

  const studioBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Open Customization Studio");
  studioBtn.addEventListener("click", () => ctx.onStudio?.());
  studioBtn.disabled = !ctx.onStudio;
  const studioField = field("Customization Studio", "Themes, colours, fonts, backgrounds, note skins, playfield and HUD layout, effects and presets, with a live preview.", studioBtn);

  const bodies: Record<string, (HTMLElement | string)[]> = {
    gameplay: [
      slider("scrollSpeed", "Note speed", "How fast notes fall, in playfield heights per second. Higher speed spreads notes further apart.", 0.1, (v) => v.toFixed(1)),
      slider("countdownMs", "Countdown", "Lead-in before a song starts.", 500, (v) => (v ? `${v / 1000}s` : "Off")),
      slider("resumeCountdownMs", "Resume countdown", "Counts down after you un-pause, so you can get your bearings (also for Spotify-synced runs).", 500, (v) => (v ? `${v / 1000}s` : "Off")),
      segmented("practiceRate", "Practice speed", "Playback speed for Practice (standalone charts only; Spotify can't change speed).", PRACTICE_RATES.map((r) => [r, `${r}×`] as [number, string])),
      windowsField,
    ],
    timing: [
      slider("audioOffsetMs", "Audio offset", "Positive if hits feel late because sound reaches you late (Bluetooth, some devices). Shifts judging and notes together.", 1, ms),
      slider("visualOffsetMs", "Visual offset", "Positive if your display lags (TVs, some monitors). Draws notes earlier without changing judging.", 1, ms),
      field("Calibration", "Measure your offsets by tapping along. Different headphones or displays may each need their own value.", calibrateBtn),
    ],
    appearance: [
      studioField,
    ],
    controls: [
      el(
        "div",
        { className: "smania-set is-block" },
        el("div", { className: "smania-set-text" }, el("span", { className: "smania-set-label" }, "Lane keys"), el("span", { className: "smania-set-desc" }, "Keys for the four lanes, left to right. Esc, Enter, Tab and Space are reserved.")),
        el("div", { className: "smania-keys-row" }, ...bindButtons),
        bindMsg,
        el("div", null, resetKeys),
      ),
    ],
    music: [
      segmented("hoverPreviews", "Hover previews", ctx.hasHoverPreviews ? "Play a short preview clip when hovering a song." : "Hover previews work inside Spotify.", [["off", "Off"], ["paused", "When paused"], ["always", "Always"]]),
      slider("previewVolume", "Preview volume", "Volume of hover previews (separate from Spotify's volume).", 0.01, pct),
      toggle("showLyricsInGame", "Lyrics while playing", "Show time-synced lyrics beside the playfield in Spotify-synced runs."),
    ],
    interface: [
      toggle("uiMenus", "Right-click menus", "Menus on songs, albums, artists, playlists, the queue and charts. Off: the normal browser menu."),
      toggle("uiHoverActions", "Row quick actions", "♡ (Liked Songs) and ⋯ (the song menu) on song rows when you hover them."),
      toggle("uiRowInfo", "Chart info on rows", "Difficulty range and your best grade on songs that have charts."),
      toggle("uiCompactRows", "Compact song rows", "Tighter rows, so more songs fit."),
      toggle("uiMultiSelect", "Select several songs", "Ctrl-click and Shift-click select several songs; their menu then acts on all of them."),
      segmented("uiDoubleClick", "Double-click a song", "What double-clicking a song row does (Enter does the same).", [["mania", "Play in Mania"], ["listen", "Listen in Spotify"], ["none", "Nothing"]]),
      toggle("uiTooltips", "Tooltips", "Hints when hovering song rows and their buttons."),
      toggle("uiDragDrop", "Drag to reorder", "Drag songs to reorder your queue and your own playlists."),
      toggle("uiMenuCopy", "Menu: Copy", "Copy title, Spotify link, Spotify URI and share codes."),
      toggle("uiMenuPlaylists", "Menu: playlists", "Add to playlist, and Rename / Duplicate on playlists."),
      toggle("uiMenuLiked", "Menu: Liked Songs", "Save to / Remove from Liked Songs."),
      toggle("uiMenuArchitect", "Menu: Playlist Architect", "Arrange in Playlist Architect on playlists."),
    ],
    general: [
      toggle("updateCheck", "Check for updates", `Once a day, read the latest version number from the project's GitHub page and show a notice in the sidebar when there is a newer one. Nothing about you is sent. This is version ${APP_VERSION}.`),
      updateTester(),
    ],
  };
  refreshers.forEach((r) => r());

  const sectionEls = SECTIONS.map(({ id, title }) => {
    const reset = el("button", { type: "button", className: "smania-btn is-ghost smania-set-reset" }, "Reset section");
    reset.addEventListener("click", () => commit(resetSettings(s, id)));
    return el("section", { className: "smania-set-section", id: `smania-set-${id}` }, el("header", null, el("h2", { className: "smania-kicker" }, title), reset), ...bodies[id]!);
  });

  const nav = el(
    "nav",
    { className: "smania-set-nav", "aria-label": "Settings sections" },
    ...SECTIONS.map(({ id, title }) => {
      const b = el("button", { type: "button", className: "smania-chip-btn" }, title);
      b.addEventListener("click", () => {
        const sec = c.querySelector<HTMLElement>(`#smania-set-${id}`);
        if (sec) scrollToInContainer(sec);
      });
      return b;
    }),
  );

  const done = el("button", { type: "button", className: "smania-btn is-play" }, "Done");
  done.addEventListener("click", ctx.onDone);
  const resetAll = el("button", { type: "button", className: "smania-btn is-ghost" }, "Reset all settings");
  let armed = false;
  resetAll.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      resetAll.textContent = "Confirm: reset everything";
      resetAll.classList.add("is-danger");
      return;
    }
    armed = false;
    resetAll.textContent = "Reset all settings";
    resetAll.classList.remove("is-danger");
    commit(resetSettings(s));
  });

  const previewHost = el("div", { className: "smania-set-preview" });
  c.append(
    el(
      "div",
      { className: "smania-settings-page" },
      el("div", { className: "smania-set-head" }, el("h1", { className: "smania-detail-title" }, "Settings"), el("div", { className: "smania-detail-row" }, resetAll, done)),
      nav,
      el("div", { className: "smania-set-grid" }, el("div", { className: "smania-set-sections" }, ...sectionEls), previewHost),
      el("p", { className: "smania-set-desc" }, "Settings save automatically on this device."),
    ),
  );
  try {
    preview = mountPreview(previewHost, s);
  } catch (e) {
    previewHost.append(el("p", { className: "smania-set-desc" }, `Preview unavailable: ${e instanceof Error ? e.message : String(e)}`));
  }
  done.focus({ preventScroll: true });
  const offKeys = ctx.keys({ Escape: () => capturing < 0 && ctx.onDone() });
  return () => {
    offKeys();
    window.removeEventListener("keydown", onCapture, true);
    preview?.dispose();
  };
}
