// Bridges the look (customize/look.ts) and gameplay settings to the screens
// and the renderer. One place, so the game, the studio preview and
// calibration look the same.

import { getSkinDef, isSkinDefId } from "../skins/store.ts";
import { applyLookCss, fontStack, getLook, resolvedHex } from "../customize/look.ts";
import { DEFAULT_PLAYFIELD, type PlayfieldConfig } from "../render/playfield.ts";
import { keyLabel } from "../input/keyboard.ts";
import type { Settings } from "../settings/settings.ts";

/** Primary accent as seen in gameplay (screen overrides included). */
export function accentOf(_s?: Settings): string {
  return resolvedHex(getLook(), "gameplay").accent.slice(0, 7);
}

/** Lane colours (lanes 1–4) as seen in gameplay. */
export function laneColors(_s?: Settings): string[] {
  const c = resolvedHex(getLook(), "gameplay");
  return [c.lane1, c.lane2, c.lane3, c.lane4].map((x) => x.slice(0, 7));
}

/** Writes the look stylesheet and the settings-driven variables on the app root. */
export function applyAppearance(root: HTMLElement, s: Settings): void {
  applyLookCss();
  root.style.setProperty("--sm-bg-intensity", String(s.backgroundIntensity));
  root.style.setProperty("--sm-ui-scale", String(s.uiScale));
}

/** Renderer configuration for these settings and the current look. */
export function playfieldConfig(s: Settings): PlayfieldConfig {
  const look = getLook();
  const def = isSkinDefId(s.noteSkin) ? getSkinDef(s.noteSkin) : null;
  const c = resolvedHex(look, "gameplay");
  const type = look.screens.gameplay && !look.screens.gameplay.inherit ? { ...look.global.type, ...look.screens.gameplay.type } : look.global.type;
  const rgb = (h: string) => h.slice(0, 7);
  return {
    ...DEFAULT_PLAYFIELD,
    laneWidth: s.laneWidth,
    laneGap: s.laneGap,
    judgeLineOffset: s.hitLine,
    heightRatio: s.heightRatio,
    scrollSpeed: s.scrollSpeed,
    effects: s.effects,
    laneBackgrounds: s.laneBackgrounds,
    showOffset: s.showOffset,
    visualOffsetMs: s.visualOffsetMs,
    noteScale: s.noteScale,
    laneOpacity: s.laneOpacity,
    holdStyle: s.holdStyle,
    skin: s.noteSkin,
    skinDef: def,
    glow: s.glow,
    hitEffects: s.hitEffects,
    particles: s.particles,
    showJudgement: s.showJudgement,
    showCombo: s.showCombo,
    judgementScale: s.judgementScale,
    judgementY: s.judgementY,
    comboY: s.comboY,
    judgementX: s.judgementX,
    comboX: s.comboX,
    beatPulse: s.beatPulse,
    laneColors: def?.colors.mode === "custom" ? def.colors.lanes.slice() : [c.lane1, c.lane2, c.lane3, c.lane4].map(rgb),
    accent: rgb(c.accent),
    judgementColors: def?.colors.judge ? { ...def.colors.judge } : { perfect: rgb(c.perfect), great: rgb(c.great), good: rgb(c.good), miss: rgb(c.miss) },
    judgeLineColor: c.judgeLine,
    fontPlay: fontStack(type.play),
    playWeight: type.playWeight,
    keyLabels: s.bindings.map(keyLabel),
  };
}
