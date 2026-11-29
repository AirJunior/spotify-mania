// Colour picker maths (the DOM part is exercised on the test page).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hexToHsv, hsvToHex } from "../src/ui/color-picker.ts";

describe("colour picker conversions", () => {
  it("round-trips hex through HSV", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#ffb43d", "#3366ff", "#7f7f7f"]) {
      const [h, s, v] = hexToHsv(hex)!;
      assert.equal(hsvToHex(h, s, v), hex);
    }
    assert.deepEqual(hexToHsv("#ff0000"), [0, 1, 1]);
    assert.equal(hexToHsv("nope"), null);
    assert.equal(hsvToHex(120, 1, 1), "#00ff00");
  });
});
