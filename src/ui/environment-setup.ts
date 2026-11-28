// Wires the music-reactive environment (render/environment.ts) into a screen:
// settings → renderer config, layout from the playfield element, album colour,
// choosing the best available signal, and the fade after the song ends.

import type { RhythmAnalysis } from "../analysis/rhythm.ts";
import type { Chart } from "../core/chart/chart.ts";
import { decodeAudioFile } from "../platform/html-audio-playback.ts";
import { analysisSignal, chartSignal, computeSpectrogram, EnvironmentRenderer, liveSignal, type EnvConfig, type MusicSignal } from "../render/environment.ts";
import type { Settings } from "../settings/settings.ts";
import { playfieldConfig } from "./appearance.ts";

const reducedSystem = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function envConfig(s: Settings): EnvConfig {
  return {
    style: s.effects === "off" ? "off" : s.envStyle,
    intensity: s.envIntensity,
    background: s.envBackground,
    bass: s.envBass,
    rhythm: s.envRhythm,
    particles: s.particles ? s.envParticles : 0,
    overLanes: s.envOverLanes,
    quality: s.envQuality,
    reduced: s.envMotion === "reduced" || s.effects === "reduced" || reducedSystem(),
    accent: playfieldConfig(s).accent,
  };
}

export interface SignalSources {
  chart: Chart;
  /** Spotify track to fetch analysis for. */
  spotifyUri?: string | null;
  spotifyAnalysis?: ((uri: string) => Promise<RhythmAnalysis | null>) | undefined;
  /** The local audio file being played (decoded for live audio). */
  audioFile?: File | null;
}

/**
 * The best signal available, delivered as it becomes ready: the chart's beat
 * grid at once, then Spotify's analysis or the live-audio spectrogram.
 */
export function resolveSignal(src: SignalSources, onSignal: (s: MusicSignal) => void): () => void {
  let cancelled = false;
  const grid = chartSignal(src.chart);
  if (grid) onSignal(grid);
  if (src.audioFile) {
    void decodeAudioFile(src.audioFile)
      .then((pcm) => (cancelled ? null : computeSpectrogram(pcm.samples, pcm.sampleRate)))
      .then((spec) => spec && !cancelled && onSignal(liveSignal(spec, grid)))
      .catch(() => {});
  } else if (src.spotifyUri && src.spotifyAnalysis) {
    void src
      .spotifyAnalysis(src.spotifyUri)
      .then((a) => a && a.energy.values.length && !cancelled && onSignal(analysisSignal(a)))
      .catch(() => {});
  }
  return () => (cancelled = true);
}

export interface Environment {
  readonly renderer: EnvironmentRenderer;
  draw(tMs: number, perf: number, playing: boolean): void;
  /** Song ended: fades out on its own. */
  finish(): void;
  restart(): void;
  update(s: Settings): void;
  dispose(): void;
}

/** Mounts the environment canvas in `root`, behind `stage` (the playfield) and the HUD. */
export function mountEnvironment(root: HTMLElement, stage: HTMLElement, initial: Settings): Environment {
  let settings = initial;
  const renderer = new EnvironmentRenderer(root, envConfig(settings));
  const bg = root.querySelector(":scope > .sm-bg-layer");
  if (bg) bg.after(renderer.canvas);
  let last = "";
  const layout = () => {
    const r = root.getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    const lanes = Math.min(st.width, settings.laneWidth * 4 + settings.laneGap * 3);
    const key = [r.width, r.height, st.left - r.left, st.width, st.top - r.top, st.bottom - r.top, lanes].map(Math.round).join();
    if (key === last) return;
    last = key;
    renderer.layout(r.width, r.height, { x: st.left - r.left + (st.width - lanes) / 2, w: lanes, top: st.top - r.top, bottom: st.bottom - r.top });
  };
  layout();
  // Window resizes, plus a cheap check once a second (two rect reads; nothing happens unless a size changed).
  // No ResizeObserver: alongside the playfield's own it caused "ResizeObserver loop" warnings.
  let pending = 0;
  const schedule = () => {
    if (!pending) pending = requestAnimationFrame(() => ((pending = 0), layout()));
  };
  const sizeTimer = setInterval(layout, 1000);
  window.addEventListener("resize", schedule);
  const settle = setTimeout(layout, 300);
  // Album colour from the shell (art-tint), checked every few seconds.
  const readColour = () => {
    const c = getComputedStyle(root).getPropertyValue("--sm-art-tint").trim();
    renderer.setColour(c || envConfig(settings).accent);
  };
  readColour();
  const colourTimer = setInterval(readColour, 3000);
  let fadeRaf = 0;
  return {
    renderer,
    draw: (t, perf, playing) => renderer.draw(t, perf, playing),
    finish() {
      renderer.finish(performance.now());
      const end = performance.now() + 1600;
      const step = (now: number) => {
        renderer.draw(0, now, false);
        fadeRaf = now < end ? requestAnimationFrame(step) : 0;
      };
      cancelAnimationFrame(fadeRaf);
      fadeRaf = requestAnimationFrame(step);
    },
    restart() {
      cancelAnimationFrame(fadeRaf);
      renderer.restart();
    },
    update(s) {
      settings = s;
      renderer.setConfig(envConfig(s));
      readColour();
      last = "";
      layout();
    },
    dispose() {
      cancelAnimationFrame(fadeRaf);
      clearTimeout(settle);
      clearInterval(colourTimer);
      clearInterval(sizeTimer);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(pending);
      renderer.dispose();
    },
  };
}
