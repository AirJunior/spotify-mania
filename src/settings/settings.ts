// User settings: schema (versioned), defaults, sanitising, migrations and
// persistence. Every value read from storage goes through sanitizeSettings, so
// corrupt or outdated data can never reach the game.

import { emptySelection, sanitizeSelection, type ModSelection } from "../core/mods/registry.ts";
import { DEFAULT_WINDOWS, validateWindows, type JudgementWindows } from "../core/judgement/judgement.ts";
import { DEFAULT_SKIN, SKIN_IDS } from "../render/skins/index.ts";
import { DEFAULT_STYLE, STYLE_IDS, defaultCustom, sanitizeStyle, type LyricStyle, type StyleId } from "../lyrics/styles.ts";

export type EffectsLevel = "full" | "reduced" | "off";
/** off · only while Spotify is paused · always (plays over music). */
export type PreviewMode = "off" | "paused" | "always";
export type HoldStyle = "solid" | "outline" | "striped";
export type ThemeName = "marquee" | "midnight" | "contrast";
export type LaneStyle = "theme" | "accent" | "rainbow";

export interface Settings {
  // Gameplay
  scrollSpeed: number;
  windows: JudgementWindows;
  /** ms; positive = audio reaches you late (output latency). Shifts judging and notes. */
  audioOffsetMs: number;
  /** ms; positive = display lags. Draws notes ahead without changing judging. */
  visualOffsetMs: number;
  countdownMs: number;
  /** Countdown after un-pausing, to get your bearings (0 = resume at once). */
  resumeCountdownMs: number;
  practiceRate: number;
  /** Style used when generating charts (balanced, rhythm, melodic, technical, flow). */
  chartStyle: "balanced" | "rhythm" | "melodic" | "technical" | "flow";
  /** Mods for normal runs, and separately for practice (see core/mods). */
  mods: ModSelection;
  practiceMods: ModSelection;
  /** Playlist marathon: difficulty, number of songs (0 = all) and order. */
  marathonDifficulty: "Beginner" | "Easy" | "Normal" | "Hard" | "Expert";
  marathonLength: number;
  marathonShuffle: boolean;
  // Playfield
  laneWidth: number;
  /** Gap between lanes (px). */
  laneGap: number;
  /** Hit line height from the bottom of the playfield (fraction). */
  hitLine: number;
  /** Horizontal playfield position: -1 left … 0 centre … 1 right. */
  playfieldX: number;
  /** Size of the score and song panels beside the playfield. */
  hudScale: number;
  /** Size of the in-game now-playing panel (artwork, title, lyrics). */
  nowPlayingScale: number;
  heightRatio: number;
  laneOpacity: number;
  noteScale: number;
  holdStyle: HoldStyle;
  /** Note skin id (render/skins). Visual only. */
  noteSkin: string;
  laneBackgrounds: boolean;
  // Effects & HUD
  effects: EffectsLevel;
  hitEffects: boolean;
  particles: boolean;
  glow: number;
  /** Ghost rival: which recorded run to race, how it's drawn, and the score comparison in the HUD. */
  ghostSource: "off" | "pb" | "last";
  ghostMarks: "marks" | "receptor" | "none";
  ghostOpacity: number;
  ghostCompare: boolean;
  /** Music-reactive environment behind the playfield (render/environment.ts). */
  envStyle: "off" | "glow" | "spectrum" | "horizon" | "aurora";
  envIntensity: number;
  envBackground: number;
  envBass: number;
  envRhythm: number;
  envParticles: number;
  envOverLanes: number;
  envQuality: "low" | "balanced" | "high";
  /** Reduced: no movement, only gentle brightness changes (also when the system asks for reduced motion). */
  envMotion: "full" | "reduced";
  showJudgement: boolean;
  showOffset: boolean;
  showCombo: boolean;
  showScore: boolean;
  /** Live scoreboard beside the playfield: your score against your personal best (and the ghost). */
  showScoreboard: boolean;
  showAccuracy: boolean;
  judgementScale: number;
  /** Judgement / combo text height in the playfield (0 = top, 1 = bottom). */
  judgementY: number;
  comboY: number;
  /** Horizontal position: -1 left of the playfield, 0 centred, 1 right of it. */
  judgementX: number;
  comboX: number;
  /** Score panel placement beside the playfield. */
  scoreSide: "right" | "left";
  scoreAlign: "top" | "middle" | "bottom";
  /** Subtle judgement-line pulse on the chart's beat (needs chart BPM). */
  beatPulse: boolean;
  // Appearance
  theme: ThemeName;
  /** Startup screen when Spotify launches in spotify!mania mode. */
  bootScreen: "full" | "quick" | "off";
  /** Faint background glows take a colour from the playing song's cover. */
  albumTint: boolean;
  /** "" = the theme's own accent. Otherwise #rrggbb. */
  accent: string;
  laneStyle: LaneStyle;
  backgroundIntensity: number;
  uiScale: number;
  // Controls
  /** KeyboardEvent.code per lane. */
  bindings: string[];
  // Music
  hoverPreviews: PreviewMode;
  previewVolume: number;
  /** Time-synced lyrics (LRCLIB) beside the playfield during Spotify-synced runs. */
  showLyricsInGame: boolean;
  // Lyrics page
  /** Lyric style (typography, layout and motion; see lyrics/styles.ts). */
  lyricsStyle: StyleId;
  /** Your own style (used when lyricsStyle is "custom"). */
  lyricsCustom: LyricStyle;
  /** Page layout: everything, focus on the current line, immersive (no interface), or with the visualiser. */
  lyricsLayout: "full" | "focus" | "immersive" | "visualiser";
  /** Show translations / romanisation / background vocals when the source has them. */
  lyricsTranslation: boolean;
  /** Preferred translation language ("" = the first one the source has). */
  lyricsLang: string;
  lyricsRoman: boolean;
  lyricsBgVocals: boolean;
  /** Shifts lyrics timing (ms; positive = lyrics later). */
  lyricsOffsetMs: number;
  /** Backdrop effects: artwork light, particles and beat reaction. */
  lyricsEffects: "full" | "reduced" | "off";
  /** Small lyrics panel above the player bar while listening. */
  lyricsPlayer: boolean;
  lyricsSize: number;
  lyricsBlur: number;
  lyricsDim: number;
  /** Animation intensity (0 = still). */
  lyricsMotion: number;
  lyricsScroll: "smooth" | "instant";
  /** Seconds after manual scrolling before following again (0 = until you press "Back to current line"). */
  lyricsResume: number;
  lyricsHighlight: "accent" | "album" | "custom";
  lyricsColor: string;
  lyricsInactive: number;
  lyricsArtwork: boolean;
  lyricsFullscreen: boolean;
  /** Check GitHub once a day for a newer version (notice in the sidebar). */
  updateCheck: boolean;
  /** Interface enhancements (song lists, menus, queue, playlists). */
  uiMenus: boolean;
  uiHoverActions: boolean;
  uiRowInfo: boolean;
  uiCompactRows: boolean;
  uiMultiSelect: boolean;
  uiDoubleClick: "mania" | "listen" | "none";
  uiTooltips: boolean;
  uiDragDrop: boolean;
  /** Optional menu items. */
  uiMenuCopy: boolean;
  uiMenuPlaylists: boolean;
  uiMenuLiked: boolean;
  uiMenuArchitect: boolean;
  /** Enabled lyrics providers in priority order. */
  lyricsProviders: ("amll" | "spotify" | "lrclib")[];
}

