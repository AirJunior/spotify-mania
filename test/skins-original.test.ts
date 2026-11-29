import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SKIN, SKINS, SKIN_IDS, getSkin } from "../src/render/skins/index.ts";
import type { NoteGeom } from "../src/render/skins/skin.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings/settings.ts";

/** A 2D context stand-in that records drawing calls (no canvas in Node). */
function recorder() {
  const calls: string[] = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(`${key}(${args.map((a) => (typeof a === "number" ? Math.round(a) : typeof a)).join(",")})`);
        return gradient;
      };
    },
    set(target, key: string, v) {
      target[key] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const geom = (lane: number): NoteGeom => ({ lane, cx: 50, cy: 50, w: 80, h: 40, color: "#ff4fa3" });

describe("note skins", () => {
  it("registers unique ids with a valid default", () => {
    assert.equal(new Set(SKIN_IDS).size, SKIN_IDS.length);
    assert.ok(SKIN_IDS.includes(DEFAULT_SKIN));
    for (const id of ["bars", "arrows", "circles", "diamonds", "minimal", "neon"]) assert.ok(SKIN_IDS.includes(id), id);
    assert.equal(getSkin("no-such-skin").id, DEFAULT_SKIN);
  });

  it("every skin draws every element without throwing, and leaves no dash pattern behind", () => {
    for (const sk of SKINS) {
      for (let lane = 0; lane < 4; lane++) {
        const { ctx, calls } = recorder();
        sk.note(ctx, geom(lane));
        sk.receptor(ctx, geom(lane), false);
        sk.receptor(ctx, geom(lane), true);
        for (const p of [0, 0.3, 0.7, 0.99]) {
          sk.hit(ctx, geom(lane), p, "#fff1c9", false);
          sk.hit(ctx, geom(lane), p, "#fff1c9", true);
          sk.miss(ctx, geom(lane), p);
        }
        sk.holdCap(ctx, 50, 10, 30, "#ffb43d");
        sk.chord?.(ctx, 10, 90, 50, "#ffb43d");
        assert.ok(calls.length > 10, `${sk.id} drew too little`);
        const lastDash = calls.filter((c) => c.startsWith("setLineDash")).at(-1);
        assert.ok(!lastDash || lastDash === "setLineDash(object)", `${sk.id} dash`);
      }
      assert.ok(sk.aspect > 0 && sk.aspect <= 1 && sk.maxH > 0 && sk.hitMs > 0, `${sk.id} geometry`);
      assert.ok(sk.hold.width > 0 && sk.hold.width <= 1, `${sk.id} hold width`);
    }
  });

  it("skins are different shapes, not recolours", () => {
    const shapes = new Set(
      SKINS.map((sk) => {
        const { ctx, calls } = recorder();
        sk.note(ctx, geom(0));
        return calls.join(";");
      }),
    );
    assert.equal(shapes.size, SKINS.length);
  });

  it("arrows point a different way in each lane", () => {
    const sk = getSkin("arrows");
    const drawn = new Set(
      [0, 1, 2, 3].map((lane) => {
        const { ctx, calls } = recorder();
        sk.note(ctx, geom(lane));
        return calls.join(";");
      }),
    );
    assert.equal(drawn.size, 4);
  });

  it("the skin setting persists valid ids and falls back for unknown ones", () => {
    assert.equal(DEFAULT_SETTINGS.noteSkin, DEFAULT_SKIN);
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: "neon" }).noteSkin, "neon");
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: "<script>" }).noteSkin, DEFAULT_SKIN);
    assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, noteSkin: 7 }).noteSkin, DEFAULT_SKIN);
  });
});
