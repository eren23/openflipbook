import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import { alignCamera, describe, poseAt, readTrack } from "../map-walk/courtyard.mjs";
import { sha256 } from "../image-led-preview-gate.mjs";

const fps = 24;
export const trackHash = "2899a3ddb04d109ae6a3810b65675ac88a88b2270780a1e760958a6701ff08ae";

// See phone-walk.md for the source and the license.
export async function recording() {
  const data = gunzipSync(await readFile(new URL("phone-walk.tum.gz", import.meta.url)));
  assert.equal(sha256(data), trackHash, "Check the phone recording.");
  return readTrack(data.toString());
}

// Prefer a forward walk with small head turns.
function walkScore(samples) {
  const values = describe(samples);
  let cost = 0;
  for (let i = 1; i < values.length; i++) {
    const current = values[i],
      prev = values[i - 1];
    const advance = current.forward - prev.forward;
    if (advance <= 0) return Infinity;
    cost += Math.abs(current.right) + Math.abs(current.turn) / 10 + Math.abs(advance - 0.5);
  }
  return cost;
}

function calmestWalk(track, seconds) {
  let cost = Infinity,
    start;
  for (let i = 0; i < track.length && track[i].time + seconds < track.at(-1).time; i += 12) {
    const t = track[i].time;
    let j = Math.max(1, i);
    while (track[j - 1].time < t + seconds && track[j].time - track[j - 1].time < 0.1) j++;
    if (track[j - 1].time < t + seconds) continue;
    const samples = Array.from({ length: seconds * 2 + 1 }, (_, j) => poseAt(track, t + j / 2));
    const score = walkScore(samples);
    if (score < cost) {
      start = i;
      cost = score;
    }
  }
  assert(Number.isInteger(start), "Find a continuous forward walk in the recording.");
  return start;
}

export function selectWalk(track, seconds, start = calmestWalk(track, seconds)) {
  const samples = Array.from({ length: seconds * fps + 1 }, (_, i) =>
    poseAt(track, track[start].time + i / fps),
  );
  return { start, samples };
}

function interp(values, time) {
  const j = Math.min(Math.floor(time), values.length - 2);
  const a = values[j],
    b = values[j + 1],
    u = time - j;
  return a + (b - a) * u * u * (3 - 2 * u);
}

const up = new Vector3(0, 1, 0);

// Keep the planned heading. Use only a part of the other phone rotation.
function steady(pose, heading, rotation) {
  const phone = new Quaternion().setFromRotationMatrix(pose);
  return pose.makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(up, heading).slerp(phone, rotation));
}

// The first picture can look down, up or to the side. Turn the view between the stops and keep the walk level.
function lookAround(poses, stride, looks) {
  const { degToRad } = MathUtils;
  const views = looks.map(({ yaw_degrees, pitch_degrees }) =>
    new Quaternion().setFromEuler(new Euler(degToRad(pitch_degrees), degToRad(yaw_degrees), 0, "YXZ")),
  );
  const start = new Matrix4().makeRotationFromQuaternion(views[0].clone().invert());
  return poses.map((pose, i) => {
    if (!i) return new Matrix4();
    const leg = Math.min(Math.floor(i / stride), views.length - 2);
    const view = views[leg + 1].clone().slerp(views[leg], interp([1, 0], i / stride - leg));
    return pose.multiply(new Matrix4().makeRotationFromQuaternion(view)).premultiply(start);
  });
}

// Walk along the drawn line. During one second around each stop, the walk turns into the next part.
function alongLine(raw, relative, stride, drift) {
  const last = Math.max(1, relative.length - 2);
  let x = 0,
    z = 0,
    before = 0;
  return raw.map((rows, i) => {
    const time = i / stride;
    const stop = Math.max(1, Math.min(last, Math.round(time)));
    const turned = Math.max(0, Math.min(1, ((time - stop) * stride) / fps + 0.5));
    const way = interp([relative[stop - 1], relative[stop]], turned);
    const step = rows[2][3] - before,
      sway = rows[0][3] - interp(drift, time);
    before = rows[2][3];
    x += Math.sin(way) * step;
    z += Math.cos(way) * step;
    return [x + Math.cos(way) * sway, rows[1][3], z - Math.sin(way) * sway];
  });
}

