// Finds and loads the optional model bundle (smania-ml/). In Spotify it is
// copied next to Spotify's own files from the theme's assets folder by
// `spicetify apply`; in standalone mode it sits next to index.html. When it
// can't be loaded, generation falls back to the built-in analysis.

import type { Models } from "./enhance.ts";

let pending: Promise<Models> | null = null;

/** Where the bundle may be: xpui root (theme assets copied there) or an assets/ subfolder. */
export function mlBases(): string[] {
  const override = (globalThis as { __SMANIA_ML_BASE?: unknown }).__SMANIA_ML_BASE;
  if (typeof override === "string") return [override];
  const here = globalThis.location?.href ?? "http://localhost/";
  return [new URL("smania-ml/", here).href, new URL("assets/smania-ml/", here).href];
}

/** Loads both models once per session. Rejects with a readable reason. */
export function loadModels(): Promise<Models> {
  pending ??= (async () => {
    const errors: string[] = [];
    for (const base of mlBases()) {
      let mod: { createModels: (base: string) => Promise<Models> };
      try {
        // A runtime URL, deliberately not bundled.
        mod = (await import(/* webpackIgnore: true */ base + "ml.mjs")) as typeof mod;
      } catch (e) {
        errors.push(`${base}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      return mod.createModels(base);
    }
    throw new Error(`model files not found (run \`spicetify apply\` after installing). Tried ${errors.join("; ")}`);
  })();
  pending.catch(() => (pending = null));
  return pending;
}
