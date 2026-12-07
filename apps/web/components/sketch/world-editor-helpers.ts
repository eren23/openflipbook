import type {
  PlaceComponent,
  PlaceNetwork,
  PlaceSceneDefinition,
  PlaceSceneObject,
  PlaceSceneSnapshot,
  WorldEditProposal,
} from "@openflipbook/config";
import {
  emptyPlaceScene,
  gardenScene,
  newComponent,
  parsePlaceScene,
  sceneChanges,
} from "@/lib/place-scene";
import type { SketchState } from "@/lib/sketch-types";
import { ANKH_MAP, ankhStreetScene } from "@/lib/ankh-scene";
import { alignedDrumScene, type AlignmentProfile } from "@/lib/drum-alignment";
import {
  footprintsOverlap,
  resolveSceneObject,
  type FloorPlacement,
} from "@/lib/floor-placement";
import {
  WORLD_EDITOR_VIEWS,
  walkVideoViewIds,
  type WorldEditorView,
} from "@/lib/world-editor-selection";
import { routeParam, type WalkPose } from "@/lib/walk-position";
import type { WalkWaypoint } from "@/lib/walk-route";
import { networkView } from "@/lib/place-connections";

export interface Context {
  session_id: string;
  place_id: string;
  source_node_id: string | null;
  source_url: string | null;
  initial: PlaceSceneDefinition;
  scene: PlaceSceneSnapshot | null;
  history: PlaceSceneSnapshot[];
  drawing: SketchState | null;
  requested_source_node_id?: string;
  requested_source_url?: string;
}

export interface FloorEntry {
  building: PlaceSceneObject;
  floor: NonNullable<PlaceSceneObject["structure"]>["floors"][number];
}

export type DrawingElement = SketchState["scene"]["elements"][number];

const ALIGNMENT_PROFILES = new Set<string>([
  "original",
  "vertical_only",
  "shape_fit",
]);

export async function request(url: string, body?: unknown) {
  const init: RequestInit = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    : { cache: "no-store" };
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Could not load the place");
  return data;
}

export function buildDemoLoadResult(query: URLSearchParams): {
  ankh: boolean;
  initial: PlaceSceneDefinition;
  template: string;
  mode: WorldEditorView | null;
  context: Context;
} {
  const ankh = query.get("demo") === "ankh";
  const initial = ankh ? ankhStreetScene() : gardenScene();
  let mode: WorldEditorView | null = ankh ? "reference" : null;
  if (query.get("view") === "split") mode = "split";
  return {
    ankh,
    initial,
    template: ankh ? "ankh" : "garden",
    mode,
    context: {
      session_id: "demo",
      place_id: ankh ? "drum" : "garden",
      source_node_id: "",
      source_url: ankh ? ANKH_MAP : "",
      initial,
      scene: null,
      history: [],
      drawing: null,
    },
  };
}

export function buildNewWorldContext(): {
  initial: PlaceSceneDefinition;
  context: Context;
} {
  const initial = emptyPlaceScene();
  return {
    initial,
    context: {
      session_id: "",
      place_id: "place_root",
      source_node_id: null,
      source_url: null,
      initial,
      scene: null,
      history: [],
      drawing: null,
    },
  };
}

export async function fetchConnectedNetwork(data: Context): Promise<{
  network: PlaceNetwork | null;
  error: string;
  failed: boolean;
}> {
  if (!data.scene) return { network: null, error: "", failed: false };
  try {
    const result = await request(
      `/api/world/${data.session_id}/places/${data.place_id}/connections`
    );
    const connected = result.network as PlaceNetwork | null;
    const chunkRevision = connected?.chunks.find(
      (c) => c.scene.place_id === data.place_id
    )?.scene.revision;
    if (connected && chunkRevision !== data.scene.revision) {
      throw new Error(
        "Place changed while loading connected areas. Reload."
      );
    }
    return { network: connected, error: "", failed: false };
  } catch (e) {
    return {
      network: null,
      error: (e as Error).message,
      failed: true,
    };
  }
}