export const SETTINGS_VERSION = 2;
export const PRACTICE_RATES = [0.5, 0.75, 1] as const;
export const DEFAULT_BINDINGS = ["KeyD", "KeyF", "KeyJ", "KeyK"] as const;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  scrollSpeed: 1.3,
  windows: { ...DEFAULT_WINDOWS },
  audioOffsetMs: 0,
  visualOffsetMs: 0,
  countdownMs: 3000,
  resumeCountdownMs: 2000,
  practiceRate: 0.75,
  chartStyle: "balanced",
  mods: emptySelection(),
  practiceMods: emptySelection(),
  marathonDifficulty: "Normal",
  marathonLength: 10,
  marathonShuffle: false,
  laneWidth: 92,
  laneGap: 0,
  hitLine: 0.14,
  playfieldX: 0,
  hudScale: 1,
  nowPlayingScale: 1,
  heightRatio: 1,
  laneOpacity: 0.92,
  noteScale: 1,
  holdStyle: "solid",
  noteSkin: DEFAULT_SKIN,
  laneBackgrounds: true,
  effects: "full",
  hitEffects: true,
  particles: true,
  glow: 0.6,
  envStyle: "glow",
  ghostSource: "pb",
  ghostMarks: "marks",
  ghostOpacity: 0.45,
  ghostCompare: true,
  envIntensity: 0.6,
  envBackground: 0.7,
  envBass: 0.7,
  envRhythm: 0.6,
  envParticles: 0.3,
  envOverLanes: 0.15,
  envQuality: "balanced",
  envMotion: "full",
  showJudgement: true,
  showOffset: true,
  showCombo: true,
  showScore: true,
  showScoreboard: true,
  showAccuracy: true,
  judgementScale: 1,
  judgementY: 0.47,
  comboY: 0.34,
  judgementX: 0,
  comboX: 0,
  scoreSide: "right",
  scoreAlign: "bottom",
  beatPulse: true,
  bootScreen: "full",
  albumTint: true,
  theme: "marquee",
  accent: "",
  laneStyle: "theme",
  backgroundIntensity: 0.6,
  uiScale: 1,
  bindings: [...DEFAULT_BINDINGS],
  hoverPreviews: "always",
  previewVolume: 0.5,
  showLyricsInGame: true,
  lyricsStyle: DEFAULT_STYLE,
  lyricsCustom: defaultCustom(),
  lyricsLayout: "full",
  lyricsTranslation: true,
  lyricsLang: "",
  lyricsRoman: false,
  lyricsBgVocals: true,
  lyricsOffsetMs: 0,
  lyricsEffects: "full",
  lyricsPlayer: true,
  lyricsSize: 1,
  lyricsBlur: 70,
  lyricsDim: 0.55,
  lyricsMotion: 1,
  lyricsScroll: "smooth",
  lyricsResume: 5,
  lyricsHighlight: "accent",
  lyricsColor: "#ffb43d",
  lyricsInactive: 0.35,
  lyricsArtwork: true,
  updateCheck: true,
  uiMenus: true,
  uiHoverActions: true,
  uiRowInfo: true,
  uiCompactRows: false,
  uiMultiSelect: true,
  uiDoubleClick: "mania",
  uiTooltips: true,
  uiDragDrop: true,
  uiMenuCopy: true,
  uiMenuPlaylists: true,
  uiMenuLiked: true,
  uiMenuArchitect: true,
  lyricsFullscreen: true,
  lyricsProviders: ["amll", "spotify", "lrclib"] as ("amll" | "spotify" | "lrclib")[],
});

