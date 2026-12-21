import test from "node:test";
import assert from "node:assert/strict";
import { connect, joinChapter } from "./chapter.mjs";
import { satorPaths, withGarden } from "./sator.mjs";

const deck = { x: 0.4, y: 0.6 };
const gate = { x: 0.5, y: 0.5 };
const square = { x: 0.6, y: 0.4 };
const source = { path: "map.png", sha256: "source" };
const input = { path: "end.png", sha256: "end", bytes: 42 };
const request = { position: 2, source: source.path, predecessor: input.path };
const crossing = {
  source,
  route: { points: [deck, gate] },
  candidates: [{ position: 1 }, { ...input, position: 2 }],
};
const book = { source, landmarks: [], points: [deck, gate], frames: [{ sha256: "start" }, input] };
const sequel = { source, landmarks: [], points: [gate, square], frames: [input, { sha256: "new" }] };

test("the first camera in a new chapter needs the same position, file and input order", () => {
  assert.deepEqual(connect(crossing, request, gate, [input]), input);
  assert.throws(() => connect(crossing, request, deck, [input]));
  assert.throws(() => connect(crossing, request, gate, [{ ...input, sha256: "other" }]));
  assert.throws(() => connect(crossing, request, gate, [{}, input]));
  assert.throws(() => connect(crossing, { ...request, source: "other" }, gate, [input]));
});

test("one copy of the shared view connects both chapters", () => {
  const result = joinChapter(book, sequel);
  assert.deepEqual(result.points, [deck, gate, square]);
  assert.deepEqual(
    result.frames.map((f) => f.sha256),
    ["start", "end", "new"],
  );
  assert.equal(book.frames.length, 2);
});

test("a change to the map, landmarks, join or film blocks the next chapter", () => {
  for (const change of [
    { source: { sha256: "another map" } },
    { points: [deck, square] },
    { landmarks: ["new"] },
    { frames: [{ sha256: "different" }] },
  ])
    assert.throws(() => joinChapter(book, { ...sequel, ...change }));
  assert.throws(() => joinChapter({ ...book, film: {} }, sequel));
});

test("the two drafts leave the same square even after the right turn opens", () => {
  const map = {
    sha256: "136e7078fec77f595a9a7b189a60d3b14392fdcd047490c187dde68c8ffed197",
    width: 1672,
    height: 941,
  };
  const entry = { x: 792 / map.width, y: 392 / map.height };
  const paths = satorPaths({ source: map, points: [entry] });
  const left = paths[0].points[1];
  const right = paths[1].points[1];
  assert(left.x < entry.x && entry.x < right.x);
  assert.deepEqual(paths[0].points[0], paths[1].points[0]);
  assert.deepEqual(satorPaths({ source: map, points: [entry, right] }), paths);
  const branch = (exit, sha256) => ({
    source: map,
    landmarks: [],
    points: [gate, entry, exit],
    frames: [input, { sha256: "square" }, { sha256 }],
  });
  const shops = branch(right, "shop");
  const garden = branch(left, "wall");
  assert.deepEqual(withGarden(shops, garden).otherExit, { point: left, frame: { sha256: "wall" } });
  assert.throws(() => withGarden(shops, branch(left, "shop")));
  assert.throws(() => withGarden(shops, branch(right, "wall")));
  assert.throws(() => withGarden(shops, { ...garden, points: [deck, entry, left] }));
  garden.frames[1] = { sha256: "other square" };
  assert.throws(() => withGarden(shops, garden));
  assert.throws(() => satorPaths({ source: map, points: [deck] }));
  assert.throws(() => satorPaths({ source: { ...map, width: 1920 }, points: [entry] }));
});