export function prepareInitialScene(
  data: Context,
  query: URLSearchParams
): { initial: PlaceSceneDefinition; templateUpdate: string | null } {
  if (data.scene) return { initial: data.initial, templateUpdate: null };
  if (query.get("template") !== "drum") {
    return { initial: data.initial, templateUpdate: "empty" };
  }
  const rawProfile = query.get("profile") ?? "";
  const profile: AlignmentProfile = ALIGNMENT_PROFILES.has(rawProfile)
    ? (rawProfile as AlignmentProfile)
    : "shape_fit";
  data.initial = ankhStreetScene();
  const initial = alignedDrumScene(data.initial, profile).definition;
  initial.material_pack = "ankh-street-v1";
  const tavern = initial.objects.find((o) => o.kind === "tavern");
  if (tavern) {
    tavern.roof_material =
      query.get("roof") === "teal" ? "teal" : "terracotta";
  }
  return { initial, templateUpdate: "ankh" };
}

export function resolveLoadedViewMode(params: {
  requestedMode: WorldEditorView | null;
  sourceUrl: string | null;
  connectedFailed: boolean;
  hasMaterialPack: boolean;
}): WorldEditorView {
  const { requestedMode, sourceUrl, connectedFailed, hasMaterialPack } = params;
  const isValid =
    requestedMode !== null &&
    WORLD_EDITOR_VIEWS.includes(requestedMode) &&
    (requestedMode !== "reference" || Boolean(sourceUrl)) &&
    (requestedMode !== "walk" || !connectedFailed);
  if (isValid) return requestedMode;
  return hasMaterialPack ? "orbit" : "plan";
}

function buildHandoffPose(
  data: Context,
  route: WalkWaypoint[],
  imageLed: boolean
): WalkPose | null {
  const firstPoint = route[0];
  if (imageLed || !firstPoint || !data.scene) return null;
  return {
    version: 1,
    place_id: data.place_id,
    scene_revision: data.scene.revision,
    position: { x: firstPoint.x, y: 0.82, z: firstPoint.z },
    yaw: firstPoint.yaw,
    pitch: 0,
  };
}

function shiftRouteToNetwork(
  route: WalkWaypoint[],
  connected: PlaceNetwork | null,
  placeId: string
): WalkWaypoint[] | null {
  if (!route.length) return null;
  const chunk = connected
    ? networkView(connected, placeId).chunks.find(
        (c) => c.scene.place_id === placeId
      )
    : undefined;
  const offsetX = chunk?.x ?? 0;
  const offsetZ = chunk?.z ?? 0;
  return route.map((p) => ({ ...p, x: p.x + offsetX, z: p.z + offsetZ }));
}

function parseHandoffRoute(
  data: Context,
  query: URLSearchParams,
  requestedMode: WorldEditorView | null,
  hasConnectedScene: boolean,
  imageLed: boolean
): WalkWaypoint[] {
  if (!hasConnectedScene || !data.scene) return [];
  if (requestedMode !== "walk" && !imageLed) return [];
  return routeParam(query.get("route") ?? "", data.scene.definition);
}

export function buildLoadedHandoff(params: {
  data: Context;
  query: URLSearchParams;
  requestedMode: WorldEditorView | null;
  connected: PlaceNetwork | null;
  connectedFailed: boolean;
}): {
  imageLed: boolean;
  savedWalkViews: string[];
  walkFirstView: string | null;
  handoffPose: WalkPose | null;
  handoff: WalkWaypoint[] | null;
  tour: boolean;
} {
  const { data, query, requestedMode, connected, connectedFailed } = params;
  const hasConnectedScene = Boolean(data.scene) && !connectedFailed;
  const imageLed =
    hasConnectedScene && query.get("workflow") === "illustrated-walk";
  const route = parseHandoffRoute(
    data,
    query,
    requestedMode,
    hasConnectedScene,
    imageLed
  );
  const savedWalkViews = walkVideoViewIds(query.get("walk_views"));
  if (!imageLed && query.has("route")) {
    const url = new URL(window.location.href);
    url.searchParams.delete("route");
    window.history.replaceState(null, "", url);
  }
  return {
    imageLed,
    savedWalkViews,
    walkFirstView: imageLed ? (savedWalkViews[0] ?? null) : null,
    handoffPose: buildHandoffPose(data, route, imageLed),
    handoff: shiftRouteToNetwork(route, connected, data.place_id),
    tour: !imageLed && route.length > 0,
  };
}

