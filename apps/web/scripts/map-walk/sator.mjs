import assert from "node:assert/strict";

const source = "136e7078fec77f595a9a7b189a60d3b14392fdcd047490c187dde68c8ffed197";
const garden = [
  [779, 391],
  [770, 375],
  [768, 359],
  [766, 343],
];
const shops = [
  [804, 381],
  [818, 369],
  [831, 354],
  [840, 338],
];

export function satorPaths(book) {
  assert.equal(book.source.sha256, source);
  const { width, height } = book.source;
  assert.deepEqual([width, height], [1672, 941]);
  const point = ([x, y]) => ({ x: x / width, y: y / height });
  const last = book.points.at(-1);
  const street = point(shops[0]);
  const onStreet = last.x === street.x && last.y === street.y;
  const start = book.points.at(onStreet ? -2 : -1);
  const entry = point([792, 392]);
  const atGate = start.x === 788 / width && start.y === 408 / height;
  if (!atGate) assert.deepEqual(start, entry, "Check the camera at the entrance to Sator Square.");
  const approach = atGate ? [start, entry] : [start];
  return [
    { title: "Left along the garden wall", points: [...approach, ...garden.map(point)] },
    { title: "Right past the Post Office", points: [...approach, ...shops.map(point)] },
  ];
}

export function withGarden(book, garden) {
  const [west, east] = satorPaths(book);
  assert.equal(book.source.sha256, garden.source.sha256);
  assert.deepEqual(book.landmarks, garden.landmarks);
  assert.equal(garden.frames.length, 3);
  assert.deepEqual(garden.points.slice(0, 2), book.points.slice(-3, -1));
  assert.deepEqual(
    garden.frames.slice(0, 2).map((f) => f.sha256),
    book.frames.slice(-3, -1).map((f) => f.sha256),
    "Check the shared approach and square before you add a turn.",
  );
  const point = garden.points[2];
  const frame = garden.frames[2];
  assert.deepEqual(book.points.at(-1), east.points[1]);
  assert.deepEqual(point, west.points[1]);
  assert(!book.frames.some((f) => f.sha256 === frame.sha256));
  assert(!book.film && !book.reels);
  const title = book.frames.length === 3 ? "Sator Square" : "Brass Bridge · Sator Square";
  return { ...book, title, otherExit: { point, frame } };
}
