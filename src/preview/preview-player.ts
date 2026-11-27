// Song previews: on hover in track lists, on selection in the song selector. One shared instance per window (the app bundle and
// the theme script both use it), so two previews can never overlap.
// It never touches Spotify's own playback: previews use a separate <audio>.

import type { PreviewMode } from "../settings/settings.ts";

export interface PreviewEnv {
  /** Resolves a playable preview URL for a track URI, or null if none exists. */
  resolve(trackUri: string): Promise<string | null>;
  /** Whether Spotify is currently playing music. */
  isMusicPlaying(): boolean;
  /** Current user preference, read at the moment a preview would start. */
  settings(): { mode: PreviewMode; volume: number };
}

export type PreviewStatus = "idle" | "waiting" | "resolving" | "playing" | "unavailable" | "error";

const HOVER_DELAY_MS = 380;
const LEAVE_GRACE_MS = 220;
const SELECT_DELAY_MS = 450;
const ACTIVE_CLASS = "smania-previewing";

export class PreviewPlayer {
  status: PreviewStatus = "idle";
  lastDetail = "";
  readonly stats = { started: 0, unavailable: 0, errors: 0 };
  private env: PreviewEnv;
  private readonly audio: HTMLAudioElement;
  private readonly cache = new Map<string, string | null>();
  private currentUri: string | null = null;
  private currentEl: Element | null = null;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;
  private token = 0;

  constructor(env: PreviewEnv) {
    this.env = env;
    this.audio = new Audio();
    this.audio.preload = "none";
    this.audio.addEventListener("ended", () => this.stop());
    this.audio.addEventListener("error", () => {
      if (!this.currentUri) return;
      this.stats.errors++;
      this.status = "error";
      this.lastDetail = "Preview audio failed to load.";
      this.stop("error");
    });
    window.addEventListener("blur", () => this.stop());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.stop();
    });
  }

  /** Later callers may refine the environment (e.g. the app after the theme). */
  setEnv(env: PreviewEnv): void {
    this.env = env;
  }

  /** Pointer entered a row representing `uri`. */
  hover(uri: string, el: Element): void {
    clearTimeout(this.leaveTimer);
    if (uri === this.currentUri) return; // re-entered the same song: keep playing
    clearTimeout(this.startTimer);
    const mode = this.env.settings().mode;
    if (mode === "off") return;
    const token = ++this.token;
    this.status = "waiting";
    this.startTimer = setTimeout(() => void this.start(uri, el, token), HOVER_DELAY_MS);
  }

  /**
   * The song selector's selection changed. Unlike hover there is no "leave":
   * the preview follows the selection until it changes or stop() is called.
   * Waits a little longer than hover so scrolling past songs starts nothing.
   * `uri` null (a song without a Spotify track) stops any preview.
   */
  select(uri: string | null, el: Element | null): void {
    clearTimeout(this.leaveTimer);
    clearTimeout(this.startTimer);
    if (uri && uri === this.currentUri) {
      // Same song, row re-rendered: move the "playing" marker, keep the audio.
      if (el && el !== this.currentEl) {
        this.currentEl?.classList.remove(ACTIVE_CLASS);
        this.currentEl = el;
        el.classList.add(ACTIVE_CLASS);
      }
      return;
    }
    this.stop();
    if (!uri || !el || this.env.settings().mode === "off") return;
    const token = this.token;
    this.status = "waiting";
    this.startTimer = setTimeout(() => void this.start(uri, el, token), SELECT_DELAY_MS);
  }

  /** Pointer left a row; stop after a short grace period. */
  leave(): void {
    clearTimeout(this.startTimer);
    clearTimeout(this.leaveTimer);
    if (this.status === "waiting") this.status = "idle";
    this.leaveTimer = setTimeout(() => this.stop(), LEAVE_GRACE_MS);
  }

  /** Stop immediately (click, navigation, gameplay, track change). */
  stop(status: PreviewStatus = "idle"): void {
    this.token++;
    clearTimeout(this.startTimer);
    clearTimeout(this.leaveTimer);
    if (!this.audio.paused) this.audio.pause();
    if (this.audio.getAttribute("src")) {
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    this.currentEl?.classList.remove(ACTIVE_CLASS);
    this.currentEl = null;
    this.currentUri = null;
    if (this.status !== "unavailable" && this.status !== "error") this.status = status;
    else if (status !== "idle") this.status = status;
  }

  private async start(uri: string, el: Element, token: number): Promise<void> {
    const { mode, volume } = this.env.settings();
    if (mode === "off") return;
    if (mode === "paused" && this.env.isMusicPlaying()) {
      this.status = "idle";
      this.lastDetail = "Skipped: Spotify is playing (previews set to “only while paused”).";
      return;
    }
    this.stop();
    this.token = token; // stop() bumped it; this start is still the latest
    this.status = "resolving";
    let url: string | null;
    try {
      url = this.cache.has(uri) ? this.cache.get(uri)! : await this.env.resolve(uri);
      this.cache.set(uri, url);
    } catch (e) {
      this.cache.set(uri, null);
      url = null;
      this.stats.errors++;
      this.lastDetail = `Resolve failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (token !== this.token || !el.isConnected) return;
    if (!url) {
      this.stats.unavailable++;
      this.status = "unavailable";
      if (!this.lastDetail.startsWith("Resolve failed")) this.lastDetail = "No preview available for this track.";
      return;
    }
    this.audio.src = url;
    this.audio.volume = Math.min(1, Math.max(0, volume));
    try {
      await this.audio.play();
    } catch (e) {
      if (token !== this.token) return;
      this.stats.errors++;
      this.status = "error";
      this.lastDetail = `Playback blocked: ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    if (token !== this.token) return;
    this.currentUri = uri;
    this.currentEl = el;
    el.classList.add(ACTIVE_CLASS);
    this.stats.started++;
    this.status = "playing";
    this.lastDetail = "Playing preview.";
  }
}

const KEY = "__smaniaPreviewPlayer";

/** The window-wide preview player; created on first use. */
export function getPreviewPlayer(env: PreviewEnv): PreviewPlayer {
  const g = globalThis as unknown as Record<string, PreviewPlayer | undefined>;
  const existing = g[KEY];
  if (existing && typeof existing.hover === "function") return existing;
  const p = new PreviewPlayer(env);
  g[KEY] = p;
  return p;
}
