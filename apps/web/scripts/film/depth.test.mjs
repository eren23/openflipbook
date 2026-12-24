import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { compareContacts, fitFloor, measure, render, viewOf } from "./depth.mjs";
import { newFilm } from "./folder.mjs";

const size = { width: 1280, height: 720 };
const lens = { focal: 800, meets: [640, 300], floor: [[300, 500, 980, 700]] };

// A level floor ends at a wall 12 units away. The eye is 1.6 units above the floor.
// The model gives nearness with an unknown scale and offset.
function scene(change = (x, y, near) => near) {
  const width = 518,
    height = 294;
  const data = new Float32Array(width * height);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const x = ((column + 0.5) * size.width) / width,
        y = ((row + 0.5) * size.height) / height;
      const near = Math.max((y - 300) / (1.6 * 800), 1 / 12);
      data[row * width + column] = 37 * change(x, y, near) + 4;
    }
  return { width, height, data };
}
const close = (actual, expected, share = 0.02) =>
  assert(Math.abs(actual / expected - 1) < share, actual + " is not close to " + expected);

test("measure distances from the visible floor", () => {
  const { at, error } = fitFloor(scene(), lens, size);
  assert(error < 0.02);
  close(at(640, 200), 12);
  close(at(640, 620), 4);
  // Books and tables on the marked floor give a bad fit.
  const bad = fitFloor(scene((x, y, near) => (x % 200 < 100 ? near : 0.4)), lens, size);
  assert(bad.error > 0.3);
  assert.throws(() => fitFloor(scene(), { ...lens, floor: [[0, 0, 100, 100]] }, size), /below the point/);
});

test("read the direction of the start picture from the point where the edges of the way meet", () => {
  // These are the values of the film to the square and of the film in the library.
  const square = viewOf({ focal: 1058, meets: [611, 309] }, { width: 1344, height: 768 });
  assert.deepEqual(square, { yaw_degrees: 3.3, pitch_degrees: -4.1 });
  const library = viewOf({ focal: 1058, meets: [673, 507] }, { width: 1344, height: 756 });
  assert.deepEqual(library, { yaw_degrees: -0.1, pitch_degrees: 7 });
});

test("find parts that touch in the picture but not in depth", () => {
  const { at } = fitFloor(scene((x, y, near) => (x > 600 && x < 700 && y > 150 && y < 250 ? 1 / 8 : near)), lens, size);
  const parts = { hand: [650, 200], rail: [760, 200], shelf: [900, 200] };
  const [apart, together] = compareContacts(at, parts, [["hand", "rail"], ["rail", "shelf"]]);
  assert.deepEqual([apart.apart, together.apart], [true, false]);
  close(apart.distances[0], 8);
  close(apart.distances[1], 12);
  assert.throws(() => compareContacts(at, parts, [["hand", "ladder"]]), /ladder/);
});

test("move the camera through the picture and leave new areas grey", () => {
  const width = 64,
    height = 48;
  const pixels = Buffer.alloc(width * height * 3, 200);
  const red = (x, y) => (y * width + x) * 3;
  pixels.set([255, 0, 0], red(40, 24));
  const distance = new Float32Array(width * height).fill(10);
  const pose = (x, z) => [
    [1, 0, 0, x],
    [0, 1, 0, 0],
    [0, 0, 1, z],
    [0, 0, 0, 1],
  ];
  const near = render({ pixels, distance, width, height }, pose(0, 5), 50);
  assert.deepEqual([...near.subarray(red(48, 24), red(48, 24) + 3)], [255, 0, 0], "Half of the way doubles the size.");
  const side = render({ pixels, distance, width, height }, pose(4, 0), 50);
  assert.deepEqual([...side.subarray(red(20, 24), red(20, 24) + 3)], [255, 0, 0]);
  assert.deepEqual([...side.subarray(red(60, 24), red(60, 24) + 3)], [105, 105, 105]);
});

test("suggest the settings of the camera and draw a free preview", async () => {
  const folder = await mkdtemp(join(tmpdir(), "film-depth-"));
  try {
    const blank = (background) => sharp({ create: { ...size, channels: 3, background } }).png().toBuffer();
    await writeFile(join(folder, "map.png"), await blank("#d8c9a3"));
    await writeFile(join(folder, "start.png"), await blank("#889"));
    const settings = {
      name: "Hall",
      city: "Testford",
      map: "map.png",
      picture: "start.png",
      pixels: [[200, 180], [200, 120], [200, 60]],
      labels: ["Door", "Rug", "Desk"],
      references: [{ id: "hall", label: "Hall", source_rectangle: { left: 100, top: 40, width: 200, height: 160 } }],
      view: "Look into the hall.",
      motion: { steps: ["Start.", "Walk.", "Stop."], lens },
    };
    await writeFile(join(folder, "film.json"), JSON.stringify(settings));
    const root = join(folder, "hall");
    await newFilm(root, join(folder, "film.json"));
    const lines = [];
    const look = (nearness = scene()) => {
      lines.length = 0;
      return measure(root, "s1", { log: (line) => lines.push(line), nearness: async () => nearness });
    };
    const found = await look();
    close(found.nearest, 3.05, 0.05);
    assert(lines.some((line) => line.includes('"nearest": 3')));
    assert(lines.some((line) => line.includes('"pitch_degrees": -4.3')));
    const { width, height } = await sharp(join(root, "depth-preview.jpg")).metadata();
    assert.deepEqual([width, height], [672 * 3, 384 * 2]);

    const motion = JSON.parse(await readFile(join(root, "motion.json")));
    const change = (edit) => writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, ...edit }));
    await change({ parts: { hand: [650, 200], rail: [760, 200] }, contacts: [["hand", "rail"]] });
    await look(scene((x, y, near) => (x > 600 && x < 700 && y > 150 && y < 250 ? 1 / 8 : near)));
    assert(lines.some((line) => /hand and rail/.test(line) && /can separate/.test(line)));
    await change({ lens: undefined });
    await assert.rejects(look(), /meets/);
  } finally {
    await rm(folder, { recursive: true });
  }
});
