// spotify!mania startup screen, run by the theme script at Spotify launch or
// reload (never on in-app navigation). While it shows, Spotify's own UI is
// hidden (html.smania-booting, see theme user.css), not merely covered.
//
// Every status line reflects a real check; it leaves when the interface has
// actually rendered (after a short intro), on click or key press, or after
// MAX_MS no matter what. A timer set before anything else guarantees the
// hidden UI is always revealed again.

import { getSkin } from "../render/skins/index.ts";
import { SETTINGS_KEY, loadSettings, type Settings } from "../settings/settings.ts";
import { loadLook, resolvedHex } from "../customize/look.ts";

const MAX_MS = 9000;
const EXIT_MS = 800;
type StepState = "wait" | "ok" | "warn";
interface Step {
  key: string;
  label: string;
  state: StepState;
  value: string;
}

type SpicetifyLike = { Player?: { data?: { item?: { name?: string; metadata?: { title?: string } } } }; Platform?: object };
const spicetify = () => (window as { Spicetify?: SpicetifyLike }).Spicetify;

/** The visible interface: shell rail plus a rendered page or game screen. */
function interfaceReady(): boolean {
  if (!document.querySelector(".sm-shell .sm-rail")) return false;
  return !!document.querySelector(".sm-shell .sm-page > *, .sm-shell .sm-apphost .smania-screen > *");
}

function span(className: string, text = "", style = ""): HTMLElement {
  const e = document.createElement("span");
  e.className = className;
  if (text) e.textContent = text;
  if (style) e.setAttribute("style", style);
  return e;
}

/** Kinetic wordmark: letters drop in, the "!" slams down, its note lands. */
function logo(): HTMLElement {
  const h = document.createElement("h1");
  h.className = "smb-logo";
  h.setAttribute("aria-label", "spotify!mania");
  const a = span("smb-a");
  [..."spotify"].forEach((ch, i) => a.append(span("smb-ch", ch, `--i:${i}`)));
  const bang = span("smb-bang");
  bang.append(span("smb-note"));
  const b = span("smb-b");
  [..."mania"].forEach((ch, i) => b.append(span("smb-ch", ch, `--i:${i}`)));
  h.append(a, bang, b);
  return h;
}

/** Four lanes; notes (in the player's skin shape and lane colours) hit the receptors in a short pattern. */
function lanes(colors: readonly string[]): HTMLElement {
  const wrap = span("smb-lanes");
  // [lane, hit time s] — a staircase, then two chords.
  const pattern: [number, number][] = [[0, 0.9], [1, 1.05], [2, 1.2], [3, 1.35], [0, 1.6], [3, 1.6], [1, 1.78], [2, 1.78]];
  for (let l = 0; l < 4; l++) {
    const lane = span("smb-lane", "", `--c:${colors[l] ?? "#ffb43d"};--l:${l}`);
    for (const [pl, hit] of pattern) if (pl === l) lane.append(span("smb-n", "", `--hit:${hit}s`));
    const rec = span("smb-rec");
    for (const [pl, hit] of pattern) if (pl === l) rec.append(span("smb-flash", "", `--hit:${hit}s`));
    lane.append(rec);
    wrap.append(lane);
  }
  return wrap;
}