/** Numeric ranges (also used by the settings UI). */
export const LIMITS = {
  scrollSpeed: [0.6, 3],
  laneWidth: [56, 150],
  heightRatio: [0.5, 1],
  previewVolume: [0, 1],
  audioOffsetMs: [-300, 300],
  visualOffsetMs: [-200, 200],
  countdownMs: [0, 5000],
  resumeCountdownMs: [0, 3000],
  laneOpacity: [0.2, 1],
  noteScale: [0.6, 1.8],
  glow: [0, 1],
  envIntensity: [0, 1],
  ghostOpacity: [0.1, 1],
  envBackground: [0, 1],
  envBass: [0, 1],
  envRhythm: [0, 1],
  envParticles: [0, 1],
  envOverLanes: [0, 0.6],
  laneGap: [0, 24],
  hitLine: [0.06, 0.4],
  playfieldX: [-1, 1],
  hudScale: [0.7, 1.4],
  nowPlayingScale: [0.6, 1.8],
  judgementY: [0.15, 0.85],
  comboY: [0.1, 0.85],
  judgementX: [-1, 1],
  comboX: [-1, 1],
  judgementScale: [0.6, 1.6],
  lyricsSize: [0.7, 1.6],
  lyricsBlur: [0, 120],
  lyricsDim: [0, 0.95],
  lyricsMotion: [0, 1],
  lyricsResume: [0, 15],
  lyricsOffsetMs: [-3000, 3000],
  lyricsInactive: [0.1, 0.8],
  backgroundIntensity: [0, 1],
  uiScale: [0.8, 1.3],
} as const;

