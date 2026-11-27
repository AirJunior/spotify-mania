// Loads the built Custom App bundle as Spicetify does (a classic script that
// declares a global `render`) and checks the mount contract. Needs `npm run build`.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { runInNewContext } from "node:vm";

const bundlePath = new URL("../dist/spotify-mania/index.js", import.meta.url);
const manifestPath = new URL("../dist/spotify-mania/manifest.json", import.meta.url);

describe("built custom app", () => {
  it("exists (run `npm run build` first)", () => {
    assert.ok(existsSync(bundlePath), "dist/spotify-mania/index.js missing");
    assert.ok(existsSync(manifestPath), "dist/spotify-mania/manifest.json missing");
  });

  it("defines a global render() that returns a React element", () => {
    const calls: unknown[][] = [];
    const React = { createElement: (...args: unknown[]) => (calls.push(args), { $$element: args }) };
    const context: Record<string, unknown> = { Spicetify: { React } };
    // `const render` at script top level is a global lexical binding; expose it.
    runInNewContext(readFileSync(bundlePath, "utf8") + "\n;globalThis.__render = render;", context);
    const render = context["__render"];
    assert.equal(typeof render, "function");
    const element = (render as () => unknown)();
    assert.ok(element);
    assert.equal(calls.length, 1);
    assert.equal(typeof calls[0]?.[0], "function", "render should create an element of the app shell component");
  });

  it("has a valid manifest", () => {
    const m = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    assert.equal(m["name"], "Spotify Mania");
    assert.match(String(m["icon"]), /^<svg/);
    assert.match(String(m["active-icon"]), /^<svg/);
  });
});