export function startBootScreen(): void {
  const root = document.documentElement;
  let settings: Settings | null = null;
  let stored = false;
  try {
    stored = localStorage.getItem(SETTINGS_KEY) !== null;
    settings = loadSettings();
  } catch {
    settings = null;
  }
  if (settings?.bootScreen === "off") return;

  // Failsafe first: whatever happens below, Spotify is never left hidden.
  let done = false;
  const failsafe = setTimeout(() => finish("timeout"), MAX_MS);
  root.classList.add("smania-booting");

  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const quick = reduced || settings?.bootScreen === "quick";
  const minMs = quick ? 500 : 2300;
  const started = performance.now();
  // Colours from the look (its startup-screen layer, which inherits the global theme).
  let hex: ReturnType<typeof resolvedHex> | null = null;
  try {
    hex = resolvedHex(loadLook(), "boot");
  } catch {
    hex = null;
  }
  const rgb = (h: string | undefined, d: string) => (h ? h.slice(0, 7) : d);
  const colors = [rgb(hex?.lane1, "#ffb43d"), rgb(hex?.lane2, "#ff4fa3"), rgb(hex?.lane3, "#ff4fa3"), rgb(hex?.lane4, "#ffb43d")];
  const accent = rgb(hex?.accent, "#ffb43d");
  const skin = getSkin(settings?.noteSkin ?? "bars");

  const steps: Step[] = [
    { key: "spicetify", label: "Spotify client", state: "wait", value: "" },
    { key: "settings", label: "Settings", state: settings ? "ok" : "warn", value: settings ? (stored ? "Loaded" : "Defaults") : "Unreadable, using defaults" },
    { key: "skin", label: "Note skin", state: "ok", value: skin.name },
    { key: "playback", label: "Playback", state: "wait", value: "" },
    { key: "ui", label: "Interface", state: "wait", value: "" },
  ];

  let el: HTMLElement | null = null;
  const rows = new Map<string, HTMLElement>();
  let count: HTMLElement | null = null;
  let poll: ReturnType<typeof setInterval> | undefined;

  const render = () => {
    for (const s of steps) {
      const r = rows.get(s.key);
      if (!r) continue;
      r.dataset["state"] = s.state;
      const v = r.querySelector(".smb-val")!;
      if (v.textContent !== s.value) v.textContent = s.value;
    }
    if (count) count.textContent = `${steps.filter((s) => s.state !== "wait").length} / ${steps.length}`;
  };
  const set = (key: string, state: StepState, value: string) => {
    const s = steps.find((x) => x.key === key)!;
    s.state = state;
    s.value = value;
  };

  const check = () => {
    const S = spicetify();
    if (S?.Player && S.Platform) set("spicetify", "ok", "Ready");
    if (S?.Player) {
      const item = S.Player.data?.item;
      set("playback", "ok", item ? (item.name ?? item.metadata?.title ?? "Track loaded") : "Idle");
    }
    if (interfaceReady()) set("ui", "ok", "Ready");
    render();
    if (steps.find((s) => s.key === "ui")!.state === "ok" && performance.now() - started >= minMs) finish("ready");
  };

  const skip = () => finish("skip");

  function finish(why: "ready" | "skip" | "timeout"): void {
    if (done) return;
    done = true;
    clearTimeout(failsafe);
    clearInterval(poll);
    window.removeEventListener("pointerdown", skip, true);
    window.removeEventListener("keydown", skip, true);
    if (why === "timeout" && steps.find((s) => s.key === "ui")!.state !== "ok") {
      set("ui", "warn", "Still loading, continuing anyway");
      render();
    }
    // Reveal Spotify underneath, then wipe the lanes away.
    root.classList.remove("smania-booting");
    if (!el) return;
    el.classList.add("is-out");
    const node = el;
    setTimeout(() => node.remove(), quick ? 350 : EXIT_MS);
  }

  const build = () => {
    if (done) return;
    el = document.createElement("div");
    el.className = `smania-boot is-skin-${skin.id}${quick ? " is-quick" : ""}`;
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", "spotify!mania is starting");
    el.style.setProperty("--smb-accent", accent);
    el.style.setProperty("--smb-accent-2", rgb(hex?.accent2, "#ff4fa3"));
    el.style.setProperty("--smb-bg", rgb(hex?.bg, "#0d0a1c"));
    const cols = span("smb-cols");
    for (let i = 0; i < 4; i++) cols.append(span("smb-col", "", `--k:${i}`));
    const list = document.createElement("ul");
    list.className = "smb-steps";
    for (const s of steps) {
      const li = document.createElement("li");
      li.append(span("smb-dot"), span("smb-label", s.label), span("smb-val"));
      rows.set(s.key, li);
      list.append(li);
    }
    count = span("smb-count");
    el.append(
      cols,
      span("smb-amb"),
      lanes(colors),
      span("smb-center"),
    );
    el.lastElementChild!.append(logo(), list, count, span("smb-hint", "Click or press any key to skip"));
    document.body.append(el);
    window.addEventListener("pointerdown", skip, true);
    window.addEventListener("keydown", skip, true);
    check();
    poll = setInterval(check, 100);
  };

  if (document.body) build();
  else document.addEventListener("DOMContentLoaded", build, { once: true });
}