/** Settings grouped for per-category reset. */
export const CATEGORIES: Record<string, (keyof Settings)[]> = {
  gameplay: ["scrollSpeed", "windows", "countdownMs", "resumeCountdownMs", "practiceRate", "chartStyle", "mods", "practiceMods", "marathonDifficulty", "marathonLength", "marathonShuffle"],
  timing: ["audioOffsetMs", "visualOffsetMs"],
  playfield: ["laneGap", "hitLine", "playfieldX", "hudScale", "nowPlayingScale", "laneWidth", "heightRatio", "laneOpacity", "noteScale", "noteSkin", "holdStyle", "laneBackgrounds"],
  effects: ["effects", "hitEffects", "particles", "glow", "showJudgement", "showOffset", "showCombo", "showScore", "showAccuracy", "judgementScale", "judgementY", "comboY", "judgementX", "comboX", "scoreSide", "scoreAlign", "showScoreboard", "beatPulse", "ghostSource", "ghostMarks", "ghostOpacity", "ghostCompare"],
  environment: ["envStyle", "envIntensity", "envBackground", "envBass", "envRhythm", "envParticles", "envOverLanes", "envQuality", "envMotion"],
  appearance: ["bootScreen", "albumTint", "theme", "accent", "laneStyle", "backgroundIntensity", "uiScale"],
  controls: ["bindings"],
  music: ["hoverPreviews", "previewVolume", "showLyricsInGame"],
  general: ["updateCheck"],
  interface: ["uiMenus", "uiHoverActions", "uiRowInfo", "uiCompactRows", "uiMultiSelect", "uiDoubleClick", "uiTooltips", "uiDragDrop", "uiMenuCopy", "uiMenuPlaylists", "uiMenuLiked", "uiMenuArchitect"],
  lyrics: ["lyricsStyle", "lyricsCustom", "lyricsLayout", "lyricsTranslation", "lyricsLang", "lyricsRoman", "lyricsBgVocals", "lyricsOffsetMs", "lyricsEffects", "lyricsPlayer", "lyricsSize", "lyricsBlur", "lyricsDim", "lyricsMotion", "lyricsScroll", "lyricsResume", "lyricsHighlight", "lyricsColor", "lyricsInactive", "lyricsArtwork", "lyricsFullscreen", "lyricsProviders"],
};

/** Keys that cannot be lane bindings (they drive menus/pause). */
export const RESERVED_KEYS = new Set(["Escape", "Enter", "NumpadEnter", "Tab", "Space"]);

export function validBindings(b: unknown): b is string[] {
  return (
    Array.isArray(b) &&
    b.length === 4 &&
    b.every((k) => typeof k === "string" && /^[A-Za-z0-9]+$/.test(k) && !RESERVED_KEYS.has(k)) &&
    new Set(b).size === 4
  );
}

/** Lanes whose binding is used more than once (for conflict highlighting). */
export function duplicateLanes(b: readonly string[]): number[] {
  return b.map((k, i) => (b.indexOf(k) !== i || b.lastIndexOf(k) !== i ? i : -1)).filter((i) => i >= 0);
}

