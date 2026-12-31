// Where you stand and what you look at after a tap on the ground.
import { ease, mix } from "./rules.mjs";

const ROOM = 14, // metres to the wall that you look at
  LEAST = 8; // nearer than this you only see stone

// Before the landmark at [mx, mz]: the place and the turn of your head, or null without room. You go back from its wall, straight away from it
export function facing(free, step, x, z, mx, mz) {
  const a = Math.atan2(mx - x, z - mz),
    at = (d) => [x + Math.sin(a) * d, z - Math.cos(a) * d],
    clear = (from, to) => free(...at(to)) && step(...at(from), ...at(to));
  let wall = 0,
    back = 0;
  while (wall < ROOM && clear(wall, wall + 1)) wall++;
  while (wall + back < ROOM && clear(-back, -back - 1)) back++;
  return wall + back < LEAST ? null : [...at(-back), a];
}

// Somebody who stands right before you hides the street: then you land a few steps beside. people: [x, z] of those around, yaw: where you look
export function roomy(stands, people, x, z, yaw) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw),
    seen = (px, pz) =>
      !people.some(([qx, qz]) => {
        const ahead = (qx - px) * s - (qz - pz) * c;
        return ahead > -0.3 && ahead < 4.5 && Math.abs((qx - px) * c + (qz - pz) * s) < 0.6 + ahead * 0.45;
      });
  for (let r = 0; r <= 3; r += 0.5)
    for (let k = 0, n = Math.max(1, r * 8); k < n; k++) {
      const a = (k / n) * 6.283,
        p = [x + Math.cos(a) * r, z + Math.sin(a) * r];
      if ((!r || stands(...p)) && seen(...p)) return p;
    }
  return [x, z];
}

const ROUND = [0, 1, 2, 3].flatMap((r) =>
  Array.from({ length: r ? 8 : 1 }, (_, i) => [Math.cos, Math.sin].map((f) => (f((i * Math.PI) / 4) * r) / 3)),
);
// The point that a tap means: right under it, or on the nearest thing up to "reach" points of the screen away. A lamp is only a few points wide
export function meant(at, hit, reach) {
  for (const [i, j] of ROUND) {
    const p = at(i * reach, j * reach);
    if (p && hit(p)) return p;
  }
  return at(0, 0);
}

// Points on the surface of a landmark, each one for the same area. get(i, k): number k of corner i. index: three corners for each triangle
export function spread(get, index, n = 300) {
  const ends = [],
    side = (t, c, k) => get(index[t * 3 + c], k) - get(index[t * 3], k);
  let all = 0,
    t = 0;
  for (let i = 0; i < index.length / 3; i++) {
    const [a, b, c, p, q, r] = [side(i, 1, 0), side(i, 1, 1), side(i, 1, 2), side(i, 2, 0), side(i, 2, 1), side(i, 2, 2)];
    ends.push((all += Math.hypot(b * r - c * q, c * p - a * r, a * q - b * p)));
  }
  return Array.from({ length: n }, (_, i) => {
    while (ends[t] < ((i + 0.5) / n) * all) t++;
    let [u, v] = [(i * 0.7549) % 1, (i * 0.5698) % 1]; // spread evenly, and the same each time
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    return [0, 1, 2].map((k) => get(index[t * 3], k) + side(t, 1, k) * u + side(t, 2, k) * v);
  });
}

// Metres from [x, z] along the line [dx, dz] to a box, or to a round thing such as a tree with its crown. Infinity: the line goes past it
export function meets(s, x, z, dx, dz) {
  const u = s.x - x,
    v = s.z - z;
  if (s.r) {
    const on = u * dx + v * dz,
      r = (s.crown ?? s.r) ** 2 - (u * dz - v * dx) ** 2;
    return r < 0 || on + Math.sqrt(r) < 0 ? Infinity : Math.max(0, on - Math.sqrt(r));
  }
  const c = Math.cos(s.a),
    n = Math.sin(s.a);
  let from = 0,
    to = Infinity;
  for (const [a, b, h] of [
    [n, -c, s.w],
    [c, n, s.d],
  ]) {
    const mid = u * a + v * b,
      k = dx * a + dz * b || 1e-9,
      ends = [(mid - h) / k, (mid + h) / k];
    from = Math.max(from, Math.min(...ends));
    to = Math.min(to, Math.max(...ends));
  }
  return from <= to ? from : Infinity;
}

// The share of your picture that walls right before your eyes take. Lines of sight end before the edge of the picture, and a wall beside you fills just that edge.
// up: how much you see above the middle of the picture
const EDGE = 0.82, // from the middle of the picture to its edge, in radians
  NEAR = 8; // metres
export function blocked(walls, [x, y, z], yaw, pitch, up) {
  const all = walls.filter((s) => Math.hypot(s.x - x, s.z - z) < NEAR + (s.r ? (s.crown ?? s.r) : Math.hypot(s.w, s.d)));
  let hit = 0;
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 9; j++) {
      const right = ((2 * i + 1) / 16 - 1) * Math.tan(EDGE),
        high = ((2 * j + 1) / 9 - 1) * Math.tan(up),
        on = Math.cos(pitch) - high * Math.sin(pitch),
        steep = (Math.sin(pitch) + high * Math.cos(pitch)) / Math.hypot(on, right),
        a = yaw + Math.atan2(right, on),
        wall = (s, d = meets(s, x, z, Math.sin(a), -Math.cos(a))) => d < NEAR && y + d * steep < s.top;
      if (all.some((s) => wall(s))) hit++;
    }
  return hit / 144;
}

