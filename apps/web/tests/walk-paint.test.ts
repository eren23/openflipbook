import { expect, it } from "vitest";
import { painting, paintUniforms, USE } from "@/city-engine/paint.js";
import { unpack } from "@/city-engine/views.mjs";

// The other tests of the 3D page stand beside its code and run without an install. This one needs the package "three".
it("uses the painted views next to you, wherever you walk", () => {
  const U = paintUniforms(),
    paint = painting({ U, renderer: null, scene: null, solid: null }),
    size = { w: 2, h: 1 };
  for (let i = 0; i < USE + 3; i++)
    paint.add({
      name: "view-" + i,
      ...size,
      ...unpack(new Uint8ClampedArray(8), new Uint8ClampedArray(8)),
      ...paint.lens({ at: [i * 10, 1.6, 0], yaw: 0, fov: 62, ...size }),
    });
  const used = () => U.plateP.value.map((v) => v.w).sort((a, b) => a - b),
    first = [...Array(USE).keys()];
  expect(used(), "the first ones, because the page opened there").toEqual(first);
  paint.near(1000, 0);
  expect(used()).toEqual(first.map((i) => i + 3));
});
