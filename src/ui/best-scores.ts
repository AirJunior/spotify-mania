// Personal best score per chart (local only), for the in-game "New best" cue.
const KEY = "spotify-mania:best-scores";

function read(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function bestScore(chartId: string | undefined): number {
  if (!chartId) return 0;
  const v = read()[chartId];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Records a finished run's score; returns true when it is a new best. */
export function recordScore(chartId: string | undefined, score: number): boolean {
  if (!chartId || !(score > bestScore(chartId))) return false;
  const all = read();
  all[chartId] = score;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* not persisted */
  }
  return true;
}