const clamp = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/** Turns anything (e.g. parsed storage) into valid Settings. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const d = DEFAULT_SETTINGS;
  const w = r.windows as JudgementWindows | undefined;
  return {
    scrollSpeed: clamp(r.scrollSpeed, LIMITS.scrollSpeed, d.scrollSpeed),
    windows: w && typeof w === "object" && validateWindows(w).length === 0 ? { ...w } : { ...d.windows },
    audioOffsetMs: Math.round(clamp(r.audioOffsetMs, LIMITS.audioOffsetMs, d.audioOffsetMs)),
    visualOffsetMs: Math.round(clamp(r.visualOffsetMs, LIMITS.visualOffsetMs, d.visualOffsetMs)),
    countdownMs: Math.round(clamp(r.countdownMs, LIMITS.countdownMs, d.countdownMs)),
    resumeCountdownMs: Math.round(clamp(r.resumeCountdownMs, LIMITS.resumeCountdownMs, d.resumeCountdownMs)),
    practiceRate: (PRACTICE_RATES as readonly unknown[]).includes(r.practiceRate) ? (r.practiceRate as number) : d.practiceRate,
    laneWidth: clamp(r.laneWidth, LIMITS.laneWidth, d.laneWidth),
    laneGap: clamp(r.laneGap, LIMITS.laneGap, d.laneGap),
    hitLine: clamp(r.hitLine, LIMITS.hitLine, d.hitLine),
    playfieldX: clamp(r.playfieldX, LIMITS.playfieldX, d.playfieldX),
    hudScale: clamp(r.hudScale, LIMITS.hudScale, d.hudScale),
    nowPlayingScale: clamp(r.nowPlayingScale, LIMITS.nowPlayingScale, d.nowPlayingScale),
    heightRatio: clamp(r.heightRatio, LIMITS.heightRatio, d.heightRatio),
    laneOpacity: clamp(r.laneOpacity, LIMITS.laneOpacity, d.laneOpacity),
    noteScale: clamp(r.noteScale, LIMITS.noteScale, d.noteScale),
    noteSkin: typeof r.noteSkin === "string" && (SKIN_IDS.includes(r.noteSkin) || /^[pu]:[a-z0-9-]{1,40}$/i.test(r.noteSkin)) ? r.noteSkin : d.noteSkin,
    holdStyle: oneOf(r.holdStyle, ["solid", "outline", "striped"] as const, d.holdStyle),
    laneBackgrounds: bool(r.laneBackgrounds, d.laneBackgrounds),
    effects: oneOf(r.effects, ["full", "reduced", "off"] as const, d.effects),
    hitEffects: bool(r.hitEffects, d.hitEffects),
    particles: bool(r.particles, d.particles),
    glow: clamp(r.glow, LIMITS.glow, d.glow),
    ghostSource: oneOf(r.ghostSource, ["off", "pb", "last"] as const, d.ghostSource),
    ghostMarks: oneOf(r.ghostMarks, ["marks", "receptor", "none"] as const, d.ghostMarks),
    ghostOpacity: clamp(r.ghostOpacity, LIMITS.ghostOpacity, d.ghostOpacity),
    ghostCompare: bool(r.ghostCompare, d.ghostCompare),
    envStyle: oneOf(r.envStyle, ["off", "glow", "spectrum", "horizon", "aurora"] as const, d.envStyle),
    envIntensity: clamp(r.envIntensity, LIMITS.envIntensity, d.envIntensity),
    envBackground: clamp(r.envBackground, LIMITS.envBackground, d.envBackground),
    envBass: clamp(r.envBass, LIMITS.envBass, d.envBass),
    envRhythm: clamp(r.envRhythm, LIMITS.envRhythm, d.envRhythm),
    envParticles: clamp(r.envParticles, LIMITS.envParticles, d.envParticles),
    envOverLanes: clamp(r.envOverLanes, LIMITS.envOverLanes, d.envOverLanes),
    envQuality: oneOf(r.envQuality, ["low", "balanced", "high"] as const, d.envQuality),
    envMotion: oneOf(r.envMotion, ["full", "reduced"] as const, d.envMotion),
    showJudgement: bool(r.showJudgement, d.showJudgement),
    showOffset: bool(r.showOffset, d.showOffset),
    showCombo: bool(r.showCombo, d.showCombo),
    showScore: bool(r.showScore, d.showScore),
    showScoreboard: bool(r.showScoreboard, d.showScoreboard),
    showAccuracy: bool(r.showAccuracy, d.showAccuracy),
    judgementScale: clamp(r.judgementScale, LIMITS.judgementScale, d.judgementScale),
    judgementY: clamp(r.judgementY, LIMITS.judgementY, d.judgementY),
    comboY: clamp(r.comboY, LIMITS.comboY, d.comboY),
    judgementX: clamp(r.judgementX, LIMITS.judgementX, d.judgementX),
    comboX: clamp(r.comboX, LIMITS.comboX, d.comboX),
    scoreSide: oneOf(r.scoreSide, ["right", "left"] as const, d.scoreSide),
    scoreAlign: oneOf(r.scoreAlign, ["top", "middle", "bottom"] as const, d.scoreAlign),
    beatPulse: bool(r.beatPulse, d.beatPulse),
    albumTint: bool(r.albumTint, d.albumTint),
    bootScreen: oneOf(r.bootScreen, ["full", "quick", "off"] as const, d.bootScreen),
    theme: oneOf(r.theme, ["marquee", "midnight", "contrast"] as const, d.theme),
    accent: typeof r.accent === "string" && /^(#[0-9a-fA-F]{6})?$/.test(r.accent) ? r.accent.toLowerCase() : d.accent,
    laneStyle: oneOf(r.laneStyle, ["theme", "accent", "rainbow"] as const, d.laneStyle),
    backgroundIntensity: clamp(r.backgroundIntensity, LIMITS.backgroundIntensity, d.backgroundIntensity),
    uiScale: clamp(r.uiScale, LIMITS.uiScale, d.uiScale),
    bindings: validBindings(r.bindings) ? [...r.bindings] : [...d.bindings],
    hoverPreviews: oneOf(r.hoverPreviews, ["off", "paused", "always"] as const, d.hoverPreviews),
    previewVolume: clamp(r.previewVolume, LIMITS.previewVolume, d.previewVolume),
    showLyricsInGame: bool(r.showLyricsInGame, d.showLyricsInGame),
    mods: sanitizeSelection(r.mods),
    practiceMods: sanitizeSelection(r.practiceMods),
    marathonDifficulty: oneOf(r.marathonDifficulty, ["Beginner", "Easy", "Normal", "Hard", "Expert"] as const, d.marathonDifficulty),
    marathonLength: [0, 5, 10, 20].includes(r.marathonLength as number) ? (r.marathonLength as number) : d.marathonLength,
    marathonShuffle: bool(r.marathonShuffle, d.marathonShuffle),
    chartStyle: oneOf(r.chartStyle, ["balanced", "rhythm", "melodic", "technical", "flow"] as const, d.chartStyle),
    // Before the remaster: lyricsMode (classic / karaoke / cinema / minimal / beat) maps onto a style and layout.
    lyricsStyle: oneOf(r.lyricsStyle, STYLE_IDS, ({ classic: "karaoke", karaoke: "karaoke", cinema: "cinematic", minimal: "minimal", beat: "neon" } as Record<string, StyleId>)[String((r as Record<string, unknown>)["lyricsMode"])] ?? d.lyricsStyle),
    lyricsCustom: sanitizeStyle(r.lyricsCustom, d.lyricsCustom),
    lyricsLayout: oneOf(r.lyricsLayout, ["full", "focus", "immersive", "visualiser"] as const, ({ cinema: "immersive", beat: "visualiser" } as Record<string, Settings["lyricsLayout"]>)[String((r as Record<string, unknown>)["lyricsMode"])] ?? d.lyricsLayout),
    lyricsTranslation: bool(r.lyricsTranslation, d.lyricsTranslation),
    lyricsLang: typeof r.lyricsLang === "string" && /^[a-z]{0,3}(-[a-z0-9]{1,8})?$/i.test(r.lyricsLang) ? r.lyricsLang : d.lyricsLang,
    lyricsRoman: bool(r.lyricsRoman, d.lyricsRoman),
    lyricsBgVocals: bool(r.lyricsBgVocals, d.lyricsBgVocals),
    lyricsOffsetMs: Math.round(clamp(r.lyricsOffsetMs, LIMITS.lyricsOffsetMs, d.lyricsOffsetMs) / 10) * 10,
    lyricsEffects: oneOf(r.lyricsEffects, ["full", "reduced", "off"] as const, d.lyricsEffects),
    lyricsPlayer: bool(r.lyricsPlayer, d.lyricsPlayer),
    lyricsSize: clamp(r.lyricsSize, LIMITS.lyricsSize, d.lyricsSize),
    lyricsBlur: clamp(r.lyricsBlur, LIMITS.lyricsBlur, d.lyricsBlur),
    lyricsDim: clamp(r.lyricsDim, LIMITS.lyricsDim, d.lyricsDim),
    lyricsMotion: clamp(r.lyricsMotion, LIMITS.lyricsMotion, d.lyricsMotion),
    lyricsScroll: oneOf(r.lyricsScroll, ["smooth", "instant"] as const, d.lyricsScroll),
    lyricsResume: Math.round(clamp(r.lyricsResume, LIMITS.lyricsResume, d.lyricsResume)),
    lyricsHighlight: oneOf(r.lyricsHighlight, ["accent", "album", "custom"] as const, d.lyricsHighlight),
    lyricsColor: typeof r.lyricsColor === "string" && /^#[0-9a-fA-F]{6}$/.test(r.lyricsColor) ? r.lyricsColor.toLowerCase() : d.lyricsColor,
    lyricsInactive: clamp(r.lyricsInactive, LIMITS.lyricsInactive, d.lyricsInactive),
    lyricsArtwork: bool(r.lyricsArtwork, d.lyricsArtwork),
    lyricsFullscreen: bool(r.lyricsFullscreen, d.lyricsFullscreen),
    lyricsProviders: providers(r.lyricsProviders, d.lyricsProviders),
    updateCheck: bool(r.updateCheck, d.updateCheck),
    uiMenus: bool(r.uiMenus, d.uiMenus),
    uiHoverActions: bool(r.uiHoverActions, d.uiHoverActions),
    uiRowInfo: bool(r.uiRowInfo, d.uiRowInfo),
    uiCompactRows: bool(r.uiCompactRows, d.uiCompactRows),
    uiMultiSelect: bool(r.uiMultiSelect, d.uiMultiSelect),
    uiDoubleClick: oneOf(r.uiDoubleClick, ["mania", "listen", "none"] as const, d.uiDoubleClick),
    uiTooltips: bool(r.uiTooltips, d.uiTooltips),
    uiDragDrop: bool(r.uiDragDrop, d.uiDragDrop),
    uiMenuCopy: bool(r.uiMenuCopy, d.uiMenuCopy),
    uiMenuPlaylists: bool(r.uiMenuPlaylists, d.uiMenuPlaylists),
    uiMenuLiked: bool(r.uiMenuLiked, d.uiMenuLiked),
    uiMenuArchitect: bool(r.uiMenuArchitect, d.uiMenuArchitect),
  };
}

/** Valid provider list; the old default (before word-timed AMLL lyrics existed) upgrades to the new one. */
function providers(v: unknown, d: readonly ("amll" | "spotify" | "lrclib")[]): ("amll" | "spotify" | "lrclib")[] {
  if (!Array.isArray(v)) return [...d];
  const list = [...new Set(v.filter((p): p is "amll" | "spotify" | "lrclib" => p === "amll" || p === "spotify" || p === "lrclib"))];
  return list.join() === "spotify,lrclib" ? [...d] : list;
}

