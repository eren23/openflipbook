import { expect, it, vi } from "vitest";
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

it("draws only the part of a view that was asked for", () => {
  // Each part is a drawing of the whole place. Without a graphics card a picture takes half a minute.
  const drawn: string[] = [];
  let target: unknown = null;
  const renderer = {
      domElement: document.createElement("canvas"),
      getPixelRatio: () => 1,
      getSize: (v: { set(x: number, y: number): unknown }) => v.set(640, 400),
      setPixelRatio: () => {},
      setSize: () => {},
      getClearColor: (c: unknown) => c,
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      readRenderTargetPixels: () => {},
      setRenderTarget: (t: unknown) => void (target = t),
      render: () => void drawn.push(target ? "distance" : "picture"),
    },
    pen = { drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(8) }) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
  const paint = painting({ U: paintUniforms(), renderer, scene: { traverse: () => {} }, solid: () => true }),
    view = { at: [0, 1.6, 0], yaw: 0, w: 2, h: 1 },
    parts = (more = {}) => (paint.see({ ...view, ...more }), drawn.splice(0));
  expect(parts()).toEqual(["picture", "distance"]);
  expect(parts({ picture: false }), "a landmark in a view needs only the distance").toEqual(["distance"]);
  expect(parts({ distance: false }), "people and leaves need only the picture").toEqual(["picture"]);
});
