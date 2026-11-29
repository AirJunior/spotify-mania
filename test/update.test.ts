// Update check: version source of truth, comparison, once-a-day caching, skipping, offline.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_VERSION, compareVersions } from "../src/app/version.ts";
import { checkForUpdate, nextPatch, skipVersion, VERSION_URL } from "../src/integration/update-check.ts";

const memStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const server = (version: string) => {
  const calls: string[] = [];
  const fn = (async (u: string) => (calls.push(u), { ok: true, status: 200, json: async () => ({ version }) })) as unknown as typeof fetch;
  return { fn, calls };
};

describe("update check", () => {
  it("the app's version is package.json's", () => {
    assert.equal(APP_VERSION, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  });

  it("compares versions numerically", () => {
    assert.equal(compareVersions("0.10.0", "0.9.3"), 1);
    assert.equal(compareVersions("1.0", "1.0.0"), 0);
    assert.equal(compareVersions("v0.2.0", "0.2.1"), -1);
  });

  it("reports a newer version, checks at most once a day, and respects 'skip'", async () => {
    const store = memStore();
    const s = server("0.3.0");
    assert.equal(await checkForUpdate({ fetchFn: s.fn, now: 1000, store, current: "0.2.0" }), "0.3.0");
    assert.equal(s.calls[0], VERSION_URL);
    assert.equal(await checkForUpdate({ fetchFn: s.fn, now: 5000, store, current: "0.2.0" }), "0.3.0", "remembered");
    assert.equal(s.calls.length, 1, "no second request within a day");
    skipVersion("0.3.0", store);
    assert.equal(await checkForUpdate({ fetchFn: s.fn, now: 6000, store, current: "0.2.0" }), null);
    const s2 = server("0.4.0");
    assert.equal(await checkForUpdate({ fetchFn: s2.fn, now: 1000 + 25 * 3600_000, store, current: "0.2.0" }), "0.4.0", "a later version shows again");
  });

  it("Check now refetches within the day and ignores a skipped version; preview uses the next patch", async () => {
    const store = memStore();
    const s = server("0.3.0");
    await checkForUpdate({ fetchFn: s.fn, now: 1000, store, current: "0.2.0" });
    skipVersion("0.3.0", store);
    assert.equal(await checkForUpdate({ fetchFn: s.fn, now: 2000, store, current: "0.2.0", force: true }), "0.3.0");
    assert.equal(s.calls.length, 2);
    assert.equal(nextPatch("0.3.0"), "0.3.1");
    assert.equal(nextPatch("1.2"), "1.2.1");
  });

  it("same or older version, bad data or offline: nothing to show, no error", async () => {
    assert.equal(await checkForUpdate({ fetchFn: server("0.2.0").fn, now: 1, store: memStore(), current: "0.2.0" }), null);
    assert.equal(await checkForUpdate({ fetchFn: server("0.1.0").fn, now: 1, store: memStore(), current: "0.2.0" }), null);
    assert.equal(await checkForUpdate({ fetchFn: server("latest!").fn, now: 1, store: memStore(), current: "0.2.0" }), null);
    const offline = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    assert.equal(await checkForUpdate({ fetchFn: offline, now: 1, store: memStore(), current: "0.2.0" }), null);
  });
});
