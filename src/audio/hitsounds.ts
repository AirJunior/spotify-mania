// Hit sounds for skins: short sounds on hits, hold releases, misses and combo
// milestones. Played through the app's own Web Audio context (never Spotify's
// player), with a voice limit so fast streams can't pile up. Built-in sounds
// are synthesised here (no files); imported sounds are decoded from the asset
// store. A sound that can't load is simply silent.

import { getAsset } from "../customize/backgrounds.ts";
import type { BuiltinSound, SoundLook, SoundRef } from "../skins/def.ts";
import { BUILTIN_SOUNDS } from "../skins/def.ts";

const MAX_VOICES = 10;

/** Deterministic samples for a built-in sound (mono, -1..1). Pure, so it can be tested. */
export function synthSound(name: BuiltinSound, rate: number): Float32Array {
  const dur: Record<BuiltinSound, number> = { click: 0.03, tick: 0.02, pop: 0.07, clap: 0.13, kick: 0.16, snare: 0.15, soft: 0.09, chime: 0.45, blip: 0.07, bell: 0.6 };
  const n = Math.max(1, Math.round(dur[name] * rate));
  const out = new Float32Array(n);
  let seed = 12345;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff) - 1;
  const TAU = Math.PI * 2;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const p = i / n;
    let v = 0;
    switch (name) {
      case "click":
        v = (noise() * 0.6 + Math.sin(TAU * 2200 * t) * 0.6) * Math.exp(-t * 180);
        break;
      case "tick":
        v = Math.sin(TAU * 4200 * t) * Math.exp(-t * 300);
        break;
      case "pop": {
        phase += (TAU * (650 - 450 * p)) / rate;
        v = Math.sin(phase) * Math.exp(-t * 55);
        break;
      }
      case "clap": {
        const env = Math.exp(-((t * 1000) % 11) / 3) * (t < 0.033 ? 1 : 0) + (t >= 0.033 ? Math.exp(-(t - 0.033) * 40) : 0);
        v = noise() * env * 0.8;
        break;
      }
      case "kick": {
        phase += (TAU * (150 * Math.exp(-t * 30) + 45)) / rate;
        v = Math.sin(phase) * Math.exp(-t * 22);
        break;
      }
      case "snare":
        v = (noise() * 0.65 + Math.sin(TAU * 190 * t) * 0.45) * Math.exp(-t * 32);
        break;
      case "soft": {
        const a = Math.min(1, t / 0.006);
        v = Math.sin(TAU * 880 * t) * a * Math.exp(-t * 40) * 0.8;
        break;
      }
      case "chime":
        v = (Math.sin(TAU * 1320 * t) * 0.5 + Math.sin(TAU * 1980 * t) * 0.3) * Math.exp(-t * 9);
        break;
      case "blip":
        v = (Math.sin(TAU * 880 * t) > 0 ? 0.45 : -0.45) * (p < 0.85 ? 1 : (1 - p) / 0.15);
        break;
      case "bell":
        v = (Math.sin(TAU * 660 * t) * 0.5 + Math.sin(TAU * 1653 * t) * 0.25 + Math.sin(TAU * 2560 * t) * 0.12) * Math.exp(-t * 6);
        break;
    }
    // 2 ms fade-in and fade-out: no clicks at the edges.
    const edge = Math.min(1, i / (rate * 0.002), (n - i) / (rate * 0.002));
    out[i] = Math.max(-1, Math.min(1, v * edge));
  }
  return out;
}

export interface HitSoundPlayer {
  /** Use these settings (null = silent). Loads what they need. */
  set(s: SoundLook | null): void;
  hit(lane: number): void;
  holdEnd(lane: number): void;
  miss(): void;
  /** Call with the combo after each hit; plays on milestones. */
  combo(n: number): void;
  /** Plays one sound now (Studio previews), ignoring `enabled`. */
  preview(ref: SoundRef, vol?: number): void;
  dispose(): void;
}