function buildExclusiveGrid(
  width: number,
  depth: number
): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  for (let z = 1; z < depth; z += 1) {
    for (let x = 1; x < width; x += 1) {
      points.push({ x, z });
    }
  }
  return points;
}

function buildMeshGrid(
  width: number,
  depth: number
): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  for (let z = 2; z <= depth - 2; z += 2) {
    for (let x = 2; x <= width - 2; x += 2) {
      points.push({ x, z });
    }
  }
  return points;
}

function overlapsOutdoorObjects(
  definition: PlaceSceneDefinition,
  candidate: PlaceSceneObject,
  ignoreId?: string
): boolean {
  return definition.objects.some(
    (o) =>
      o.id !== ignoreId &&
      !o.placement &&
      o.kind !== "path" &&
      footprintsOverlap(candidate, o, 0.2)
  );
}

function tryParseWithReplacement(
  definition: PlaceSceneDefinition,
  objectId: string,
  replacement: PlaceSceneObject
): PlaceSceneDefinition | null {
  try {
    return parsePlaceScene({
      ...definition,
      objects: definition.objects.map((o) =>
        o.id === objectId ? replacement : o
      ),
    });
  } catch {
    return null;
  }
}

export function findOutdoorGroundRelocation(
  definition: PlaceSceneDefinition,
  object: PlaceSceneObject
): PlaceSceneDefinition | null {
  const resolved = resolveSceneObject(definition, object);
  const ground: PlaceSceneObject = {
    ...object,
    x: resolved.x,
    z: resolved.z,
    heading: resolved.heading,
  };
  delete ground.placement;
  const heading = Math.atan2(Math.sin(ground.heading), Math.cos(ground.heading));
  const candidates = [
    { x: ground.x, z: ground.z },
    ...buildExclusiveGrid(definition.width, definition.depth),
  ];
  for (const point of candidates) {
    const next = { ...ground, ...point, heading };
    if (overlapsOutdoorObjects(definition, next, object.id)) continue;
    const parsed = tryParseWithReplacement(definition, object.id, next);
    if (parsed) return parsed;
  }
  return null;
}

function tryParseWithAddition(
  definition: PlaceSceneDefinition,
  addition: PlaceSceneObject
): PlaceSceneDefinition | null {
  try {
    return parsePlaceScene({
      ...definition,
      objects: [...definition.objects, addition],
    });
  } catch {
    return null;
  }
}

export function findOutdoorMeshPlacement(
  definition: PlaceSceneDefinition,
  meshObject: PlaceSceneObject
): PlaceSceneDefinition | null {
  const candidates = buildMeshGrid(definition.width, definition.depth);
  for (const point of candidates) {
    meshObject.x = point.x;
    meshObject.z = point.z;
    if (overlapsOutdoorObjects(definition, meshObject)) continue;
    const parsed = tryParseWithAddition(definition, meshObject);
    if (parsed) return parsed;
  }
  return null;
}

export function extractBindableShapes(
  drawing: SketchState | null | undefined
): DrawingElement[] {
  if (!drawing) return [];
  return drawing.scene.elements.filter(
    (e) =>
      !e.id.startsWith("ofb-") &&
      !["frame", "image", "text"].includes(e.type) &&
      !e.isDeleted &&
      e.customData?.role !== "mask"
  );
}

export function buildComponentForAdd(
  kind: PlaceComponent,
  definition: PlaceSceneDefinition,
  element: DrawingElement | undefined,
  drawing: SketchState | null | undefined
): PlaceSceneObject {
  const base = newComponent(kind, definition.width / 2, definition.depth / 2);
  if (!element || !drawing) return base;
  return {
    ...base,
    drawing_element_id: element.id,
    x:
      ((element.x + element.width / 2) / drawing.frame.width) *
      definition.width,
    z:
      ((element.y + element.height / 2) / drawing.frame.height) *
      definition.depth,
    width: Math.max(
      0.1,
      (Math.abs(element.width) / drawing.frame.width) * definition.width
    ),
    depth: Math.max(
      0.1,
      (Math.abs(element.height) / drawing.frame.height) * definition.depth
    ),
    heading: typeof element.angle === "number" ? element.angle : 0,
  };
}

