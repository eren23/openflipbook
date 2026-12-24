// A reviewer for the tests. It reads the request like a real reviewer and answers without looking.
import { readFileSync, writeFileSync } from "node:fs";

// A reviewer must not be able to spend money.
for (const name of ["FAL_KEY", "MONGODB_URI"]) if (process.env[name]) throw new Error("Keep " + name + " from the reviewer.");
const request = readFileSync(0, "utf8");
const [, judge_id] = request.match(/Your name is ([a-z0-9-]+)\./);
const [, scope] = request.match(/Your scope is ([a-z_]+)\./);
const [, stage] = request.match(/Read ([a-z0-9-]+)-review\.md/);
const json = (name) => JSON.parse(readFileSync(name));
const save = (name, value) => writeFileSync(name, JSON.stringify(value), { flag: "wx" });
const evidence = "The stand-in reviewer checked the names of the files only.";
const written_at = Date.now(); // Two reviews never have the same bytes.
const fails = process.env.STAND_IN_FAIL === stage + " " + scope;
const verdict = fails ? "FAIL" : "PASS";

function pictures(id) {
  const base = json(id + ".base.json");
  const sheets = json(id + "-sheets.json");
  const building = { seen_as: evidence, source_diffs: [], predecessor_diffs: [], verdict };
  const positions = base.candidates.map((c, i) => ({
    position: c.position,
    candidate_sha256: c.sha256,
    native_sha256: c.sha256,
    predecessor_sha256: base.candidates[i - 1]?.sha256 ?? null,
    verdict,
    evidence,
    ...(scope === "source_identity" && {
      comparison_sheets: sheets[i],
      buildings: Object.fromEntries(base.references.map(({ id: name }) => [name, building])),
    }),
  }));
  const { binding_sha256 } = base;
  save(id + "-" + scope + ".json", { kind: "image-led-preview-judge-v2", judge_id, scope, binding_sha256, positions, written_at });
}

function footage(id) {
  const { clips, binding_sha256 } = json(id + ".base.json");
  const entries = clips.map((c) => ({
    id: c.id,
    video_sha256: c.raw.sha256,
    start_sha256: c.start.sha256,
    end_sha256: c.end.sha256,
    playback_sha256: c.playback.sha256,
    checkpoint_sha256s: c.checkpoints.map((s) => s.sha256),
    verdict,
    temporal_verdict: "PASS",
    evidence,
    temporal_evidence: evidence,
    inspection: {
      method: "complete-decoded-frame-sequence",
      frame_count: c.decoded_sequence.frames.length,
      adjacent_progression_checked: true,
      joins_checked: true,
      native_samples: c.samples.map((s) => ({ index: s.index, time_seconds: s.time_seconds, image_sha256: s.image.sha256 })),
      contact_sheet_sha256s: c.decoded_sequence.contact_sheets.map((s) => s.image.sha256),
    },
  }));
  save(id + "-" + scope + ".json", { kind: "image-led-video-preview-judge-v1", judge_id, scope, binding_sha256, clips: entries, written_at });
}

if (stage === "route-phone") {
  pictures("phone-stops");
  footage(stage);
} else pictures(stage);
