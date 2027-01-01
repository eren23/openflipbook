// The camera of a film: a walk once more, at an even pace and with a calm head. No drawing here.
import { clamp, mix } from "./rules.mjs";
import { straight } from "./way.mjs";

export const PER = 60, // pictures in a second
  HALF = 193, // pictures in each half of the walk. Both halves have the one in the middle
  CUT = 32, // the last pictures of each half, which the film leaves out. There the video model changes over to the real picture of that end, and a thing of another size fades like a ghost
  PICTURES = 2 * HALF - 1; // the walk has 6.4 seconds, and the film shows 5.3 of them
const LAST = (PICTURES - 1) / PER,
  LONG = 45, // metres. Of a longer way you see only the end, so that the goal grows in the picture
  PACE = 2.9, // metres in a second at least, as fast as the walk
  AHEAD = 7, // metres to the point that you look at
  TURN = Math.PI / 6 / PER, // you turn 30 degrees in a second at most,
  UP = Math.PI / 15, // and look 12 degrees up or down at most
  SIDES = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]),
  CALM = PER / 4; // pictures before and after each one that make its change soft

const flat = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]),
  between = (a, b, t) => a.map((v, i) => mix(v, b[i], t)),
  turned = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** The metres to each corner of a line, its length, and the place after so many metres. */
function ruler(line) {
  const ends = [0];
  for (let i = 1; i < line.length; i++) ends.push(ends[i - 1] + flat(line[i - 1], line[i]));
  const at = (s) => {
    let i = 1;
    while (i < line.length - 1 && ends[i] < s) i++;
    return between(line[i - 1], line[i], clamp((s - ends[i - 1]) / (ends[i] - ends[i - 1] || 1), 0, 1));
  };
  return { ends, long: ends.at(-1), at };
}

/** How long a line is. */
export const metres = (line) => ruler(line).long;

/** The direction away from the walls around a place. A near wall counts more than a far one, and two sides of a lane cancel out. */
function away([x, z], can) {
  const to = [0, 0];
  for (const far of [1, 2, 4])
    for (const [a, b] of SIDES)
      if (!straight([x, z], [x + a * far, z + b * far], can)) {
        to[0] -= a;
        to[1] -= b;
      }
  return to;
}

/** The part of the way that you see, in steps of half a metre. Each step moves to the middle of its neighbours, which makes the corners round, and away from the walls. It moves only where the ground allows it. */
function road(line, can) {
  const { ends, long, at } = ruler(line),
    from = Math.max(0, long - LONG),
    way = [at(from)];
  line.forEach((b, i) => {
    if (ends[i] <= from) return;
    const a = way.at(-1),
      n = Math.ceil(flat(a, b) * 2);
    for (let k = 1; k <= n; k++) way.push(between(a, b, k / n));
  });
  for (let n = 0; n < 32; n++)
    for (let i = 1; i < way.length - 1; i++) {
      const [x, z] = between(way[i - 1], way[i + 1], 0.5),
        [a, b] = n < 20 ? away(way[i], can) : [0, 0], // the last rounds only make it smooth
        p = [x + a * 0.06, z + b * 0.06];
      if (straight(way[i - 1], p, can) && straight(p, way[i + 1], can)) way[i] = p;
    }
  return way;
}

/** Seconds of full pace that you have walked after t seconds, when you need d seconds to get up to it. */
const run = (t, d) => (t >= d ? t - d / 2 : t > 0 ? d * ((t / d) ** 3 - (t / d) ** 4 / 2) : 0);

const soft = (list, calm = CALM) =>
    list.map((_, n) => {
      let sum = 0;
      for (let k = -calm; k <= calm; k++) sum += list[clamp(n + k, 0, list.length - 1)];
      return sum / (2 * calm + 1);
    }),
  slow = (list) => {
    const out = [list[0]];
    for (const v of list.slice(1)) out.push(out.at(-1) + clamp(v - out.at(-1), -TURN, TURN));
    return out;
  },
  slowBack = (list) => slow([...list].reverse()).reverse();
/** A turn of the head without haste and without a jerk: half of it before the turn of the way, half of it after. The head rests for half a second at both ends, and it ends exactly at the last value. */
function head(want) {
  const late = slow(want),
    early = slowBack(want),
    rest = 2 * CALM,
    list = slowBack(late.map((v, n) => (v + early[n]) / 2).fill(want.at(-1), -rest));
  return soft(soft(list.fill(list[rest], 0, rest)));
}

/** All pictures of the film, as { x, y, z, yaw, pitch }. line: the way of the walk. The second argument: where it ends, and how you look at the goal from there.
 * can(x0, z0, x1, z1): is this short step possible? eye(x, z): how high your eyes are at this place. */
export function film(line, [x, z, yaw, pitch], { can, eye }) {
  const flatWay = road(line, can),
    heights = soft(soft(flatWay.map((p) => eye(...p)), 6), 6), // your eyes do not follow each stair, but the 3 metres before and after
    way = flatWay.map((p, i) => [...p, heights[i]]),
    { long, at } = ruler(way),
    // you look along the way, and at its end along the line to the goal
    goal = [x + Math.sin(yaw) * AHEAD, z - Math.cos(yaw) * AHEAD, heights.at(-1) + Math.tan(pitch) * AHEAD],
    sight = ruler([...way, goal]),
    pace = Math.max(PACE, long / (LAST - 0.75)),
    stop = long / pace - 0.25, // here the last second of the walk begins
    list = Array.from({ length: PICTURES }, (_, n) => {
      const s = pace * (run(n / PER, 0.5) - run(n / PER - stop, 1)),
        [a, b, y] = at(s),
        [p, q, h] = sight.at(s + AHEAD);
      return { x: a, y, z: b, yaw: Math.atan2(p - a, b - q), pitch: clamp(Math.atan2(h - y, AHEAD), -UP, UP) };
    });
  list.forEach((p, n) => n && (p.yaw = list[n - 1].yaw + turned(p.yaw - list[n - 1].yaw)));
  const [yaws, pitches] = ["yaw", "pitch"].map((k) => head(list.map((p) => p[k])));
  return list.map((p, n) => ({ ...p, yaw: yaws[n], pitch: pitches[n] }));
}

/** The pictures in the order for the video model. It holds only the look of the picture that it starts from. So it makes two halves that both start in the middle: one goes back to the start, the other on to the end. */
export const halves = (list) => [...list.slice(0, HALF).reverse(), ...list.slice(HALF - 1)];

/** The picture on a canvas as a JPEG file, at once. toBlob waits until the page has nothing to do, and that can take 1 to 7 seconds for each picture. */
export function develop(canvas, quality) {
  const [, data] = canvas.toDataURL("image/jpeg", quality).split(",");
  if (!data) throw Error("The graphics card gave no picture.");
  const text = atob(data),
    bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes]);
}
