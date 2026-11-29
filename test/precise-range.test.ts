import { it as test } from "node:test";
import assert from "node:assert/strict";
import { isPercent, snapRange } from "../src/ui/precise-range.ts";

test("snapRange snaps to the step grid without float noise and clamps", () => {
  assert.equal(snapRange(0.30000000000000004, 0, 1, 0.01), 0.3);
  assert.equal(snapRange(0.537, 0, 1, 0.01), 0.54);
  assert.equal(snapRange(1.4, 0, 1, 0.01), 1);
  assert.equal(snapRange(-3, -200, 200, 5), -5);
  assert.equal(snapRange(1.234, 1.1, 2.5, 0.05), 1.25);
});

test("0-1 sliders are typed as percentages", () => {
  assert.equal(isPercent(0, 1), true);
  assert.equal(isPercent(-0.5, 0.5), false);
  assert.equal(isPercent(0.6, 3), false);
});
