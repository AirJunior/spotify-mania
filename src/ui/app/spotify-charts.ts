// Generating charts for Spotify songs, and rebuilding shared ones from a code.
// Used by song select, the marathon and share-code import.

import { GENERATOR, generateChartSet, type ChartStyle } from "../../analysis/chart-generator.ts";
import { decodeShareCode, notesFingerprint } from "../../charts/share-code.ts";
import type { Chart } from "../../core/chart/chart.ts";
import type { AppContext } from "./context.ts";

export interface SongMeta {
  uri: string;
  title: string;
  artists: string;
  album: string;
}

/** Generates and saves the full chart set for a Spotify song (replacing its generated charts). Throws with a readable message. */
export async function generateForTrack(ctx: AppContext, t: SongMeta, opts: { style: ChartStyle; variation: number }): Promise<Chart[]> {
  if (!ctx.opts.spotifyAnalysis) throw new Error("Charts can only be generated for Spotify songs inside Spotify.");
  const a = await ctx.opts.spotifyAnalysis(t.uri);
  if (!a) throw new Error("Spotify has no audio analysis for this track, so charts can't be generated for it.");
  const set = generateChartSet(a, { trackId: t.uri, title: t.title, artist: t.artists, album: t.album, source: "spotify-analysis" }, opts);
  await ctx.chartLib.save(set);
  await ctx.refreshCharts();
  return set;
}

/** Title/artist/album for a track: from saved charts, lists seen this session, or Spotify. */
async function songMeta(ctx: AppContext, uri: string): Promise<SongMeta> {
  const rec = ctx.chartRecords.find((r) => r.chart.meta.trackId === uri);
  if (rec) return { uri, title: rec.chart.meta.title, artists: rec.chart.meta.artist, album: rec.chart.meta.album ?? "" };
  for (const list of ctx.sel.trackCache.values()) {
    const e = list.find((x) => x.trackUri === uri);
    if (e) return { uri, title: e.title, artists: e.artists, album: e.album };
  }
  const t = await ctx.opts.library?.track?.(uri);
  if (t) return { uri, title: t.title, artists: t.artists, album: t.album };
  return { uri, title: `Spotify track ${uri.slice(-22)}`, artists: "Unknown artist", album: "" };
}

export interface ImportResult {
  chart: Chart;
  identical: boolean;
  message: string;
}

/** Rebuilds the chart a share code describes and saves it (with its whole set). Throws with a readable message. */
export async function importShareCode(ctx: AppContext, code: string): Promise<ImportResult> {
  const info = decodeShareCode(code);
  if (typeof info === "string") throw new Error(info);
  await ctx.refreshCharts();
  const meta = await songMeta(ctx, info.trackUri);
  const set = await generateForTrack(ctx, meta, { style: info.style, variation: info.variation });
  const chart = set.find((c) => c.meta.difficulty === info.difficulty) ?? set[0]!;
  const identical = notesFingerprint(chart) === info.fingerprint;
  const message = identical
    ? `Imported “${meta.title}” (${info.difficulty}): identical to the shared chart.`
    : info.generator !== GENERATOR.version
      ? `Imported “${meta.title}” (${info.difficulty}), but the code was made with generator v${info.generator} and you have v${GENERATOR.version}, so the notes differ from the shared chart.`
      : `Imported “${meta.title}” (${info.difficulty}), but it doesn't match the shared chart exactly (Spotify's analysis for this track may have changed).`;
  return { chart, identical, message };
}

/** Copies text; resolves false when the clipboard isn't available. */
export async function copyText(text: string): Promise<boolean> {
  try {
    // writeText can wait forever for a permission that is never granted: give up after a moment.
    return await Promise.race([navigator.clipboard.writeText(text).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 1200))]);
  } catch {
    return false;
  }
}
