import { hasWalkableMap } from "./play-url";
import { createHash } from "node:crypto";
import { getDb, getSessionRootNode } from "./db";
import type { SceneDoc } from "./place-scene-store";
import { buildDemoCityInput, compileUnifiedWorld, type UnifiedCitySpec } from "./unified-world";
import { getWorldMap } from "./world-map";
import { getWorldState } from "./world";

function bindGeometry(spec: UnifiedCitySpec) {
  const { landmarks, streets, houses, wallRadiusM } = spec;
  const revision = createHash("sha256").update(JSON.stringify([2, landmarks, streets, houses, wallRadiusM])).digest("hex");
  return { ...spec, revision };
}

export async function readWalkSpec(sessionId: string) {
  if (sessionId === "demo") return bindGeometry(compileUnifiedWorld(buildDemoCityInput()));
  const db = await getDb();
  const [map, state, root, placeScenes] = await Promise.all([
    getWorldMap(sessionId), getWorldState(sessionId), getSessionRootNode(sessionId),
    db.collection<SceneDoc>("place_scenes").find({ session_id: sessionId }).toArray(),
  ]);
  if (!map || !hasWalkableMap(map.entities)) return null;
  return bindGeometry(compileUnifiedWorld({
    sessionId, title: root?.page_title ?? placeScenes[0]?.definition.label ?? "World",
    bounds: map.bounds, geoEntities: map.entities, codexEntities: state?.entities,
    placeScenes, rootImageUrl: root ? "/api/image/" + encodeURIComponent(root.id) : null,
  }));
}