// The first three films moved ahead and slid to the side. This is only good for small turns. Their requests must stay the same.
function slideAside(raw, relative, stride, drift) {
  const n = relative.length - 1;
  const offsets = [0];
  for (let i = 0; i < n; i++) offsets.push(offsets[i] + (Math.sin(relative[i]) * raw.at(-1)[2][3]) / n);
  return raw.map((rows, i) => {
    const time = i / stride;
    return [rows[0][3] - interp(drift, time) + interp(offsets, time), rows[1][3], rows[2][3]];
  });
}

// Map bearings guide the model. They do not measure camera angles on the ground.
// A painting can be deeper than the map. Then use only a part of each map turn.
export function followRoute(samples, checkpoints, { rotation = 1, turn = 1, first_view, looks, slide = false } = {}) {
  assert(checkpoints.length >= 2);
  const level = { yaw_degrees: 0, pitch_degrees: 0 };
  const views = looks ?? (first_view && checkpoints.map((_, i) => (i ? level : first_view)));
  assert(!views || views.length === checkpoints.length, "Give one view for each stop.");
  assert(rotation >= 0 && rotation <= 1, "Use a phone rotation from 0 to 1.");
  assert(turn >= 0 && turn <= 1, "Use a map turn from 0 to 1.");
  const raw = alignCamera(samples, 0);
  const n = checkpoints.length - 1;
  const stride = (raw.length - 1) / n;
  assert(Number.isInteger(stride) && stride > 0);
  const yaw = checkpoints.map(({ heading_degrees }) => MathUtils.degToRad(heading_degrees));
  const relative = yaw.map((a) => Math.atan2(Math.sin(a - yaw[0]), Math.cos(a - yaw[0])) * turn);
  assert(relative.every((a) => Math.abs(a) < Math.PI / 2), "Keep each turn below 90 degrees from the first leg.");
  assert(raw.at(-1)[2][3] > 0, "Choose a part of the recording that walks forward.");
  const drift = checkpoints.map((_, i) => raw[i * stride][0][3]);
  const headings = checkpoints.map((_, i) => Math.atan2(raw[i * stride][0][2], raw[i * stride][2][2]));
  const places = (slide ? slideAside : alongLine)(raw, relative, stride, drift);
  const poses = raw.map((rows, i) => {
    const time = i / stride;
    const heading = interp(relative, time);
    const target = heading - interp(headings, time);
    const pose = new Matrix4().makeRotationY(target).multiply(new Matrix4().set(...rows.flat()));
    if (rotation < 1) steady(pose, heading, rotation);
    pose.setPosition(...places[i]);
    return pose;
  });
  return (views ? lookAround(poses, stride, views) : poses).map((pose) => {
    const m = pose.transpose().toArray();
    return [0, 4, 8, 12].map((j) => m.slice(j, j + 4));
  });
}

const street = [
  "The foreground passes more quickly than the far buildings. Keep distinct depth between near and distant landmarks.",
  "Keep all architecture and fixtures stable, the path empty and the original paint, light and weather consistent. No edits or text.",
];

// The closing lines describe a street. The settings of a room give their own lines.
export function walkPrompt({ steps, scene = street }) {
  return [
    "One continuous first-person walk on foot at eye level. Use the supplied camera motion and a fixed lens.",
    ...steps,
    ...scene,
  ].join(" ");
}

// The pictures go to the model in this order: the map, the route, one crop for each landmark and the style.
export function picturePrompt({ view, rules = [], references, style }) {
  const last = references.length + 3;
  return [
    "Paint one new landscape picture in 16:9. A person stands on the ground and looks along the way at eye level.",
    view,
    "Image 1 is the complete map. Image 2 enlarges the route on the map. Paint only the view from marker 1 in the direction of marker 2.",
    ...references.map(({ label }, i) => "Image " + (i + 3) + " is " + label + " on the map."),
    style ? "Image " + last + " shows only the paint style. Ignore its scene." : "Use the paint style, the light and the colors of the map.",
    ...rules,
    "Keep the shape and the position of each building from the map, with the number of its doors, windows and towers.",
    "Leave out the route line, markers, labels, letters and the paper of the map. Do not paint a view from above.",
  ].join(" ");
}

// The provider counts travel in units of the nearest depth in the first picture.
// The depth step measures this value in the units of the recording. The first two films used the default.
export function poseScale({ nearest = (2 * 1.6 * ((477.6982 * 1672) / 640)) / 941 }) {
  assert(nearest > 0.5 && nearest < 100, "Check the nearest depth of the picture.");
  return 1 / nearest;
}
