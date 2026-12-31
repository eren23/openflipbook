// Bodies and movements as tables. One drawing program moves everything that lives: people, carts, geese, birds.
// A body is a list of joints. A movement is a list of angles for joints. Nothing here knows how a body looks: figures.mjs gives each point of a shape to one joint.
const PI = Math.PI;
// joint: name, parent, pivot [x, y, z], axis. part: which of the four movements of a body moves it (0 legs and trunk, 1 right arm, 2 left arm, 3 head).
// beat: phase of its step. own: [speed, phase] of what it does by itself. aux: how much it follows the number that each body carries (turn of the head, way of a wheel)
// kind "root" lifts and tips the whole body, "hang" stays upright at its pivot, "still" does not move with the body
const leg = (s, x, y, z, k) => [
  { n: "thigh" + s, of: "body", at: [x, y, z], beat: s === "R" ? PI : 0 },
  { n: "shin" + s, of: "thigh" + s, at: [x, k, z], beat: s === "R" ? PI : 0 },
];
const arm = (s, x, part) => [
  { n: "arm" + s, of: "body", at: [x, 1.4, 0], beat: s === "R" ? PI : 0, part, own: [2.3, s === "R" ? 0 : 1.4] },
  { n: "fore" + s, of: "arm" + s, at: [x, 1.15, 0], beat: s === "R" ? PI : 0, part, own: [2.9, s === "R" ? 1 : 2.4] },
  { n: "hand" + s, of: "fore" + s, at: [x, 0.87, 0.01], part, kind: "hang" },
];
export const BODIES = {
  person: [
    { n: "body", kind: "root" },
    ...leg("L", 0.095, 0.9, 0, 0.48),
    ...leg("R", -0.095, 0.9, 0, 0.48),
    ...arm("L", 0.24, 2),
    ...arm("R", -0.24, 1),
    { n: "neck", of: "body", at: [0, 1.5, 0], axis: "y", aux: 1, part: 3 },
    { n: "head", of: "neck", at: [0, 1.5, 0], part: 3, own: [1.7, 0] },
    { n: "spin", of: "neck", at: [0, 1.9, 0], axis: "y", part: 3, own: [0.9, 0] },
    { n: "lap", of: "body", at: [0, 0.98, 0], beat: PI / 2 },
    { n: "hem", of: "lap", at: [0, 0.5, 0], beat: PI },
    { n: "broom", of: "body", at: [0, 1.35, 0.1], axis: "z", own: [2.6, 0] },
    { n: "ground", kind: "still" },
  ],
  goose: [
    { n: "body", kind: "root" },
    ...leg("L", 0.05, 0.24, 0.02, 0.1).slice(0, 1),
    ...leg("R", -0.05, 0.24, 0.02, 0.1).slice(0, 1),
    { n: "neck", of: "body", at: [0, 0.38, 0.15], own: [2.2, 0], part: 3 },
    { n: "wingL", of: "body", at: [0.1, 0.4, 0], axis: "z", own: [11, 0] },
    { n: "wingR", of: "body", at: [-0.1, 0.4, 0], axis: "z", own: [11, 0] },
  ],
  bird: [
    { n: "body", kind: "root" },
    { n: "wingL", of: "body", at: [0.03, 0.02, 0], axis: "z", own: [11, 0] },
    { n: "wingR", of: "body", at: [-0.03, 0.02, 0], axis: "z", own: [11, 0] },
  ],
  cart: [
    { n: "body", kind: "root" },
    ...[
      ["fl", 0.1, 1.28, 0],
      ["fr", -0.1, 1.28, PI],
      ["bl", 0.1, 0.68, PI],
      ["br", -0.1, 0.68, 0],
    ].flatMap(([s, x, z, beat]) => [
      { n: "hoof" + s, of: "body", at: [x, 0.78, z], beat },
      { n: "pastern" + s, of: "hoof" + s, at: [x, 0.42, z], beat },
    ]),
    { n: "neck", of: "body", at: [0, 0.95, 1.4], own: [1.1, 0], beat: PI / 2, part: 3 },
    { n: "tail", of: "body", at: [0, 0.92, 0.56], axis: "z", own: [2, 0] },
    { n: "wheel", of: "body", at: [0, 0.52, -0.7], aux: 1 },
  ],
  boat: [
    { n: "body", kind: "root" },
    { n: "oar", of: "body", at: [0, 0.8, -2.1], axis: "y", own: [1.4, 0] },
  ],
};
// movement: joint: [angle at rest, swing with the step, bend while the foot is in the air, own movement]. For the root: [up, ahead, bob, tip]
const both = (f) => ({ ...f("L"), ...f("R") }),
  hooves = Object.fromEntries(
    ["fl", "fr", "bl", "br"].flatMap((s) => [
      ["hoof" + s, [0, 0.42]],
      ["pastern" + s, [0, 0, -0.75]],
    ]),
  );
