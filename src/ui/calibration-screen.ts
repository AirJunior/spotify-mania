// Timing calibration: tap along to measure audio and visual offsets.
//
// Audio test: Web Audio clicks at 120 BPM; taps are compared with when each
// click was scheduled to sound. Visual test: a silent bar falls to a line;
// taps are compared with the moment it reaches the line.
// Both measure THIS device's path. Spotify plays through its own audio
// pipeline, so the results screen also offers "use this run's timing", which
// measures the real path during play.

import { keyLabel } from "../input/keyboard.ts";
import { LIMITS, sanitizeSettings, type Settings } from "../settings/settings.ts";
import { el } from "./dom.ts";

export interface CalibrationContext {
  get(): Settings;
  set(next: Settings): void;
  onDone(): void;
  keys(map: Record<string, (e: KeyboardEvent) => void>): () => void;
}

const BEAT_MS = 500;
const CLICKS = 20;
const IGNORE_FIRST = 4;

export interface TapStats {
  n: number;
  mean: number;
  sd: number;
}

/** Matches taps to the nearest target (±250 ms), drops warm-up taps, returns mean and spread. Pure; tested. */
export function tapStats(taps: number[], targets: number[], ignoreFirst = IGNORE_FIRST): TapStats | null {
  const d: number[] = [];
  taps.forEach((tap, i) => {
    if (i < ignoreFirst) return;
    let best = Infinity;
    for (const t of targets) if (Math.abs(tap - t) < Math.abs(best)) best = tap - t;
    if (Math.abs(best) <= 250) d.push(best);
  });
  if (d.length < 6) return null;
  // Trim the most extreme 10 % on each side (stray taps).
  const sorted = [...d].sort((a, b) => a - b);
  const k = Math.floor(sorted.length * 0.1);
  const core = sorted.slice(k, sorted.length - k);
  const mean = core.reduce((a, v) => a + v, 0) / core.length;
  const sd = Math.sqrt(core.reduce((a, v) => a + (v - mean) ** 2, 0) / core.length);
  return { n: d.length, mean, sd };
}

