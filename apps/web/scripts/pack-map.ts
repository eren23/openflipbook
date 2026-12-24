import JSZip from "jszip";
import type { WorldEntityGeo } from "@openflipbook/config";
import { buildWorldZip, type WorldExportNode } from "../lib/export-build";
import { readWorldArchive } from "../lib/world-import-archive";
import { prepareWorldImport } from "../lib/world-import-content";
import { MAP_IMAGE_FRAME } from "../lib/geo-tap";

export type Landmark = [string, string, number, number, number, number, string];

interface MapInput {
  key: string;
  title: string;
  date: string;
  source: Buffer;
  width: number;
  height: number;
  aspect: string;
  landmarks: Landmark[];
  imageModel?: string;
  promptAuthor?: string;
}

// Include the original map and its landmarks. Keep generated views and review records private.
export async function packMap({
  key,
  title,
  date,
  source,
  width,
  height,
  aspect,
  landmarks,
  imageModel = "original-map",
  promptAuthor = "manual",
}: MapInput) {
  const root = "city";
  const entities = landmarks.map(([id, label, x, y, w, h, visual]): WorldEntityGeo => ({
    id,
    label,
    visual,
    kind: "place",
    entity_id: null,
    source: "user",
    updated_at: date,
    identity_anchor: {
      node_id: root,
      image_key: root,
      bbox: { x_pct: x / width, y_pct: y / height, w_pct: w / width, h_pct: h / height },
    },
    identity_locked: true,
    confidence: 1,
    height: 0,
    state: {},
    pos: { x: ((x + w / 2) / width) * MAP_IMAGE_FRAME.w, y: ((y + h / 2) / height) * MAP_IMAGE_FRAME.h },
    footprint: { w: (w / width) * MAP_IMAGE_FRAME.w, d: (h / height) * MAP_IMAGE_FRAME.h },
  }));

  const nodes: WorldExportNode[] = [
    {
      id: root,
      parent_id: null,
      title,
      created_at: date,
      relation: "descend",
      query: title,
      bytes: source,
      content_type: "image/png",
      scale_tier: null,
      sources: [],
      click_in_parent: null,
      scene_view: { node_id: root, level: "map", observer: null, map_crop: MAP_IMAGE_FRAME, focus_id: null },
      metadata: {
        image_key: root,
        aspect_ratio: aspect,
        image_model: imageModel,
        prompt_author_model: promptAuthor,
      },
    },
  ];
  const map = { entities, updated_at: date, bounds: MAP_IMAGE_FRAME, schema_version: 1 };
  const pack = await buildWorldZip(nodes, map, [], [], [], [], undefined, [], [], [], [], {
    session_id: key + "_v1",
    captured_at: date,
    visibility: "owner",
    scene_heads: [],
    entity_registry: null,
    workspace: { title, resume_node_id: root },
    external_resources: [],
  });
  // Normalize ZIP timestamps so two conversions have the same receipt.
  const bundle = await JSZip.loadAsync(pack);
  bundle.forEach((_, file) => {
    file.date = new Date(date);
  });
  const bytes = await bundle.generateAsync({ type: "nodebuffer" });
  const plan = await prepareWorldImport(await readWorldArchive(bytes), "check_" + key);
  if (plan.preview.pages !== 1 || plan.uploads.length !== 1 || plan.preview.image_led_walks !== 0)
    throw new Error("Check the contents of the city archive.");
  return bytes;
}