export function buildTemplateDefinition(
  templateName: string,
  ankhDemo: boolean,
  initial: PlaceSceneDefinition
): PlaceSceneDefinition {
  if (templateName === "ankh") {
    return ankhDemo ? initial : ankhStreetScene();
  }
  const garden = gardenScene();
  if (templateName === "garden") return garden;
  return { ...garden, label: "New place", objects: [] };
}

export function listProposalChanges(
  context: Context,
  definition: PlaceSceneDefinition,
  proposal: WorldEditProposal
): string[] {
  if (!context.scene && definition.material_pack) {
    return [
      ...proposal.changes,
      ...sceneChanges(context.initial, proposal.definition),
    ];
  }
  return proposal.changes;
}

export function listSceneFloors(
  definition: PlaceSceneDefinition | null
): FloorEntry[] {
  if (!definition) return [];
  return definition.objects.flatMap(
    (building) =>
      building.structure?.floors.map((floor) => ({ building, floor })) ?? []
  );
}

export function shouldDisableWalkTab(params: {
  positionReady: boolean;
  networkError: string;
  dirty: boolean;
  network: PlaceNetwork | null;
  definition: PlaceSceneDefinition;
}): boolean {
  if (!params.positionReady || Boolean(params.networkError)) return true;
  if (!params.dirty) return false;
  return (
    Boolean(params.network) ||
    params.definition.objects.some((o) => o.kind === "building" && o.asset_id)
  );
}

export function deriveAssetBases(
  context: Context | null,
  demo: boolean
): { meshBase: string | undefined; materialBase: string | undefined } {
  if (!context?.session_id || demo) {
    return { meshBase: undefined, materialBase: undefined };
  }
  const encoded = encodeURIComponent(context.session_id);
  return {
    meshBase: `/api/world/${encoded}/meshes`,
    materialBase: `/api/world/${encoded}/materials`,
  };
}

export function deriveSceneSelectionState(
  definition: PlaceSceneDefinition | null,
  selected: string | null,
  floorId: string
): {
  object: PlaceSceneObject | undefined;
  floors: FloorEntry[];
  activeFloor: FloorEntry | undefined;
  placement: FloorPlacement | undefined;
} {
  const object = definition?.objects.find((o) => o.id === selected);
  const floors = listSceneFloors(definition);
  const activeFloor = floors.find((f) => f.floor.id === floorId);
  const placement = activeFloor
    ? { building_id: activeFloor.building.id, floor_id: activeFloor.floor.id }
    : undefined;
  return { object, floors, activeFloor, placement };
}

function isSceneDirty(
  context: Context | null,
  definition: PlaceSceneDefinition | null
): boolean {
  if (!context || !definition) return false;
  return sceneChanges(context.scene?.definition ?? null, definition).length > 0;
}

function isAnkhRouteAvailable(
  ankhDemo: boolean,
  template: string,
  context: Context | null,
  definition: PlaceSceneDefinition | null
): boolean {
  if (!ankhDemo || template !== "ankh" || !context || !definition) return false;
  return sceneChanges(context.initial, definition).length === 0;
}

function formatSavedIdentity(context: Context | null): string {
  const scene = context?.scene;
  return `${context?.session_id}:${context?.place_id}:${scene?.id}:${scene?.revision}`;
}

export function deriveSceneFlags(params: {
  context: Context | null;
  definition: PlaceSceneDefinition | null;
  demo: boolean;
  ankhDemo: boolean;
  template: string;
}) {
  const { context, definition, demo, ankhDemo, template } = params;
  const endpoint = context
    ? `/api/world/${context.session_id}/places/${context.place_id}/scene`
    : "";
  const walkSessionId = !demo && context?.scene ? context.session_id : null;
  return {
    dirty: isSceneDirty(context, definition),
    routeAvailable: isAnkhRouteAvailable(ankhDemo, template, context, definition),
    endpoint,
    walkSessionId,
    savedIdentity: formatSavedIdentity(context),
  };
}
