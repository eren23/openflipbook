import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Matrix4, Quaternion, Vector3 } from "three";
import { sha256 } from "../image-led-preview-gate.mjs";

// These hashes bind the camera axes and lens below to the Accord vio03 iPhone recording.
const files = {
  "arkit.tum": "2899a3ddb04d109ae6a3810b65675ac88a88b2270780a1e760958a6701ff08ae",
  "sensor.yaml": "cde5f82583dda0d7e2b23c9a18d3741ebc0473536c84eb13c979cd518afc8aa7",
  "frames.csv": "1413e8b781a90eedab548742c310dff1add5f2f5e2aa7445767bef2ae47ae30f",
  "courtyard.part": "47a468e486cd09f2bc805f54600f2cb9087a6326c5f9f8343171621f67a92534",
};
const cameraInBody = new Matrix4().set(0, -1, 0, 0, -1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1);
const unit = new Vector3(1, 1, 1);
const fps = 24;
const lead = 32;
const credit = "Mahmoud et al. (2026), Accord, ITMO BE2R. https://arxiv.org/abs/2611.25279";
const license = "https://creativecommons.org/licenses/by/4.0/";
const data = "https://huggingface.co/datasets/BE2R/accord-phone-rig";

export function readTrack(text) {
  const rows = text
    .trim()
    .split("\n")
    .filter((line) => !line.startsWith("#"));
  let prev = -Infinity;
  return rows.map((line, index) => {
    const values = line.trim().split(/\s+/).map(Number);
    assert(values.length === 8 && values.every(Number.isFinite));
    const [time, x, y, z, ...rotation] = values;
    assert(time > prev, "Use strictly increasing times.");
    prev = time;
    const q = new Quaternion(...rotation);
    assert(Math.abs(q.length() - 1) < 0.001);
    return { time, p: new Vector3(x, y, z), q: q.normalize(), index };
  });
}

export function poseAt(track, time) {
  const i = track.findIndex((s) => s.time >= time);
  assert(i >= 0 && time >= track[0].time, "Choose a time inside the recording.");
  const b = track[i],
    a = track[Math.max(i - 1, 0)];
  const dt = b.time - a.time;
  assert(dt < 0.1, "Do not interpolate across a tracking gap.");
  const u = dt ? (time - a.time) / dt : 0;
  const p = a.p.clone().lerp(b.p, u);
  const rotation = a.q.clone().slerp(b.q, u);
  const pose = new Matrix4().compose(p, rotation, unit).multiply(cameraInBody);
  const axis = new Vector3().setFromMatrixColumn(pose, 2);
  const source = u > 0.5 ? b : a;
  return { pose, p, source: source.index, error: source.time - time, yaw: Math.atan2(axis.x, -axis.z) };
}

export function describe(samples) {
  const first = samples[0];
  const s = Math.sin(first.yaw),
    c = Math.cos(first.yaw);
  return samples.map(({ p, yaw, source, error }, index) => {
    const { x, y, z } = p.clone().sub(first.p);
    const turn = yaw - first.yaw;
    return {
      index,
      seconds: index / fps,
      source,
      error,
      right: x * c + z * s,
      forward: x * s - z * c,
      height: y,
      turn: (Math.atan2(Math.sin(turn), Math.cos(turn)) * 180) / Math.PI,
    };
  });
}

// OpenCV uses positive Z forward and positive Y down.
function cameraMatrices(samples) {
  const inverse = samples[0].pose.clone().invert();
  return samples.map(({ pose }) => {
    const relative = inverse.clone().multiply(pose);
    assert(Math.abs(relative.determinant() - 1) < 1e-6);
    const m = relative.transpose().toArray();
    return [0, 4, 8, 12].map((j) => m.slice(j, j + 4));
  });
}

// A constant camera mount changes the viewing angle without changing the walking path.
export function alignCamera(samples, pitch) {
  const first = samples[0];
  const aim = new Matrix4()
    .makeRotationY(-first.yaw)
    .multiply(new Matrix4().makeRotationX(Math.PI + pitch))
    .setPosition(first.p);
  const mount = first.pose.clone().invert().multiply(aim);
  const matrices = cameraMatrices(samples.map(({ pose }) => ({ pose: pose.clone().multiply(mount) })));
  matrices[0] = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  return matrices;
}

// WorldPlay takes one pose per four frames.
export function worldPlay(samples) {
  assert.equal(samples.length, 125);
  const poses = cameraMatrices(samples);
  const result = {};
  for (let i = 0; i < samples.length; i += 4) {
    const extrinsic = poses[i];
    // Center a 640 by 360 crop for the 16:9 model input. Keep the phone's estimated focal length.
    result[i / 4] = {
      extrinsic,
      K: [
        [477.6982, 0, 320],
        [0, 477.6982, 180],
        [0, 0, 1],
      ],
    };
  }
  return result;
}

function jpegSequence(bytes, names, samples) {
  // The range starts inside a JPEG. Its first complete TAR header starts at byte 78848.
  const pictures = new Map();
  for (let at = 78848; at + 512 < bytes.length;) {
    const name = bytes.toString("ascii", at, at + 100).split("\0")[0];
    const size = parseInt(bytes.toString("ascii", at + 124, at + 136), 8);
    assert(Number.isSafeInteger(size) && size > 0 && size < 1_000_000);
    const end = at + 512 + size;
    if (end > bytes.length) break;
    pictures.set(name, bytes.subarray(at + 512, end));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return Buffer.concat(
    samples.map(({ source }) => {
      const frame = pictures.get("data/" + names[source]);
      assert(frame && frame.readUInt16BE() === 0xffd8 && frame.readUInt16BE(frame.length - 2) === 0xffd9);
      return frame;
    }),
  );
}

async function build(root) {
  async function load(name) {
    const bytes = await readFile(resolve(root, name));
    assert.equal(sha256(bytes), files[name], "Check the original " + name);
    return bytes;
  }
  await load("sensor.yaml");
  const track = readTrack((await load("arkit.tum")).toString());
  const names = (await load("frames.csv"))
    .toString()
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split(",")[1]);
  assert.equal(track.length, names.length);
  track.forEach(({ time, index }) => assert(Math.abs(parseInt(names[index], 10) / 1e9 - time) < 1e-6));
  const samples = Array.from({ length: 125 }, (_, i) => poseAt(track, track[3548].time + (i - lead) / fps));
  const center = samples.slice(lead, lead + 73);
  const frames = describe(center);
  const jpeg = jpegSequence(await load("courtyard.part"), names, center);
  const filename = resolve(root, "courtyard.mp4");
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-framerate",
      "24",
      "-vcodec",
      "mjpeg",
      "-i",
      "pipe:0",
      "-an",
      "-threads",
      "1",
      "-c:v",
      "libx264",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-metadata",
      "artist=" + credit,
      "-metadata",
      "comment=" + data + " vio03. Excerpt at 24 fps. " + license,
      filename,
    ],
    { input: jpeg },
  );
  const save = (file, value) => writeFile(resolve(root, file), JSON.stringify(value, null, 2) + "\n");
  await save("worldplay.json", worldPlay(samples));
  await save("motion.json", {
    credit,
    license,
    data,
    sequence: "vio03",
    fps,
    lead,
    description:
      "ARKit estimates. The 73 video frames match frames 32 through 104 of the 125-frame pose trial.",
    clip_sha256: sha256(await readFile(filename)),
    frames,
  });
  console.log(
    frames.at(-1),
    "Maximum frame mismatch in ms",
    Math.max(...frames.map((f) => Math.abs(f.error))) * 1000,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await build(resolve(process.argv[2]));
