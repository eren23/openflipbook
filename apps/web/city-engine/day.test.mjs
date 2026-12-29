// usage: node --test day.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { light, SKIES, turned } from "./day.mjs";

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
