import type { Leaf } from "./book";
import { DEG, type Pose } from "./camera/track";

// The renderer uses YXZ Euler angles and looks down the negative Z axis.
export function pinhole(pose: Pose) {
  const pitch = (pose.tilt * DEG) / 2,
    yaw = (-pose.yaw * DEG) / 2;
  const s = Math.sin,
    c = Math.cos;
  const f = 360 / Math.tan((pose.fov * DEG) / 2);
  return {
    intrinsics: { width: 1280, height: 720, fx: f, fy: f, cx: 640, cy: 360 },
    extrinsics: {
      position: [pose.x, pose.height, pose.z],
      quaternion: [s(pitch) * c(yaw), c(pitch) * s(yaw), -s(pitch) * s(yaw), c(pitch) * c(yaw)],
      coordinateSystem: "rub",
    },
  };
}
export const studies = {
  reframe: "A new camera angle",
  edit: "A precise image change",
  object: "An object I can rotate",
  scene: "A place I can move through",
  motion: "A film between views",
};
export type Goal = keyof typeof studies;
export const options: Record<Goal, string> = {
  reframe:
    "Compare Qwen Multiple Angles with the local depth preview. Check which details change when the viewpoint shifts.",
  edit: "Nano Banana 3 can use a reference and an edit mask. Check the boundary of the selection against the original.",
  object:
    "Start with a clean object crop. Compare a TRELLIS.2 mesh with SAM 3D Objects. Inspect the back of the object and the texture before you place it.",
  scene:
    "Compare the depth of Depth Anything 3 (DA3Metric-Large, Apache 2.0) with Atlas posed views. A real location needs its own camera alignment. Only the hand-built scene has an authored coordinate system.",
  motion:
    "First save your camera views. The walking workflow requires reviewed start, intermediate and end frames. This file cannot submit a video job.",
};
function spatialInputs(page: Leaf, prompt: string, source: string) {
  const track = page.tracks?.layout ?? page.tracks?.garden;
  const cameras = track?.cameras.map((v) => pinhole(v.pose)) ?? [];
  return [
    { model: "depth-anything/DA3METRIC-LARGE", input: { image: source }, needs: "Run it on your computer. Give the focal length in pixels." },
    {
      model: "images2PosedRGBD",
      needs: "Upload the unposed references. Check the returned framing and depth.",
    },
    { model: "atlasGenerate", needs: "Supply posed RGBD context and targets in the same scene coordinates." },
    {
      model: "atlasChisel",
      ...(cameras.length
        ? {
            input: { prompt, targetFrames: cameras.map((camera) => ({ camera })) },
            frame: track?.scene === "layout" ? "authored layout" : "authored glasshouse",
          }
        : { needs: "Save cameras in the glasshouse or align new scene cameras first." }),
    },
  ];
}
export function planInputs(page: Leaf, goal: Goal, prompt: string, angle: number) {
  const source = "local:source";
  switch (goal) {
    case "reframe":
      return [
        {
          model: "fal-ai/qwen-image-edit-2511-multiple-angles",
          input: { image_urls: [source], horizontal_angle: angle, vertical_angle: 0, zoom: 5 },
        },
      ];
    case "edit":
      return [
        {
          model: "google/nano-banana-3/edit",
          input: { prompt, image_urls: [source], ...(page.rect ? { mask_url: "local:selection-mask" } : {}) },
        },
      ];
    case "object":
      return [
        { model: "fal-ai/trellis-2", input: { image_url: page.rect ? "local:crop" : source } },
        { model: "fal-ai/sam-3/3d-objects", needs: "Isolate the object and supply the mask." },
      ];
    case "scene":
      return spatialInputs(page, prompt, source);
    case "motion":
      return ["H3", "kling/v4/reference-to-video", "luma/agent/ray/v3.2/image-to-video"].map((model) => ({
        model,
        needs: "Use the reviewed motion comparison workflow. No frame has approval from this file.",
      }));
  }
}
