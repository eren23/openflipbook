// On foot around walls and water. can(x0, z0, x1, z1): is this short step possible? No drawing here.
import { near } from "./rules.mjs";
const ROUND = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
const key = (i, j) => i * 1e6 + j;

/** Can you go from a to b in a straight line? */
export function straight(a, b, can) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.4)),
    at = (k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
  for (let k = 1; k <= n; k++) if (!can(...at(k - 1), ...at(k))) return false;
  return true;
}

/** The squares of one metre that these lines cross, counted from a place. */
function squares(lines, [x, z]) {
  const out = new Set();
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]],
        n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2) || 1;
      for (let k = 0; k <= n; k++)
        out.add(key(Math.round(a[0] + ((b[0] - a[0]) * k) / n - x), Math.round(a[1] + ((b[1] - a[1]) * k) / n - z)));
    }
  return out;
}

/** The way back to the start, as a line with only its corners. */
function corners(p, at, can) {
  const all = [];
  for (let q = p; q; q = q.back) all.unshift(at(q));
  const way = [all[0]];
  for (let n = 2; n < all.length; n++) if (!straight(way.at(-1), all[n], can)) way.push(all[n - 1]);
  return [...way, all.at(-1)];
}

/** The short way from a place to one of these lines, around all that stands between: a list of points. No line in reach: the way to the farthest place that you can reach. No room at all: null. far: how many metres it looks around. */
export function detour(from, lines, can, far = 100) {
  const goal = squares(lines, from),
    seen = new Set([0]),
    open = [{ i: 0, j: 0 }],
    at = (p) => [from[0] + p.i, from[1] + p.j];
  // the list grows while we go through it: first all squares one step away, then two steps …
  for (const p of open) {
    if (goal.has(key(p.i, p.j))) return corners(p, at, can);
    for (const [i, j] of ROUND) {
      const q = { i: p.i + i, j: p.j + j, back: p },
        k = key(q.i, q.j);
      if (seen.has(k) || Math.hypot(q.i, q.j) > far || !straight(at(p), at(q), can)) continue;
      seen.add(k);
      open.push(q);
    }
  }
  return open.length > 1 ? corners(open.at(-1), at, can) : null;
}

/** A line that begins at a place and joins another line at the nearest point that it can reach, or null. */
function join(from, line, can) {
  const at = line
    .slice(1)
    .map((b, i) => {
      const a = line[i],
        [far, t] = near(...from, ...a, ...b);
      return { far, next: i + 1, p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    })
    .sort((p, q) => p.far - q.far)
    .find(({ p }) => straight(from, p, can));
  if (at) return [from, at.p, ...line.slice(at.next)];
  const around = detour(from, [line], can),
    end = around?.at(-1),
    rest = end && line.findIndex((b, i) => i && near(...end, ...line[i - 1], ...b)[0] < 1);
  return rest > 0 ? [...around, ...line.slice(rest)] : null;
}

/** The walk from a to b as one line: along these streets, or straight if nothing stands between. No way: null. */
export function along(streets, a, b, can) {
  if (straight(a, b, can)) return [a, b];
  const there = join(a, streets.length ? streets.flat() : [b, b], can),
    line = there && join(b, there.reverse(), can);
  return line && line.reverse().filter(([x, z], i, all) => !i || Math.hypot(x - all[i - 1][0], z - all[i - 1][1]) > 0.01);
}
