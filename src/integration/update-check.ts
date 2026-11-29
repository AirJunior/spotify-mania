// Update check: at most once a day, reads the version in the project's
// package.json on GitHub (a public file; the request carries no user data) and
// reports when it is newer than this build. Can be turned off in Settings.

import { APP_VERSION, REPO, compareVersions } from "../app/version.ts";

const KEY = "spotify-mania:update-check";
const DAY = 24 * 3600_000;
export const VERSION_URL = `https://raw.githubusercontent.com/${REPO}/main/package.json`;

type Stored = { checkedAt: number; latest: string | null; dismissed?: string };
type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const kv = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
const read = (store: KV | null): Stored => {
  try {
    const s = JSON.parse(store?.getItem(KEY) ?? "null") as Stored | null;
    return s && typeof s.checkedAt === "number" ? s : { checkedAt: 0, latest: null };
  } catch {
    return { checkedAt: 0, latest: null };
  }
};
const write = (store: KV | null, s: Stored) => {
  try {
    store?.setItem(KEY, JSON.stringify(s));
  } catch {
    /* not remembered: checks again next start */
  }
};

/**
 * The newer version available, or null (up to date, skipped, or the check failed).
 * Uses the last result when it is less than a day old.
 */
export async function checkForUpdate(opts: { fetchFn?: typeof fetch; now?: number; store?: KV | null; current?: string; force?: boolean } = {}): Promise<string | null> {
  const store = opts.store === undefined ? kv() : opts.store;
  const now = opts.now ?? Date.now();
  const current = opts.current ?? APP_VERSION;
  const s = read(store);
  let latest = s.latest;
  if (opts.force || !s.checkedAt || now - s.checkedAt >= DAY) {
    try {
      const res = await (opts.fetchFn ?? fetch)(VERSION_URL, { cache: "no-store" });
      if (res.ok) {
        const v = ((await res.json()) as { version?: unknown }).version;
        latest = typeof v === "string" && /^\d+(\.\d+)*$/.test(v) ? v : null;
        write(store, { ...s, checkedAt: now, latest });
      }
    } catch {
      /* offline or blocked: try again next start */
    }
  }
  if (!latest || compareVersions(latest, current) <= 0) return null;
  if (!opts.force && s.dismissed && compareVersions(s.dismissed, latest) >= 0) return null; // "skip this version" (a manual check still reports it)
  return latest;
}

/** The version after this one (for previewing the notice). */
export const nextPatch = (v: string): string => {
  const p = v.split(".").map((x) => parseInt(x, 10) || 0);
  while (p.length < 3) p.push(0);
  p[2]!++;
  return p.join(".");
};

/** Settings asks the sidebar to show the notice (a real result, or a labelled preview). */
export const UPDATE_NOTICE_EVENT = "smania:update-notice";
export type UpdateNoticeDetail = { version: string; preview?: boolean };

/** Don't mention this version (or older) again. */
export function skipVersion(version: string, store: KV | null = kv()): void {
  write(store, { ...read(store), dismissed: version });
}
