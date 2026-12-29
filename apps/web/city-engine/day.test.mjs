// usage: node --test day.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { descent, light, SKIES, turned } from "./day.mjs";
import { HIDDEN } from "./glsl.mjs";
import { REACH } from "./rules.mjs";

test("at the hour of the painting the sun shines from where the painter has it, and it keeps its path", () => {
  const painter = [-0.62, 0.66, 0.42],
    turn = turned(15, painter),
    side = ([x, , z]) => Math.atan2(x, z),
    at = (T) => light(T, [0, 0, 0], turn).sun;
  assert.ok(Math.abs(side(at(15)) - side(painter)) < 1e-6);
  assert.ok(Math.abs(at(15)[1] - painter[1]) < 0.05, "as high as in the painting");
  for (const T of [8, 12, 18, 23]) assert.equal(at(T)[1], light(T).sun[1]);
  assert.ok(Math.abs(side(at(12)) - side(light(12).sun) - (side(at(18)) - side(light(18).sun))) < 1e-6);
});

test("in clear air a house 300 m away keeps its colors, in rain it grows pale, and smog hides it", () => {
  const left = (now, T = 15) => Math.exp(-light(T, now).haze * 300);
  for (const T of [9, 12, 15, 17, 23]) assert.ok(left(SKIES.clear, T) > 0.8, `${T} h: ${left(SKIES.clear, T)}`);
  assert.ok(left(SKIES.rain) > 0.4 && left(SKIES.rain) < 0.7, `rain: ${left(SKIES.rain)}`);
  assert.ok(left(SKIES.smog) < 0.4, `smog: ${left(SKIES.smog)}`);
});
test("the haze closes before the land ends, and the middle of the view stays clear", () => {
  const hidden = new Function("haze", "l", "high", "k", `const { abs, exp, pow } = Math; return ${HIDDEN};`), // the words that the drawing program has, too
    at = (l, T, high = 1.7) => hidden(light(T).haze, l, high, 0);
  for (const T of [0, 6, 9, 12.5, 15, 17, 19]) {
    for (const high of [1.7, 90]) assert.ok(at(REACH, T, high) > 0.97, `${T} h, ${high} m high: ${at(REACH, T, high)} at the end of the land`);
    assert.ok(at(450, T, 90) < 0.3, `${T} h: ${at(450, T, 90)} at 450 m`);
  }
  assert.equal(hidden(0, REACH, 90, 0), 0, "the view of the painter has no haze");
});
test("on the way down the haze beside the painting is as strong as the painting", () => {
  for (const [k, y] of [
    [0, 400],
    [0.5, 160],
    [0.6, 100],
    [0.8, 40],
    [0.95, 5],
  ]) {
    const { left, mist } = descent(k, y);
    assert.ok(mist >= left, `${k} of the way, ${y} m high: ${left} of the painting, ${mist} of the haze`);
  }
  assert.deepEqual(descent(1, 1.7), { left: 0, mist: 0 }, "the street has neither");
  assert.equal(descent(1, 250).mist, 1, "from high above the haze hides where the land ends");
});
