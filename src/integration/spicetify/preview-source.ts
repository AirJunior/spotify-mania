// Preview audio lookup for Spotify tracks. Uses only the short MP3 preview
// clips Spotify publishes for tracks (never the protected full stream).
// Both sources are best-effort: if neither yields a preview, there is none.

import { DEFAULT_SETTINGS, loadSettings } from "../../settings/settings.ts";
import type { PreviewEnv } from "../../preview/preview-player.ts";

/** Pulls the preview clip URL for `uri` out of a trackPreview GraphQL response. */
export function extractPreviewUrl(res: unknown, uri: string): string | null {
  const lookup = (res as { data?: { lookup?: unknown[] } } | null)?.data?.lookup;
  if (!Array.isArray(lookup)) return null;
  for (const entry of lookup) {
    const d = (entry as { data?: Record<string, unknown> } | null)?.data;
    if (!d || d["uri"] !== uri) continue;
    const previews = d["previews"] as Record<string, { items?: { url?: unknown }[] } | undefined> | undefined;
    const url = previews?.["audioPreviewsV2"]?.items?.[0]?.url ?? previews?.["audioPreviews"]?.items?.[0]?.url;
    if (typeof url === "string" && url.startsWith("https://")) return url;
  }
  return null;
}

/** Persisted-query hash of "trackPreview" as shipped in Spotify 1.2.92 (used only if the client hasn't registered it yet). */
const TRACK_PREVIEW_HASH = "fc26ffc7a1a4f93bd4c2d705649f7dba1de34005b3dc2915549847a9959405d8";

type GraphQLApi = { Definitions?: Record<string, unknown>; Request?: (q: unknown, v?: Record<string, unknown>) => Promise<unknown> };

/**
 * The trackPreview query definition. Spotify registers it in a lazily loaded
 * chunk; until then we build one with the same class as the other definitions.
 */
function trackPreviewQuery(gql: GraphQLApi): unknown {
  const defs = gql.Definitions ?? {};
  if (defs["trackPreview"]) return defs["trackPreview"];
  const sample = Object.values(defs).find((d) => d && typeof d === "object" && "name" in (d as object)) as object | undefined;
  const Ctor = sample?.constructor as (new (name: string, op: string, hash: string, value: null) => unknown) | undefined;
  return Ctor ? new Ctor("trackPreview", "query", TRACK_PREVIEW_HASH, null) : null;
}

export let lastPreviewError = "";

export async function resolveSpotifyPreview(trackUri: string): Promise<string | null> {
  if (!/^spotify:track:[0-9A-Za-z]{22}$/.test(trackUri)) return null;
  const gql = (globalThis as { Spicetify?: { GraphQL?: GraphQLApi } }).Spicetify?.GraphQL;
  if (!gql || typeof gql.Request !== "function") {
    lastPreviewError = "Spicetify.GraphQL.Request is not available.";
    return null;
  }
  const query = trackPreviewQuery(gql);
  if (!query) {
    lastPreviewError = "Couldn't build the trackPreview query.";
    return null;
  }
  try {
    const res = await gql.Request(query, { uris: [trackUri] });
    const errors = (res as { errors?: { message?: string }[] } | null)?.errors;
    if (errors?.length) lastPreviewError = errors[0]?.message ?? "GraphQL error";
    return extractPreviewUrl(res, trackUri);
  } catch (e) {
    lastPreviewError = e instanceof Error ? e.message : String(e);
    throw e;
  }
}

/** PreviewEnv for the Spotify client. */
export const spotifyPreviewEnv: PreviewEnv = {
  resolve: resolveSpotifyPreview,
  isMusicPlaying: () => {
    const p = (globalThis as { Spicetify?: { Player?: { isPlaying?: () => boolean } } }).Spicetify?.Player;
    try {
      return typeof p?.isPlaying === "function" ? p.isPlaying() : false;
    } catch {
      return false;
    }
  },
  settings: () => {
    const s = loadSettings();
    return { mode: s.hoverPreviews ?? DEFAULT_SETTINGS.hoverPreviews, volume: s.previewVolume };
  },
};

/** Stops previews on track change, when music starts (paused mode) and on navigation. Once per window. */
export function wireSpotifyPreviewStops(player: { stop(): void }): void {
  const g = globalThis as unknown as Record<string, boolean | undefined>;
  if (g["__smaniaPreviewStopsWired"]) return;
  g["__smaniaPreviewStopsWired"] = true;
  const S = (globalThis as { Spicetify?: typeof Spicetify }).Spicetify;
  S?.Player?.addEventListener?.("songchange", () => player.stop());
  S?.Player?.addEventListener?.("onplaypause", () => {
    if (spotifyPreviewEnv.isMusicPlaying() && spotifyPreviewEnv.settings().mode === "paused") player.stop();
  });
  const history = (S?.Platform as { History?: { listen?: (fn: () => void) => unknown } } | undefined)?.History;
  if (typeof history?.listen === "function") history.listen(() => player.stop());
}
