// Durable copy of everything spotify!mania keeps in localStorage.
//
// Spotify's own client code can wipe localStorage (its bundle calls
// localStorage.clear() in a storage helper), which took every setting, skin,
// preset and best score with it. IndexedDB isn't touched by that, so a copy of
// our keys is kept there and put back on start when localStorage comes up
// empty. Caches (lyrics, analysis…) are left out: they refill by themselves.

const DB = "spotify-mania-durable";
const STORE = "kv";
const RECORD = "backup";
const PREFIX = "spotify-mania:";
/** Keys that are only caches (rebuilt on demand), not worth backing up. */
const SKIP = /cache|summaries|track-summary|analysis|update-check/i;
/** The key whose absence means "localStorage was wiped". */
const SENTINEL = "spotify-mania:settings";

type Snapshot = Record<string, string>;

/** Our keys in a storage (minus caches). Pure, so it can be tested. */
export function snapshotOf(storage: Pick<Storage, "length" | "key" | "getItem">): Snapshot {
  const out: Snapshot = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !k.startsWith(PREFIX) || SKIP.test(k)) continue;
    const v = storage.getItem(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

/** What to put back: only when the sentinel is gone, and never over keys that exist. Pure. */
export function restorePlan(current: Snapshot, backup: Snapshot | null): Snapshot {
  if (!backup || current[SENTINEL] !== undefined || backup[SENTINEL] === undefined) return {};
  const out: Snapshot = {};
  for (const [k, v] of Object.entries(backup)) if (current[k] === undefined) out[k] = v;
  return out;
}

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readBackup(): Promise<Snapshot | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(RECORD);
      req.onsuccess = () => resolve(req.result && typeof req.result === "object" ? (req.result as Snapshot) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeBackup(s: Snapshot): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(s, RECORD);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

let restored = 0;
/** Number of keys put back on this start (0 = nothing was missing). */
export const restoredCount = () => restored;

/**
 * Call before anything reads settings: puts our keys back if localStorage was
 * wiped, then keeps the copy up to date (every few seconds when something
 * changed, and when the window is hidden or closed). Never throws.
 */
export function startDurableStorage(): Promise<void> {
  // Shared by the theme script and the app (separate bundles, one window): start once.
  const g = globalThis as { __smDurable?: Promise<void> };
  return (g.__smDurable ??= start());
}

async function start(): Promise<void> {
  let ls: Storage | null = null;
  try {
    ls = globalThis.localStorage ?? null;
  } catch {
    ls = null;
  }
  if (!ls) return;
  const store = ls;
  try {
    // Never hold the app up: if IndexedDB doesn't answer quickly, start without the restore.
    const backup = await Promise.race([readBackup(), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
    const plan = restorePlan(snapshotOf(store), backup);
    for (const [k, v] of Object.entries(plan)) store.setItem(k, v);
    restored = Object.keys(plan).length;
  } catch {
    /* keep going with what's there */
  }
  let last = "";
  const save = () => {
    try {
      const snap = snapshotOf(store);
      if (snap[SENTINEL] === undefined) return; // never overwrite a good copy with an empty one
      const text = JSON.stringify(snap);
      if (text === last) return;
      last = text;
      void writeBackup(snap);
    } catch {
      /* try again next time */
    }
  };
  save();
  const timer = setInterval(save, 5000);
  const onHide = () => document.visibilityState === "hidden" && save();
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", save);
  void timer;
}