export function createHitSounds(): HitSoundPlayer {
  let ac: AudioContext | null = null;
  let master: GainNode | null = null;
  let s: SoundLook | null = null;
  let voices = 0;
  let disposed = false;
  const buffers = new Map<SoundRef, AudioBuffer | null | Promise<void>>();

  const ctx = (): AudioContext | null => {
    if (disposed) return null;
    if (!ac) {
      const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try {
        ac = new AC({ latencyHint: "interactive" });
        master = ac.createGain();
        master.connect(ac.destination);
      } catch {
        return null;
      }
    }
    if (ac.state === "suspended") void ac.resume().catch(() => {});
    return ac;
  };

  const load = (ref: SoundRef) => {
    if (ref === "none" || buffers.has(ref)) return;
    const a = ctx();
    if (!a) return;
    if ((BUILTIN_SOUNDS as readonly string[]).includes(ref)) {
      const data = synthSound(ref as BuiltinSound, a.sampleRate);
      const b = a.createBuffer(1, data.length, a.sampleRate);
      b.getChannelData(0).set(data);
      buffers.set(ref, b);
      return;
    }
    if (ref.startsWith("asset:")) {
      buffers.set(
        ref,
        getAsset(ref.slice(6))
          .then((blob) => (blob ? blob.arrayBuffer() : null))
          .then((ab) => (ab ? a.decodeAudioData(ab) : null))
          .then((b) => void buffers.set(ref, b && b.duration <= 5 ? b : null))
          .catch(() => void buffers.set(ref, null)),
      );
    }
  };

  const play = (ref: SoundRef, vol: number, pitchJitter = true, cfg: SoundLook | null = s) => {
    if (ref === "none" || vol <= 0 || voices >= MAX_VOICES) return;
    const a = ctx();
    if (!a || !master || !cfg) return;
    load(ref);
    const b = buffers.get(ref);
    if (!(b instanceof AudioBuffer)) return; // still loading or missing: silent
    const src = a.createBufferSource();
    src.buffer = b;
    const v = pitchJitter && cfg.variation > 0 ? (Math.random() * 2 - 1) * cfg.variation : 0;
    src.playbackRate.value = Math.max(0.25, cfg.pitch * (1 + v));
    const g = a.createGain();
    g.gain.value = Math.min(1, vol * cfg.volume);
    src.connect(g).connect(master);
    voices++;
    src.onended = () => {
      voices--;
      g.disconnect();
    };
    src.start();
  };

  const active = () => (s && s.enabled ? s : null);
  let lastMilestone = 0;

  return {
    set(next) {
      s = next;
      lastMilestone = 0;
      if (next && next.enabled) [next.hit, ...next.lanes, next.holdEnd, next.miss, next.milestone].forEach(load);
    },
    hit(lane) {
      const x = active();
      if (x) play(x.perLane ? (x.lanes[lane] ?? x.hit) : x.hit, x.vol.hit);
    },
    holdEnd() {
      const x = active();
      if (x) play(x.holdEnd, x.vol.holdEnd);
    },
    miss() {
      const x = active();
      if (x) play(x.miss, x.vol.miss, false);
    },
    combo(n) {
      const x = active();
      if (!x || !x.milestoneEvery) return;
      if (n < lastMilestone) lastMilestone = 0;
      if (n > 0 && n % x.milestoneEvery === 0 && n !== lastMilestone) {
        lastMilestone = n;
        play(x.milestone, x.vol.milestone, false);
      }
    },
    preview(ref, vol = 1) {
      const cfg: SoundLook = s ?? { enabled: true, volume: 0.6, hit: ref, perLane: false, lanes: [ref, ref, ref, ref], holdEnd: "none", miss: "none", milestone: "none", milestoneEvery: 0, pitch: 1, variation: 0, vol: { hit: 1, holdEnd: 1, miss: 1, milestone: 1 } };
      load(ref);
      const b = buffers.get(ref);
      if (b instanceof Promise) void b.then(() => play(ref, vol, false, cfg));
      else play(ref, vol, false, cfg);
    },
    dispose() {
      disposed = true;
      buffers.clear();
      void ac?.close().catch(() => {});
      ac = null;
    },
  };
}
