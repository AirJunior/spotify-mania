// Music-reactive client UI, driven by Spotify's audio-analysis METADATA (beat
// times and a loudness envelope) matched against the playback position. No
// audio is read. Idea adapted from Spicetify Mirage (MIT, Passimoritz), which
// drives its theme the same way; this is an independent, much smaller
// implementation that reuses the analysis the chart generator already maps.
//
// Cost control: runs only while music plays, the window is visible, no game
// is running, Beat pulse is on and motion is allowed. Each frame it writes two
// custom properties on a handful of elements (logo, player bar, background
// layers), never on a large subtree, and the CSS only changes transform /
// opacity (compositor work). Tracks without analysis stay static.

import type { RhythmAnalysis } from "../analysis/rhythm.ts";
import type { Chart } from "../core/chart/chart.ts";
import { positionAt, type PlaybackSource } from "../platform/playback.ts";
import { loadSettings } from "../settings/settings.ts";

const CACHE = 8;
const RETRY_MS = [3000, 8000, 20000];
const TARGETS = ".sm-logo, .sm-pb, .sm-lyrics-bg, .smania-bg, .sm-bg-layer.is-reactive, .sm-ly.is-mode-beat";

/** What the pulse needs: beat times (ms) and a 0..1 loudness envelope. RhythmAnalysis fits. */
export interface PulseData {
  beats: number[];
  energy: { hopMs: number; values: number[] };
}

/**
 * Fallback when Spotify has no analysis: the beat grid of a stored chart for
 * that track (its BPM points and offset), with note density as "loudness".
 * Only charts whose tempo is trustworthy qualify (authored/built-in, or
 * generated with confidence >= 0.6), the same rule as the in-game beat pulse.
 */
export function pulseFromChart(chart: Chart): PulseData | null {
  const an = chart.meta.generator?.analysis;
  if (an && an.bpmConfidence < 0.6) return null;
  const pts = (chart.timing.bpm ?? []).filter((p) => Number.isFinite(p.t) && p.bpm > 0).sort((a, b) => a.t - b.t);
  if (!pts.length) return null;
  const off = chart.timing.offsetMs ?? 0;
  const end = chart.meta.durationMs;
  const beats: number[] = [];
  pts.forEach((p, i) => {
    const step = 60000 / p.bpm;
    const stop = pts[i + 1]?.t ?? end;
    for (let t = p.t; t < stop && beats.length < 20000; t += step) beats.push(t + off);
  });
  if (beats.length <= 8) return null;
  const hopMs = 250;
  const values = new Array<number>(Math.ceil(end / hopMs) + 1).fill(0);
  for (const n of chart.notes) {
    const k = Math.floor((n.t + off) / hopMs);
    for (let j = Math.max(0, k - 2); j <= k + 2 && j < values.length; j++) values[j]! += 1;
  }
  const max = Math.max(1, ...values);
  return { beats, energy: { hopMs, values: values.map((v) => v / max) } };
}

export function mountMusicPulse(
  shell: HTMLElement,
  source: PlaybackSource,
  analyse?: (uri: string) => Promise<RhythmAnalysis | null>,
  estimate?: (uri: string) => Promise<PulseData | null>,
): () => void {
  if (!analyse) return () => {};
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cache = new Map<string, PulseData | null>();
  let uri: string | null = null;
  let data: PulseData | null = null;
  let raf = 0;
  let targets: HTMLElement[] = [];
  let logo: HTMLElement | null = null;
  let cursor = 0;
  let lastBeat = -1;
  let energy = 0;
  let lastWrite = 0;
  let enabled = true;

  const remember = (key: string, value: PulseData | null) => {
    cache.set(key, value);
    if (cache.size > CACHE) cache.delete(cache.keys().next().value!);
  };

  const load = (next: string | null) => {
    if (next === uri) return;
    uri = next;
    data = null;
    cursor = 0;
    lastBeat = -1;
    if (!next?.startsWith("spotify:track:")) return;
    if (cache.has(next)) {
      data = cache.get(next) ?? null;
      return;
    }
    // Spotify sometimes fails only temporarily: retry a few times while the song
    // is still playing; then fall back to a beat grid from a stored chart, if any.
    const attempt = (k: number) => {
      analyse(next)
        .catch(() => null)
        .then(async (a) => {
          if (uri !== next) return;
          if (a && a.beats.length > 8) {
            remember(next, a);
            data = a;
          } else if (k < RETRY_MS.length) {
            setTimeout(() => uri === next && attempt(k + 1), RETRY_MS[k]);
          } else {
            const est = estimate ? await estimate(next).catch(() => null) : null;
            remember(next, est);
            if (uri === next) data = est;
          }
        });
    };
    attempt(0);
  };

  const findTargets = () => {
    targets = [...shell.querySelectorAll<HTMLElement>(TARGETS)];
    logo = shell.querySelector<HTMLElement>(".sm-logo");
  };

  const clear = () => {
    for (const t of targets) {
      t.classList.remove("is-live");
      t.style.removeProperty("--sm-beat");
      t.style.removeProperty("--sm-energy");
    }
    logo?.removeAttribute("data-beat");
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (!data || now - lastWrite < 33) return; // ~30 updates per second is plenty
    lastWrite = now;
    const t = positionAt(source.snapshot(now), now);
    const beats = data.beats;
    if (cursor > 0 && beats[cursor]! > t) cursor = 0; // seeked back
    while (cursor + 1 < beats.length && beats[cursor + 1]! <= t) cursor++;
    const since = t - beats[cursor]!;
    const beat = since >= 0 ? Math.max(0, 1 - since / 200) : 0;
    const e = data.energy.values[Math.floor(t / data.energy.hopMs)] ?? 0;
    energy += (e - energy) * 0.25;
    const b = beat.toFixed(2);
    const en = energy.toFixed(2);
    for (const el of targets) {
      el.style.setProperty("--sm-beat", b);
      el.style.setProperty("--sm-energy", en);
    }
    if (logo && cursor !== lastBeat && since >= 0) {
      lastBeat = cursor;
      logo.dataset["beat"] = String(cursor % 4);
    }
  };

  /** Starts or stops the loop to match the current conditions (cheap; runs on events and twice a second). */
  const update = () => {
    const snap = source.snapshot();
    load(snap.track?.uri ?? null);
    const run = enabled && !reduced && !!data && snap.playing && !document.hidden && !shell.classList.contains("is-playing");
    findTargets();
    if (run) {
      for (const t of targets) t.classList.add("is-live");
      if (!raf) raf = requestAnimationFrame(frame);
    } else {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clear();
    }
  };

  const readSetting = () => {
    try {
      const s = loadSettings();
      enabled = s.beatPulse && s.effects !== "off";
    } catch {
      enabled = true;
    }
  };

  readSetting();
  const unsub = source.subscribe(() => update());
  const timer = setInterval(update, 500);
  const settingsTimer = setInterval(readSetting, 2000);
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    unsub();
    clearInterval(timer);
    clearInterval(settingsTimer);
    document.removeEventListener("visibilitychange", update);
    uri = null; // pending retries see the change and stop
    if (raf) cancelAnimationFrame(raf);
    clear();
  };
}