/** Restores one category (or everything) to defaults. */
export function resetSettings(s: Settings, category?: keyof typeof CATEGORIES): Settings {
  if (!category) return sanitizeSettings(null);
  const next: Record<string, unknown> = { ...s };
  for (const k of CATEGORIES[category] ?? []) next[k] = structuredClone((DEFAULT_SETTINGS as Record<string, unknown>)[k]);
  return sanitizeSettings(next);
}

// ---------- Persistence ----------

export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove?(key: string): void;
}

export const SETTINGS_KEY = "spotify-mania:settings";
const LEGACY_V1_KEY = "spotify-mania:settings:v1";

/**
 * Migrations from stored version N to N+1. Add one function per new version;
 * sanitizeSettings fills any field a migration doesn't mention.
 */
const MIGRATIONS: Record<number, (s: Record<string, unknown>) => Record<string, unknown>> = {
  // v1 → v2: new fields get defaults (via sanitize); nothing renamed.
  1: (s) => ({ ...s }),
};

/** Stored envelope → current Settings (migrating older versions). Exported for tests. */
export function migrateStored(envelope: unknown): Settings {
  if (!envelope || typeof envelope !== "object") return sanitizeSettings(null);
  const e = envelope as { version?: unknown; settings?: unknown };
  let version = typeof e.version === "number" ? e.version : 1;
  let data = (e.settings && typeof e.settings === "object" ? e.settings : envelope) as Record<string, unknown>;
  if (version > SETTINGS_VERSION) return sanitizeSettings(data); // from a newer build: keep what we understand
  while (version < SETTINGS_VERSION) {
    const step = MIGRATIONS[version];
    if (step) data = step(data);
    version++;
  }
  return sanitizeSettings(data);
}

