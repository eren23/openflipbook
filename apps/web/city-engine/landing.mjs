// Where you stand and what you look at after a tap on the ground.
const ROOM = 14, // metres to the wall that you look at
  LEAST = 8; // nearer than this you only see stone
export { LEAST };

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

// How much of a landmark you see over what stands between: 1 all of it, 0 nothing. far: metres to it, high: its top above your eyes. between: the same two numbers for each thing on the way, without a height it is a stall or a fence
export function shown(between, far, high) {
  const hidden = between.reduce((most, [d, up = 0.4]) => Math.max(most, (up / Math.max(d, 1)) * far), 0);
  return Math.max(0, 1 - hidden / high);
}

// How much of a landmark you see from (x, z): the mean of its left side, its middle and its right side. see: the same for one point
export function whole(see, x, z, { at: [cx, cz], r }) {
  const a = Math.atan2(x - cx, z - cz),
    [s, c] = [Math.sin(a) * r, Math.cos(a) * r];
  return [-0.6, 0, 0.6].reduce((sum, u) => sum + see(cx + s * 0.7 + c * u, cz + c * 0.7 - s * u), 0) / 3;
}

// The landmark that stands on a point. shut: nobody can walk there, so each part of its circle counts. Elsewhere only its middle does
export function inWay(bodies, shut, x, z) {
  const near = (b) => Math.hypot(x - b.at[0], z - b.at[1]) / b.r;
  return bodies.filter((b) => near(b) < (shut ? 1.1 : 0.55)).sort((a, b) => near(a) - near(b))[0];
}

// Metres of free ground in the direction of your eyes. Nobody counts farther than LEAST
export function ahead(free, x, z, yaw) {
  let d = 0;
  while (d < LEAST && free(x + Math.sin(yaw) * (d + 0.5), z - Math.cos(yaw) * (d + 0.5))) d += 0.5;
  return d;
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
