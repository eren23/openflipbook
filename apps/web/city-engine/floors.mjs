// Floors above the ground and places that are closed, read from a picture: red is the height in steps (green up to 127 is its high part), green above 127 says closed, blue above 127 says that it is a hill and no landmark, below it 64 that a visitor may arrive on this wild ground, and 32 that snow lies here. No drawing here.
import { ease } from "./rules.mjs";
const TALL = 0.9,
  STEEP = 1.35, // you climb stairs of 0.6 m on each 0.5 m, and no wall
  SIDE = 0.3; // metres from your middle to your shoulder: nobody walks with an arm in a wall
export function floors(info, data, wide) {
  // info: { x, z, cell, step }, data: three numbers for each point
  const H = Float32Array.from({ length: data.length / 3 }, (_, k) => data[k * 3] + (data[k * 3 + 1] > 127 ? 0 : data[k * 3 + 1] * 256)),
    at = (i, j) => H[j * wide + i];
  const high = data.length / 3 / wide,
    put = (i, j) => (j * wide + i) * 3,
    on = (i, j) => i >= 0 && j >= 0 && i < wide && j < high;
  const up = (x, z) => {
    const a = (x - info.x) / info.cell - 0.5,
      b = (z - info.z) / info.cell - 0.5,
      i = Math.floor(a),
      j = Math.floor(b),
      u = a - i,
      v = b - j;
    if (!on(i, j) || !on(i + 1, j + 1)) return 0;
    const p = at(i, j),
      q = at(i + 1, j),
      r = at(i, j + 1),
      s = at(i + 1, j + 1);
    return ((p * (1 - u) + q * u) * (1 - v) + (r * (1 - u) + s * u) * v) * info.step;
  };
  const closed = (x, z) => {
      const i = Math.floor((x - info.x) / info.cell),
        j = Math.floor((z - info.z) / info.cell);
      return on(i, j) && data[put(i, j) + 1] > 127;
    },
    shut = (x, z) => closed(x, z) || closed(x + SIDE, z) || closed(x - SIDE, z) || closed(x, z + SIDE) || closed(x, z - SIDE);
  const made = (x, z) => {
    const i = Math.floor((x - info.x) / info.cell),
      j = Math.floor((z - info.z) / info.cell);
    return on(i, j) && data[put(i, j) + 2] > 127;
  }; // a garden, a hill or a stair, and no floor of a landmark
  const wild = (x, z) => {
    const i = Math.floor((x - info.x) / info.cell),
      j = Math.floor((z - info.z) / info.cell);
    return on(i, j) && (data[put(i, j) + 2] & 64) > 0;
  };
  const snow = (x, z) => {
    let n = 0,
      open = 0;
    for (let k = 0; k < 49; k++) {
      const i = Math.floor((x - 39 + 13 * (k % 7) - info.x) / info.cell),
        j = Math.floor((z - 39 + 13 * Math.floor(k / 7) - info.z) / info.cell),
        of = on(i, j) ? data[put(i, j) + 2] & 224 : 0;
      n += of < 128 && (of & 32) > 0;
      open += of > 0 && of < 128;
    }
    return ease(0.05, 0.3, n / (open || 1));
  }; // does it snow here? 1 as soon as a third of the open land around you is white. Streets and houses say nothing: people walk the snow off them
  const wall = (x, z) => {
    const y = up(x, z);
    let m = 0;
    for (let k = 0; k < 8; k++) m = Math.max(m, up(x + 0.42 * Math.cos(k * 0.7854), z + 0.42 * Math.sin(k * 0.7854)) - y);
    return m;
  }; // how high the ground rises at your shoulders
  const step = (x0, z0, x1, z1) => {
    const a = up(x0, z0),
      b = up(x1, z1),
      w = wall(x1, z1);
    return (a + b < 0.05 || Math.abs(a - b) <= 0.03 + STEEP * Math.hypot(x1 - x0, z1 - z0)) && (w < TALL || w <= wall(x0, z0));
  };
  return { up, shut, made, wild, snow, step, tight: (x, z) => wall(x, z) >= TALL };
}
export const FLAT = { up: () => 0, shut: () => false, made: () => false, wild: () => false, snow: () => 0, step: () => true, tight: () => false };

// Mountains: meters above the usual ground, between the numbers of a map. bytes: whole numbers of 16 bits, "wide" of them in each row
export function slopes({ x: x0, z: z0, cell, step, wide }, bytes) {
  const H = new Int16Array(Uint8Array.from(bytes).buffer),
    rows = H.length / wide;
  return (x, z) => {
    const a = (x - x0) / cell,
      b = (z - z0) / cell,
      i = Math.floor(a),
      j = Math.floor(b);
    if (i < 0 || j < 0 || i >= wide - 1 || j >= rows - 1) return 0;
    const u = a - i,
      v = b - j,
      n = j * wide + i;
    return ((H[n] * (1 - u) + H[n + 1] * u) * (1 - v) + (H[n + wide] * (1 - u) + H[n + wide + 1] * u) * v) * step;
  };
}

// The painted colors of the ground as a picture with four numbers for each point. A city from before has the color itself, today it is the third root of it: snow on brown land is 6 times its usual color
export const colored = (rgb, { wide }) =>
  Uint8Array.from({ length: (rgb.length / 3) * 4 }, (_, i) => {
    const v = rgb[(i >> 2) * 3 + (i & 3)];
    return (i & 3) > 2 ? 0 : wide ? v : Math.round(128 * Math.cbrt(v / 128));
  });
