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