export const MOVES = {
  go: {
    body: [0, 0, 0.024],
    ...both((s) => ({ ["thigh" + s]: [0, 0.42], ["shin" + s]: [0, 0, -0.9], ["arm" + s]: [0, -0.42], ["fore" + s]: [0.22, 0, 0.2] })),
    head: [0, 0, 0, 0.02],
    spin: [0, 0, 0, 1.2],
    lap: [0, 0.07],
    hem: [0, 0.1],
    ...hooves,
    neck: [0, 0.05, 0, 0.03],
    tail: [0, 0, 0, 0.3],
  },
  sit: { body: [-0.44, -0.06], ...both((s) => ({ ["thigh" + s]: [1.5], ["shin" + s]: [-1.45] })), lap: [1.32], hem: [-1.3] },
  lie: { body: [0.12, 0.85, 0, PI / 2] }, // on the back
  kneel: {
    body: [-0.365, -1.03, 0, -0.35], // leans over a block, which stays at the spot of the person
    ...both((s) => ({ ["thigh" + s]: [s === "L" ? 1.75 : 0.45], ["shin" + s]: [s === "L" ? -1.4 : -1.5] })),
    lap: [0.85],
    hem: [-0.5],
  },
  rest: both((s) => ({ ["arm" + s]: [0.5], ["fore" + s]: [0.8] })), // hands on the knees
  talk: { armR: [0.42, 0, 0, 0.2], foreR: [1.1, 0, 0, 0.35], armL: [0.12, 0, 0, 0.06], foreL: [0.35], head: [0, 0, 0, 0.07] },
  work: { ...both((s) => ({ ["arm" + s]: [0.72, 0, 0, 0.16], ["fore" + s]: [0.75, 0, 0, 0.22] })), head: [-0.32, 0, 0, 0.04] },
  low: both((s) => ({ ["arm" + s]: [1.15, 0, 0, 0.1], ["fore" + s]: [0.08, 0, 0, 0.16] })), // on the block before the knees
  peck: { neck: [-1.3, 0, 0, 0.3] },
  drink: { armR: [0.75, 0, 0, 0.25], foreR: [1.45, 0, 0, 0.55], armL: [0.5], foreL: [0.8] },
  both: both((s) => ({ ["arm" + s]: [0.42], ["fore" + s]: [1] })), // a load in both hands
  up: both((s) => ({ ["arm" + s]: [0.45, -0.05], ["fore" + s]: [1.2] })), // a pole or an umbrella
  out: both((s) => ({ ["arm" + s]: [0.3, -0.12], ["fore" + s]: [0.5] })), // a lantern in front
  over: both((s) => ({ ["arm" + s]: [1.5, -0.03], ["fore" + s]: [1.9] })), // a sack on the shoulder
  down: both((s) => ({ ["arm" + s]: [0.02, -0.14], ["fore" + s]: [0.07] })), // something heavy in the hand
  sweep: { armL: [0.6, 0, 0, 0.1], foreL: [0.75], armR: [0.62, 0, 0, 0.1], foreR: [0.35], broom: [0, 0, 0, 0.2], head: [-0.3] },
  sleep: { head: [0.1] },
  steer: { armR: [0.75, 0, 0, 0.1], foreR: [0.6, 0, 0, 0.12], armL: [0.6, 0, 0, 0.1], foreL: [0.95, 0, 0, 0.1] }, // a long oar at the end of a boat
  drift: { body: [0, 0, 0.05], oar: [0, 0, 0, 0.3] },
  fly: { wingL: [0.15, 0, 0, 0.75], wingR: [-0.15, 0, 0, -0.75] },
  flap: { wingL: [0.6, 0, 0, 0.8], wingR: [-0.6, 0, 0, -0.8], neck: [0.2, 0, 0, 0.1] },
};
export const ROW = Object.fromEntries(Object.keys(MOVES).map((k, i) => [k, i]));
const ALL = Object.entries(BODIES).flatMap(([b, l]) => l.map((j) => ({ ...j, b }))),
  at = (b, n) => ALL.findIndex((j) => j.b === b && j.n === n),
  KIND = { root: 2, hang: 1, still: 3 };
export const joint = (body, name) => {
  const i = at(body, name);
  if (i < 0) throw Error(`the ${body} has no joint "${name}"`);
  return i;
};
export const tables = {
  // for the drawing program. joints: three points for each joint. moves: one row for each movement, one point for each joint
  width: ALL.length,
  joints: new Float32Array(
    [
      ALL.map((j) => [...(j.at ?? [0, 0, 0]), ["x", "y", "z"].indexOf(j.axis ?? "x")]),
      ALL.map((j) => [j.of ? at(j.b, j.of) : -1, j.part ?? 0, j.beat ?? 0, KIND[j.kind] ?? 0]),
      ALL.map((j) => [...(j.own ?? [0, 0]), j.aux ?? 0, 0]),
    ].flat(2),
  ),
  rows: Object.keys(MOVES).length,
  moves: new Float32Array(Object.values(MOVES).flatMap((m) => ALL.flatMap((j) => [0, 1, 2, 3].map((i) => m[j.n]?.[i] ?? 0)))),
};
