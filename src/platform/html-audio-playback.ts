// PlaybackSource for a local audio file the user chose (standalone or in
// Spotify). The file is played from memory via an object URL; nothing is
// uploaded or stored.

import type { PlaybackEvent, PlaybackSnapshot, PlaybackSource, TrackInfo } from "./playback.ts";

export class HtmlAudioPlayback implements PlaybackSource {
  readonly name = "the audio file";
  private readonly audio = new Audio();
  volume(): number {
    return this.audio.volume;
  }
  setVolume(v: number): void {
    this.audio.volume = Math.min(1, Math.max(0, v));
  }
  private readonly url: string;
  private readonly track: TrackInfo;
  private readonly listeners = new Set<(e: PlaybackEvent) => void>();
  private waiting = false;

  constructor(file: File, track: TrackInfo) {
    this.url = URL.createObjectURL(file);
    this.track = track;
    this.audio.preload = "auto";
    this.audio.src = this.url;
    const state = () => this.emit({ type: "state", playing: !this.audio.paused && !this.audio.ended, buffering: this.waiting });
    this.audio.addEventListener("play", state);
    this.audio.addEventListener("pause", state);
    this.audio.addEventListener("ended", state);
    this.audio.addEventListener("waiting", () => ((this.waiting = true), state()));
    this.audio.addEventListener("playing", () => ((this.waiting = false), state()));
    this.audio.addEventListener("seeked", () => this.emit({ type: "anchor" }));
    this.audio.addEventListener("error", () => this.emit({ type: "availability", available: false, reason: "The audio file could not be played." }));
  }

  snapshot(perfMs = performance.now()): PlaybackSnapshot {
    const ok = !this.audio.error;
    return {
      available: ok,
      reason: ok ? null : "The audio file could not be played.",
      track: this.track,
      playing: !this.audio.paused && !this.audio.ended,
      buffering: this.waiting,
      positionMs: this.audio.currentTime * 1000,
      atPerfMs: perfMs,
    };
  }

  subscribe(listener: (e: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: PlaybackEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  async play(): Promise<void> {
    await this.audio.play();
  }
  async pause(): Promise<void> {
    this.audio.pause();
  }
  async seek(ms: number): Promise<void> {
    this.audio.currentTime = Math.max(0, ms / 1000);
  }
  async prepare(): Promise<boolean> {
    this.audio.pause();
    this.audio.currentTime = 0;
    if (this.audio.readyState >= 2) return !this.audio.error;
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        this.audio.removeEventListener("canplay", yes);
        this.audio.removeEventListener("error", no);
        resolve(ok);
      };
      const yes = () => done(true);
      const no = () => done(false);
      this.audio.addEventListener("canplay", yes);
      this.audio.addEventListener("error", no);
      setTimeout(() => done(this.audio.readyState >= 2), 8000);
    });
  }

  dispose(): void {
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    URL.revokeObjectURL(this.url);
    this.listeners.clear();
  }
}

/** Decodes a user-chosen audio file to mono PCM (downsampled to ≤ 24 kHz to keep analysis fast). */
export async function decodeAudioFile(file: File): Promise<{ samples: Float32Array; sampleRate: number; durationMs: number }> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const ch = buf.numberOfChannels;
    const n = buf.length;
    const factor = buf.sampleRate > 24000 ? Math.floor(buf.sampleRate / 22050) || 1 : 1;
    const out = new Float32Array(Math.floor(n / factor));
    const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      for (let k = 0; k < factor; k++) for (const c of chans) s += c[i * factor + k]!;
      out[i] = s / (factor * ch);
    }
    return { samples: out, sampleRate: buf.sampleRate / factor, durationMs: buf.duration * 1000 };
  } finally {
    void ctx.close();
  }
}