/** localStorage, failing soft (private mode, quota, blocked storage). */
export const browserStore: KeyValueStore = {
  get: (k) => {
    try {
      return globalThis.localStorage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      globalThis.localStorage?.setItem(k, v);
    } catch {
      /* not persisted */
    }
  },
  remove: (k) => {
    try {
      globalThis.localStorage?.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

export function loadSettings(store: KeyValueStore = browserStore): Settings {
  const parse = (text: string | null) => {
    if (!text) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null; // corrupt: fall back to defaults
    }
  };
  const current = parse(store.get(SETTINGS_KEY));
  if (current !== undefined) return migrateStored(current);
  const legacy = parse(store.get(LEGACY_V1_KEY));
  if (legacy !== undefined) {
    const s = migrateStored({ version: 1, settings: legacy });
    saveSettings(s, store);
    store.remove?.(LEGACY_V1_KEY);
    return s;
  }
  return sanitizeSettings(null);
}

export function saveSettings(s: Settings, store: KeyValueStore = browserStore): void {
  store.set(SETTINGS_KEY, JSON.stringify({ version: SETTINGS_VERSION, settings: s }));
}

// ---------- Shared live settings ----------
// One in-memory copy for the whole window, so screens that save different
// settings (game app, lyrics page, studio) never overwrite each other.

let live: Settings | null = null;
const listeners = new Set<(s: Settings) => void>();

/** Forget the in-memory copy (after stored settings were restored from the durable backup). */
export function reloadSettings(): void {
  live = null;
}

export function getSettings(store?: KeyValueStore): Settings {
  return (live ??= loadSettings(store));
}

export function putSettings(next: Settings, store?: KeyValueStore): Settings {
  live = sanitizeSettings(next);
  saveSettings(live, store);
  for (const fn of listeners) fn(live);
  return live;
}

/** Merges a patch into the live settings and saves it. */
export function patchSettings(patch: Partial<Settings>, store?: KeyValueStore): Settings {
  return putSettings({ ...getSettings(store), ...patch }, store);
}

export function onSettings(fn: (s: Settings) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