export function mountCalibration(c: HTMLElement, ctx: CalibrationContext): () => void {
  let s = ctx.get();
  let audio: AudioContext | null = null;
  let running: "audio" | "visual" | null = null;
  let taps: number[] = [];
  let targets: number[] = [];
  let raf = 0;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;

  const keyNames = s.bindings.map(keyLabel).join(" ");
  const audioOut = el("p", { className: "smania-set-desc", role: "status" }, "Not measured yet.");
  const visualOut = el("p", { className: "smania-set-desc", role: "status" }, "Not measured yet.");
  const current = el("p", { className: "smania-set-desc" });
  const canvas = el("canvas", { className: "smania-calib-canvas", width: 360, height: 220 });
  const showCurrent = () => (current.textContent = `Current: audio ${s.audioOffsetMs > 0 ? "+" : ""}${s.audioOffsetMs} ms · visual ${s.visualOffsetMs > 0 ? "+" : ""}${s.visualOffsetMs} ms`);
  showCurrent();

  const apply = (key: "audioOffsetMs" | "visualOffsetMs", value: number) => {
    const [lo, hi] = LIMITS[key];
    s = sanitizeSettings({ ...s, [key]: Math.max(lo, Math.min(hi, Math.round(value))) });
    ctx.set(s);
    showCurrent();
  };

  const finish = (kind: "audio" | "visual") => {
    running = null;
    cancelAnimationFrame(raf);
    drawIdle();
    const st = tapStats(taps, targets);
    const out = kind === "audio" ? audioOut : visualOut;
    if (!st) {
      out.textContent = "Not enough taps landed near the beat. Try again, tapping steadily with the beat.";
      return;
    }
    const key = kind === "audio" ? "audioOffsetMs" : "visualOffsetMs";
    // Taps land late by (latency); the offset compensates that latency on top of the current value.
    const suggested = (kind === "audio" ? s.audioOffsetMs : s.visualOffsetMs) + st.mean;
    const applyBtn = el("button", { type: "button", className: "smania-btn" }, `Apply ${suggested > 0 ? "+" : ""}${Math.round(suggested)} ms`);
    applyBtn.addEventListener("click", () => {
      apply(key, suggested);
      applyBtn.disabled = true;
      applyBtn.textContent = "Applied";
    });
    out.replaceChildren(
      `${st.n} taps · average ${st.mean > 0 ? "+" : ""}${st.mean.toFixed(0)} ms (${st.mean > 0 ? "late" : "early"}) · spread ±${st.sd.toFixed(0)} ms. `,
      st.sd > 45 ? "Your taps varied a lot; repeat the test for a more reliable value. " : "",
      applyBtn,
    );
  };

  const startAudio = async () => {
    if (running) return;
    try {
      audio ??= new AudioContext();
      await audio.resume();
    } catch {
      audioOut.textContent = "Web Audio is not available here, so the audio test can't run. Use the slider instead.";
      return;
    }
    running = "audio";
    taps = [];
    targets = [];
    const latency = ((audio.outputLatency || 0) + (audio.baseLatency || 0)) * 1000;
    const t0 = audio.currentTime + 0.6;
    const perf0 = performance.now() + 600;
    for (let i = 0; i < CLICKS; i++) {
      const when = t0 + (i * BEAT_MS) / 1000;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = i % 4 === 0 ? 1500 : 1000;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.5, when + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      osc.connect(gain).connect(audio.destination);
      osc.start(when);
      osc.stop(when + 0.06);
      // The click reaches the speakers about `latency` after it is scheduled.
      targets.push(perf0 + i * BEAT_MS + latency);
    }
    audioOut.textContent = `Tap ${keyNames} or Space on every click… (${CLICKS} clicks; the first ${IGNORE_FIRST} are warm-up)`;
    stopTimer = setTimeout(() => finish("audio"), 600 + CLICKS * BEAT_MS + 300);
  };

  const ctx2d = canvas.getContext("2d")!;
  const lineY = 170;
  const drawIdle = () => {
    ctx2d.fillStyle = "#0b0918";
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);
    ctx2d.fillStyle = "rgba(255,255,255,0.85)";
    ctx2d.fillRect(40, lineY, canvas.width - 80, 2);
  };
  drawIdle();

  const startVisual = () => {
    if (running) return;
    running = "visual";
    taps = [];
    targets = [];
    const start = performance.now() + 600;
    for (let i = 0; i < CLICKS; i++) targets.push(start + i * BEAT_MS);
    const color = getComputedStyle(c).getPropertyValue("--sm-accent").trim() || "#ffb43d";
    const frame = (now: number) => {
      drawIdle();
      // The bar falls to the line over each beat and rests on it for 40 ms at the target.
      const next = targets.find((t) => t >= now - 40);
      if (next === undefined) return;
      const p = Math.min(1, Math.max(0, 1 - (next - now) / BEAT_MS));
      const y = now >= next ? lineY : lineY - (1 - p) * 150;
      ctx2d.fillStyle = color;
      ctx2d.fillRect(120, y - 14, canvas.width - 240, 14);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    visualOut.textContent = `Tap ${keyNames} or Space exactly when the bar meets the line… (${CLICKS} beats)`;
    stopTimer = setTimeout(() => finish("visual"), 600 + CLICKS * BEAT_MS + 300);
  };

  const onKey = (e: KeyboardEvent) => {
    if (!running || e.repeat) return;
    if (e.code !== "Space" && !s.bindings.includes(e.code)) return;
    e.preventDefault();
    e.stopPropagation();
    taps.push(e.timeStamp);
  };
  window.addEventListener("keydown", onKey, true);

  const audioBtn = el("button", { type: "button", className: "smania-btn is-play" }, "Start audio test");
  audioBtn.addEventListener("click", () => void startAudio());
  const visualBtn = el("button", { type: "button", className: "smania-btn" }, "Start visual test");
  visualBtn.addEventListener("click", startVisual);
  const resetBtn = el("button", { type: "button", className: "smania-btn is-ghost" }, "Reset both to 0");
  resetBtn.addEventListener("click", () => {
    apply("audioOffsetMs", 0);
    apply("visualOffsetMs", 0);
  });
  const done = el("button", { type: "button", className: "smania-btn" }, "Back to settings");
  done.addEventListener("click", ctx.onDone);

  c.append(
    el(
      "div",
      { className: "smania-settings smania-calib" },
      el("h1", { className: "smania-detail-title" }, "Timing calibration"),
      el(
        "div",
        { className: "smania-note" },
        el("p", null, el("b", null, "Audio offset"), " compensates for sound reaching you late: wireless headphones, external DACs or system latency. It shifts both judging and note positions, so notes line up with what you hear."),
        el("p", null, el("b", null, "Visual offset"), " compensates for a slow display (TVs, some monitors). It only moves where notes are drawn; judging is unchanged."),
        el("p", null, "No single value fits every setup: re-run this when you change headphones, speakers or screen. The audio test uses this device's own sound output; Spotify uses its own audio pipeline, so after playing a Spotify-synced song, check the results screen, which can apply the timing measured during that real run."),
      ),
      el("section", { className: "smania-set-section" }, el("header", null, el("h2", { className: "smania-kicker" }, "1 · Audio")), el("p", { className: "smania-set-desc" }, "Listen to the clicks and tap along. Use headphones/speakers you play with."), audioBtn, audioOut),
      el("section", { className: "smania-set-section" }, el("header", null, el("h2", { className: "smania-kicker" }, "2 · Visual")), el("p", { className: "smania-set-desc" }, "No sound: tap when the bar meets the line. Do this after the audio test."), canvas, visualBtn, visualOut),
      current,
      el("div", { className: "smania-detail-row" }, done, resetBtn),
    ),
  );
  const offKeys = ctx.keys({ Escape: () => !running && ctx.onDone() });
  return () => {
    offKeys();
    clearTimeout(stopTimer);
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", onKey, true);
    void audio?.close();
  };
}