// The line of sight that a point is on, counted from the left edge of your picture. Beyond both edges there is none
export const SIGHTS = 24;
export const SIDE = 0.7; // from the middle of the picture almost to its edge, in radians
export const across = (k) => SIDE * ((2 * k + 1) / SIGHTS - 1);
const turned = (a) => Math.atan2(Math.sin(a), Math.cos(a)),
  line = (a) => Math.floor((a / SIDE + 1) * (SIGHTS / 2));
export const ray = (x, z, yaw, p, q) => line(turned(Math.atan2(p - x, z - q) - yaw));

// These points of a landmark hide what is behind them on their line of sight
export function hide(rays, points, [x, y, z], yaw) {
  for (const [p, q, s] of points) {
    const d = Math.hypot(p - x, s - z);
    rays[ray(x, z, yaw, p, s)]?.push([d, (q - y) / d]);
  }
}

// How you see a landmark. seen: the share of it that is in your picture with nothing before it. You know it by its towers and roofs, so its top counts twice as much as its foot.
// foot: the same for its doors, or for its lowest fifth. From below the edge of its hill you see its towers, but not the way in.
// size: how much of the width or the height of your picture it takes, more than 1 when you stand too near.
// points: on its surface. up: how much you see above the middle of the picture. rays: what stands on each line of sight, as metres and how steep you look up to its top
export function inPicture(points, [x, y, z], yaw, pitch, up, rays, doors) {
  const range = (l) => [l.reduce((a, b) => Math.min(a, b)), l.reduce((a, b) => Math.max(a, b))],
    side = ([p, , s]) => turned(Math.atan2(p - x, z - s) - yaw),
    slope = ([p, q, s]) => (q - y) / Math.hypot(p - x, s - z),
    [base, top] = range(points.map((p) => p[1])),
    [left, right] = range(points.map(side)),
    [low, high] = range(points.map(slope)).map(Math.atan),
    share = (list) => {
      let sum = 0,
        seen = 0;
      for (const p of list) {
        const w = 1 + (p[1] - base) / (top - base || 1),
          d = Math.hypot(p[0] - x, p[2] - z) - 2, // the wall that it is on does not hide it
          t = slope(p);
        sum += w;
        if (Math.abs(Math.atan(t) - pitch) < up && rays[line(side(p))]?.every(([far, k]) => far > d || k < t)) seen += w;
      }
      return seen / sum;
    };
  return {
    seen: share(points),
    foot: share(doors ?? points.filter(([, q]) => q <= base + 0.2 * (top - base))),
    size: Math.max((right - left) / (2 * SIDE), (high - low) / (2 * up)),
  };
}

// Elsewhere you look along the longest free view, if possible away from the painter, and not into the next tree
export function lookout(free, x, z) {
  let yaw = 0,
    best = -1e9;
  for (let i = -15; i <= 16; i++) {
    const a = (i * Math.PI) / 16,
      clear = (d, side) => free(x + Math.sin(a) * d + Math.cos(a) * side, z - Math.cos(a) * d + Math.sin(a) * side),
      open = (d) => {
        for (let side = -0.35 * d; side <= 0.35 * d; side += 0.6) if (!clear(d, side)) return false;
        return clear(d, 0);
      };
    let far = 0.4,
      wide = 1;
    while (far < 60 && clear(far, 0)) far += 0.4; // small steps: a garden wall is thin
    while (wide < 12 && open(wide)) wide++;
    const good = far + 2 * wide - Math.abs(i) * 2;
    if (good > best) {
      best = good;
      yaw = a;
    }
  }
  return yaw;
}

// The point some metres along a look
const ahead = ({ x, y, z, yaw, pitch }, metres) => {
  const flat = Math.cos(pitch) * metres;
  return [x + Math.sin(yaw) * flat, y + Math.sin(pitch) * metres, z - Math.cos(yaw) * flat];
};
// The smaller of two values. Where they meet, the corner is round over the size s, so that the lens does not change its speed from one picture to the next
const less = (a, b, s) => (a + b - Math.hypot(a - b, s)) / 2;
// The flight from the painter's place (k = 0) to a place in the street (k = 1): along the painter's look, then down from right above. A flat end would go through the houses behind you.
// On the way you look at what you will stand before
export function flight(k, from, to) {
  const e = ease(0, 1, ease(0, 1, k) * 0.35 + k * 0.65),
    q = 1 - e,
    a = ahead(from, Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) * 0.42),
    [x, y, z] = ["x", "y", "z"].map(
      (n, i) => q * q * q * from[n] + 3 * q * q * e * a[i] + 3 * q * e * e * (to[n] + (n === "y" ? 100 : 0)) + e * e * e * to[n],
    ),
    turn = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)),
    [p, h, s] = ahead(to, 50),
    half = (fov) => Math.tan((fov * Math.PI) / 360),
    away = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z),
    most = (away * half(from.fov) * (1 - 0.7 * e)) / Math.hypot(to.x - x, to.y - y, to.z - z), // a wider lens must not make the place smaller again: a painter can stand kilometres away
    wide = mix(from.fov, to.fov, ease(0.05, 0.8, e));
  return {
    x,
    y,
    z,
    yaw: from.yaw + turn * ease(0.25, 0.95, e),
    pitch: mix(from.pitch, Math.atan2(h - y, Math.hypot(p - x, s - z)), ease(0.35, 0.9, e)),
    fov: less(wide, (Math.atan(most) * 360) / Math.PI, 1.4 * wide * e * q), // no rounding at both ends: they stay exact
  };
}
