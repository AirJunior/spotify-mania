// Skin registry. To add a skin: write a Skin (see skin.ts) and list it here.
import { arrows } from "./arrows.ts";
import { bars } from "./bars.ts";
import { circles } from "./circles.ts";
import { diamonds } from "./diamonds.ts";
import { minimal } from "./minimal.ts";
import { neon } from "./neon.ts";
import type { Skin } from "./skin.ts";

export type { Skin, NoteGeom, ParticleStyle } from "./skin.ts";

export const SKINS: readonly Skin[] = [bars, arrows, circles, diamonds, minimal, neon];
export const SKIN_IDS = SKINS.map((s) => s.id) as readonly string[];
export const DEFAULT_SKIN = "bars";

export function getSkin(id: string): Skin {
  return SKINS.find((s) => s.id === id) ?? bars;
}
