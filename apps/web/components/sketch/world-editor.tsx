"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PlaceComponent,
  PlaceNetwork,
  PlaceSceneDefinition,
  PlaceSceneObject,
  WorldEditProposal,
} from "@openflipbook/config";
import {
  footprintComponent,
  newComponent,
  parsePlaceScene,
  sceneChanges,
} from "@/lib/place-scene";
import type { MeshJob } from "@/lib/mesh-asset";
import { useWalkPosition } from "@/hooks/useWalkPosition";
import {
  FURNISHINGS,
  bindObjectToFloor,
  findFloorPlacement,
  validateFloorPlacements,
} from "@/lib/floor-placement";
import { validateRoomCirculation } from "@/lib/room-circulation";
import {
  proportionalMeshDimensions,
  resizeMesh,
  type MeshDimensions,
} from "@/lib/mesh-dimensions";
import {
  orientedMeshDimensions,
  reorientMesh,
  type MeshOrientation,
} from "@/lib/mesh-orientation";
import { duplicateMesh, replaceMeshAsset } from "@/lib/mesh-placement";
import { proposeMeshShell, removeMeshShell } from "@/lib/mesh-shell";
import type { CaptureMotion } from "./place-camera-motion";
import type {
  CapturePlaceView,
  RefreshPlaceView,
  SavedPlaceView,
} from "@/lib/place-view";
import {
  worldEditorHref,
  worldEditorSelection,
  type WorldEditorView,
} from "@/lib/world-editor-selection";
import type { WalkPose } from "@/lib/walk-position";
import type { WalkWaypoint } from "@/lib/walk-route";
import ConnectedWorldMap from "./connected-world-map";
import s from "./world-editor.module.css";
import {
  buildComponentForAdd,
  buildDemoLoadResult,
  buildLoadedHandoff,
  buildNewWorldContext,
  deriveAssetBases,
  deriveSceneFlags,
  deriveSceneSelectionState,
  extractBindableShapes,
  fetchConnectedNetwork,
  findOutdoorGroundRelocation,
  findOutdoorMeshPlacement,
  prepareInitialScene,
  request,
  resolveLoadedViewMode,
  type Context,
} from "./world-editor-helpers";
import {
  WorldEditorBanners,
  WorldEditorHeader,
  WorldEditorStage,
} from "./world-editor-stage";
import { WorldEditorInspector } from "./world-editor-inspector";

function buildMeasuredMeshObject(
  size: MeshDimensions,
  assetId: string,
  prompt: string
): PlaceSceneObject {
  const object: PlaceSceneObject = {
    ...newComponent("mesh", 0, 0),
    ...proportionalMeshDimensions(size, { width: 3, height: 3, depth: 3 }),
    mesh_scale: "uniform",
    asset_id: assetId,
    label: prompt.slice(0, 100),
  };
  if (object.width < 0.1 || object.depth < 0.1 || object.height < 0.01) {
    throw new Error(
      "This mesh is too thin for the current placement limits at 3 m. Its proportions have not been changed."
    );
  }
  return object;
}

export default function WorldEditor() {
  const [context, setContext] = useState<Context | null>(null);
  const [definition, setDefinition] = useState<PlaceSceneDefinition | null>(null);
  const [newWorld, setNewWorld] = useState(false);
  const liveDefinition = useRef(definition);
  liveDefinition.current = definition;
  const meshPending = useRef(false);
  const forkPending = useRef<{
    source: string;
    body: { node_id: string | null; request_id: string };
  } | null>(null);
  const [measuringMesh, setMeasuringMesh] = useState(false);
  const [capture, setCapture] = useState<CapturePlaceView | null>(null);
  const [refreshView, setRefreshView] = useState<RefreshPlaceView | null>(null);
  const onRefreshReady = useCallback(
    (next: RefreshPlaceView | null) => setRefreshView(() => next),
    []
  );
  const [loadView, setLoadView] = useState<
    { requestId: string; view: SavedPlaceView } | undefined
  >();
  const [selectedCamera, setSelectedCamera] = useState<string | null>(null);
  const [walkViewsRefresh, setWalkViewsRefresh] = useState(0);
  const [walkFirstView, setWalkFirstView] = useState<string | null>(null);
  const [preparedWalkViews, setPreparedWalkViews] = useState<string[]>([]);
  const [walkQuoteRefresh, setWalkQuoteRefresh] = useState(0);
  const [cameraPending, setCameraPending] = useState(false);
  const onArtworkAccepted = useCallback(
    () => setWalkQuoteRefresh((k) => k + 1),
    []
  );
  const [illustratedWalk, setIllustratedWalk] = useState(false);
  const onWalkPrepared = useCallback((ids: string[]) => {
    setPreparedWalkViews(ids);
    setWalkFirstView(ids[0] ?? null);
    setWalkViewsRefresh((k) => k + 1);
    const url = new URL(window.location.href);
    url.searchParams.set("walk_views", ids.join(","));
    url.searchParams.delete("route");
    window.history.replaceState(null, "", url);
  }, []);
  const loadCameraPath = (view: SavedPlaceView) => {
    setMode("orbit");
    setFloorId(view.floor_id ?? "");
    setSelected(view.path?.target_id ?? null);
    setLoadView({ requestId: crypto.randomUUID(), view });
  };
  const onCaptureReady = useCallback(
    (next: CapturePlaceView | null) => setCapture(() => next),
    []
  );
  const [network, setNetwork] = useState<PlaceNetwork | null>(null);
  const [networkError, setNetworkError] = useState("");
  const [walkingPlace, setWalkingPlace] = useState<string | null>(null);
  const [worldMapOpen, setWorldMapOpen] = useState(false);
  const [mapWalkPose, setMapWalkPose] = useState<WalkPose | null>(null);
  const worldMapOpenRef = useRef(false);
  worldMapOpenRef.current = worldMapOpen;
  const creationRequest = useRef<{
    request_id: string;
    definition: PlaceSceneDefinition;
  } | null>(null);
  const generationJob = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<WorldEditorView>("plan");
  const [illustrationTarget, setIllustrationTarget] =
    useState<HTMLDivElement | null>(null);
  const refreshAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    refreshAbort.current = abort;
    return () => {
      abort.abort();
    };
  }, [context?.scene, network, definition]);

  const [drawFootprint, setDrawFootprint] = useState(false);
  const [floorId, setFloorId] = useState("");
  const [focusKey, setFocusKey] = useState(0);
  const [proposal, setProposal] = useState<WorldEditProposal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const [confirmedScale, setConfirmedScale] = useState(false);
  const [sceneEditPending, setSceneEditPending] = useState(false);
  const [kind, setKind] = useState<PlaceComponent>("bench");
  const [shape, setShape] = useState("");
  const [undoStack, setUndoStack] = useState<PlaceSceneDefinition[]>([]);
  const [walkKey, setWalkKey] = useState(0);
  const [template, setTemplate] = useState("garden");
  const [ankhDemo, setAnkhDemo] = useState(false);
  const [mapFocused, setMapFocused] = useState(false);
  const [tour, setTour] = useState(false);

  const { dirty, routeAvailable, endpoint, walkSessionId, savedIdentity } =
    deriveSceneFlags({ context, definition, demo, ankhDemo, template });
  const liveSavedIdentity = useRef(savedIdentity);
  liveSavedIdentity.current = savedIdentity;
  useEffect(() => {
    setSceneEditPending(false);
  }, [savedIdentity]);

  const position = useWalkPosition(walkSessionId);
  const recordPosition = position.record;
  const recordWalkPose = useCallback(
    (pose: WalkPose) => {
      recordPosition(pose);
      if (worldMapOpenRef.current) setMapWalkPose(pose);
    },
    [recordPosition]
  );
  const skipResume = useRef(false);
  // A walk handed over from /play: spawn once on its first point, then walk it.
  const [handoff, setHandoff] = useState<WalkWaypoint[] | null>(null);
  const handoffPose = useRef<WalkPose | null>(null);
  function getWalkPose() {
    const start = handoffPose.current;
    handoffPose.current = null;
    if (skipResume.current) {
      skipResume.current = false;
      return null;
    }
    return start ?? position.getPose();
  }

  const { meshBase, materialBase } = deriveAssetBases(context, demo);
  const { object, floors, activeFloor, placement } = deriveSceneSelectionState(
    definition,
    selected,
    floorId
  );
  const drawing = context?.drawing;
  const shapes = extractBindableShapes(drawing);

  const refreshIllustration: RefreshPlaceView = async (view) => {
    const signal = refreshAbort.current?.signal;
    if (!context?.scene || !signal || dirty) {
      throw new Error("Save scene changes before refreshing a view");
    }
    if (view.mode === "walk" && networkError) {
      throw new Error(
        "Reload connected geometry before refreshing a walk view"
      );
    }
    const { refreshPlaceViewOffscreen } = await import("./place-view-refresh");
    return refreshPlaceViewOffscreen(
      view,
      context.scene,
      networkError ? null : network,
      { mesh: meshBase, material: materialBase },
      signal
    );
  };

  function applyLoadedContext(
    data: Context,
    query: URLSearchParams,
    connected: PlaceNetwork | null,
    connectedFailed: boolean
  ) {
    const { initial, templateUpdate } = prepareInitialScene(data, query);
    if (templateUpdate) setTemplate(templateUpdate);
    setNewWorld(false);
    setContext(data);
    setDefinition(initial);
    setProposal(null);
    setUndoStack([]);
    setConfirmedScale(Boolean(data.scene));
    const selection = worldEditorSelection(
      initial,
      query.get("object"),
      query.get("floor")
    );
    setSelected(selection.object_id);
    setFloorId(selection.floor_id ?? "");
    const requestedMode = query.get("view") as WorldEditorView | null;
    if (
      selection.object_id &&
      (requestedMode === "orbit" || requestedMode === "split")
    ) {
      setFocusKey((k) => k + 1);
    }
    setMode(
      resolveLoadedViewMode({
        requestedMode,
        sourceUrl: data.source_url,
        connectedFailed,
        hasMaterialPack: Boolean(initial.material_pack),
      })
    );
    // A /play walk's route (walk-position routeQuery). It is taken off the URL
    // so a later load (save, fork) does not restart it.
    const routeState = buildLoadedHandoff({
      data,
      query,
      requestedMode,
      connected,
      connectedFailed,
    });
    setIllustratedWalk(routeState.imageLed);
    setPreparedWalkViews(routeState.savedWalkViews);
    setWalkFirstView(routeState.walkFirstView);
    handoffPose.current = routeState.handoffPose;
    setHandoff(routeState.handoff);
    setTour(routeState.tour);
  }

  async function load() {
    setLoadView(undefined);
    generationJob.current = undefined;
    const query = new URLSearchParams(window.location.search);
    if (["1", "ankh"].includes(query.get("demo") ?? "")) {
      const demoState = buildDemoLoadResult(query);
      setDemo(true);
      setAnkhDemo(demoState.ankh);
      setDefinition(demoState.initial);
      setTemplate(demoState.template);
      if (demoState.mode) setMode(demoState.mode);
      setContext(demoState.context);
      return;
    }
    if (!query.get("source") && !query.get("world")) {
      const empty = buildNewWorldContext();
      setNewWorld(true);
      setDefinition(empty.initial);
      setTemplate("empty");
      setContext(empty.context);
      return;
    }
    const data: Context = await request(`/api/world/scene-context?${query}`);
    const connection = await fetchConnectedNetwork(data);
    setNetworkError(connection.error);
    if (connection.failed) setMode((old) => (old === "walk" ? "plan" : old));
    setNetwork(connection.network);
    setWalkingPlace(data.place_id);
    applyLoadedContext(data, query, connection.network, connection.failed);
  }

  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty && !demo) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, demo]);

  function change(next: PlaceSceneDefinition) {
    setLoadView(undefined);
    setTour(false);
    const blocksWalk =
      Boolean(network) ||
      next.objects.some((o) => o.kind === "building" && o.asset_id);
    if (mode === "walk" && blocksWalk) setMode("plan");
    if (definition) setUndoStack((old) => [...old.slice(-29), definition]);
    setDefinition(
      next.objects.some((o) => o.kind === "building")
        ? { ...next, version: 2 }
        : next
    );
    setProposal(null);
    setError("");
  }

  function updateObject(patch: Partial<PlaceSceneObject>) {
    if (!definition) return;
    try {
      const next = {
        ...definition,
        objects: definition.objects.map((o) =>
          o.id === selected ? resizeMesh(o, patch) : o
        ),
      };
      validateFloorPlacements(next);
      validateRoomCirculation(next);
      const needsParse =
        patch.materials !== undefined ||
        Boolean(definition.objects.find((o) => o.id === selected)?.asset_id);
      change(needsParse ? parsePlaceScene(next) : next);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function preview(next = definition) {
    if (!context || !next) return;
    setBusy(true);
    setError("");
    try {
      const clean = parsePlaceScene(next);
      if (demo || newWorld) {
        setProposal({
          id: "draft",
          scene_id: "draft",
          base_revision: 0,
          definition: clean,
          changes: sceneChanges(null, clean),
          affected_node_ids: [],
        });
        return;
      }
      const result = await request(endpoint, {
        action: "preview",
        source_node_id: context.source_node_id,
        base_revision: context.scene?.revision ?? 0,
        definition: clean,
        generation_job_id: generationJob.current,
      });
      setProposal(result.proposal);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!proposal || demo || !context) return;
    setBusy(true);
    setError("");
    try {
      if (newWorld) {
        creationRequest.current ??= {
          request_id: crypto.randomUUID(),
          definition: proposal.definition,
        };
        await request("/api/creator/identity", {});
        const saved = await request(
          "/api/creator/worlds",
          creationRequest.current
        );
        window.history.replaceState(
          null,
          "",
          worldEditorHref(
            saved,
            { object_id: selected, floor_id: floorId || null },
            { view: mode }
          )
        );
        creationRequest.current = null;
      } else {
        await request(endpoint, { action: "apply", proposal_id: proposal.id });
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function openPlace(
    pid: string,
    nextMode: WorldEditorView = "plan",
    objectId: string | null = null
  ) {
    if (!context || dirty || busy) return;
    const previousUrl = window.location.href;
    window.history.replaceState(
      null,
      "",
      worldEditorHref(
        { session_id: context.session_id, place_id: pid },
        { object_id: objectId, floor_id: null },
        { view: nextMode }
      )
    );
    setSelected(null);
    setBusy(true);
    setError("");
    try {
      await load();
      setMode(nextMode);
    } catch (e) {
      window.history.replaceState(null, "", previousUrl);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function switchView(next: WorldEditorView) {
    position.flush();
    setTour(false);
    setDrawFootprint(false);
    const shouldLeaveWalkingPlace =
      !illustratedWalk &&
      mode === "walk" &&
      next !== "walk" &&
      Boolean(network) &&
      Boolean(walkingPlace) &&
      walkingPlace !== context?.place_id;
    if (shouldLeaveWalkingPlace && walkingPlace) {
      void openPlace(walkingPlace, next);
      return;
    }
    setMode(next);
  }

  useEffect(() => {
    if (!context?.scene || !definition || demo) return;
    const url = new URL(window.location.href);
    const selection = worldEditorSelection(
      definition,
      selected,
      floorId || null
    );
    url.searchParams.set("view", mode);
    if (selection.object_id) url.searchParams.set("object", selection.object_id);
    else url.searchParams.delete("object");
    if (selection.floor_id) url.searchParams.set("floor", selection.floor_id);
    else url.searchParams.delete("floor");
    window.history.replaceState(null, "", url);
  }, [mode, context?.scene, demo, selected, floorId, definition]);

  async function forkWorld() {
    if (!context?.scene || dirty) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/creator/identity", {});
      if (forkPending.current?.source !== context.session_id) {
        forkPending.current = {
          source: context.session_id,
          body: {
            node_id: context.source_node_id,
            request_id: crypto.randomUUID(),
          },
        };
      }
      const saved = await request(
        `/api/sessions/${forkPending.current.source}/fork`,
        forkPending.current.body
      );
      window.history.replaceState(
        null,
        "",
        worldEditorHref(
          { session_id: saved.session_id, place_id: context.place_id },
          { object_id: selected, floor_id: floorId || null },
          {
            view: mode,
            camera: new URLSearchParams(window.location.search).get("camera"),
          }
        )
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function selectObject(id: string) {
    if (!definition) return;
    const next = worldEditorSelection(definition, id, null);
    setSelected(next.object_id);
    setFloorId(next.floor_id ?? "");
    const selectedObject = definition.objects.find((o) => o.id === id);
    if (selectedObject?.placement) {
      setFloorId(selectedObject.placement.floor_id);
      if (!FURNISHINGS.includes(kind)) setKind("bench");
    }
  }

  function assignFloor(id: string) {
    if (!definition || !object) return;
    const destination = floors.find((f) => f.floor.id === id);
    if (destination) {
      const placed = findFloorPlacement(definition, object, {
        building_id: destination.building.id,
        floor_id: id,
      });
      if (!placed) {
        setError(
          "No clear space on this floor for the object at its current size."
        );
        return;
      }
      updateObject(placed);
      setFloorId(id);
      if (!FURNISHINGS.includes(kind)) setKind("bench");
      return;
    }
    const relocated = findOutdoorGroundRelocation(definition, object);
    if (!relocated) {
      setError("No clear outdoor space. Enlarge the place or remove an object.");
      return;
    }
    change(relocated);
    setFloorId("");
  }

  const captureMotion: CaptureMotion = async (view, preparation, signal) => {
    const sceneSignal = refreshAbort.current?.signal;
    if (!context?.scene || !sceneSignal || dirty) {
      throw new Error("Save scene changes before preparing motion");
    }
    const { captureMotionReferencesOffscreen } = await import(
      "./camera-motion-capture"
    );
    return captureMotionReferencesOffscreen(
      view,
      context.scene,
      preparation,
      { mesh: meshBase, material: materialBase },
      AbortSignal.any([signal, sceneSignal])
    );
  };

  async function savedMeshSize(id: string): Promise<MeshDimensions> {
    if (!meshBase) throw new Error("Saved mesh storage is unavailable");
    const response = await fetch(`${meshBase}/${encodeURIComponent(id)}?geometry=1`, {
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Saved mesh could not be measured");
    }
    return data.size;
  }

  async function runMeshMeasureTask(task: () => Promise<void>) {
    meshPending.current = true;
    setBusy(true);
    setMeasuringMesh(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      meshPending.current = false;
      setBusy(false);
      setMeasuringMesh(false);
    }
  }

  async function placeMesh(job: Pick<MeshJob, "asset_id" | "prompt">) {
    if (
      !definition ||
      !job.asset_id ||
      definition.objects.length >= 100 ||
      busy ||
      meshPending.current
    ) {
      return;
    }
    await runMeshMeasureTask(async () => {
      const assetId = job.asset_id!;
      const size = await savedMeshSize(assetId);
      if (liveDefinition.current !== definition) {
        throw new Error(
          "The draft changed while measuring the mesh. Place it again."
        );
      }
      const meshObject = buildMeasuredMeshObject(size, assetId, job.prompt);
      if (placement) {
        const placed = findFloorPlacement(definition, meshObject, placement);
        if (!placed) {
          throw new Error(
            "No clear space on this floor for the mesh. Place it outdoors and adjust its size first."
          );
        }
        change(
          parsePlaceScene({
            ...definition,
            objects: [...definition.objects, placed],
          })
        );
        setSelected(placed.id);
        setMode("split");
        setFocusKey((k) => k + 1);
        return;
      }
      const outdoor = findOutdoorMeshPlacement(definition, meshObject);
      if (!outdoor) {
        throw new Error(
          "No clear footprint for this mesh. Move or remove an object, or enlarge the place."
        );
      }
      change(outdoor);
      setSelected(meshObject.id);
      setMode("split");
      setFocusKey((k) => k + 1);
    });
  }

  function setMeshOrientation(orientation: MeshOrientation) {
    if (!object || !definition || busy || meshPending.current) return;
    try {
      change(
        parsePlaceScene({
          ...definition,
          objects: definition.objects.map((o) =>
            o.id === object.id ? reorientMesh(o, orientation) : o
          ),
        })
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function replaceMesh(asset: Pick<MeshJob, "asset_id" | "prompt">) {
    if (
      !definition ||
      !object?.asset_id ||
      !asset.asset_id ||
      busy ||
      meshPending.current
    ) {
      return;
    }
    await runMeshMeasureTask(async () => {
      const size = await savedMeshSize(asset.asset_id!);
      if (liveDefinition.current !== definition) {
        throw new Error(
          "The draft changed while measuring the replacement. Try again."
        );
      }
      change(replaceMeshAsset(definition, object.id, asset.asset_id!, size));
      setSelected(object.id);
      setMode("split");
      setFocusKey((k) => k + 1);
    });
  }

  function duplicateSelectedMesh() {
    if (!definition || !object || busy) return;
    try {
      const copy = duplicateMesh(definition, object.id);
      change(copy.definition);
      setSelected(copy.id);
      setMode("split");
      setFocusKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function toggleMeshShell() {
    if (!definition || !object || busy) return;
    try {
      change(
        object.kind === "mesh"
          ? proposeMeshShell(definition, object.id)
          : removeMeshShell(definition, object.id)
      );
      setFloorId("");
      setMode("split");
      setFocusKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setMeshStretch(stretch: boolean) {
    if (!object?.asset_id || busy || meshPending.current) return;
    if (stretch) {
      updateObject({ mesh_scale: "stretch" });
      return;
    }
    await runMeshMeasureTask(async () => {
      const size = await savedMeshSize(object.asset_id!);
      if (liveDefinition.current !== definition) {
        throw new Error(
          "The draft changed while measuring the mesh. Try again."
        );
      }
      const next = {
        ...definition!,
        objects: definition!.objects.map((o) =>
          o.id === object.id
            ? {
                ...o,
                ...proportionalMeshDimensions(
                  orientedMeshDimensions(size, o.mesh_orientation),
                  o
                ),
                mesh_scale: "uniform" as const,
              }
            : o
        ),
      };
      change(parsePlaceScene(next));
    });
  }

  function add() {
    if (!definition) return;
    const element = shapes.find((e) => e.id === shape);
    const nextObject = buildComponentForAdd(kind, definition, element, drawing);
    if (placement && activeFloor) {
      const placed = element
        ? bindObjectToFloor(definition, nextObject, placement)
        : findFloorPlacement(definition, nextObject, placement);
      if (!placed) {
        setError("No clear space on the selected floor for this furnishing.");
        return;
      }
      try {
        change(
          parsePlaceScene({
            ...definition,
            objects: [...definition.objects, placed],
          })
        );
        setSelected(placed.id);
      } catch (e) {
        setError((e as Error).message);
      }
      return;
    }
    change({ ...definition, objects: [...definition.objects, nextObject] });
    setSelected(nextObject.id);
  }

  function placeFootprint(
    start: { x: number; z: number },
    end: { x: number; z: number }
  ) {
    if (!definition || definition.objects.length >= 100) return;
    let nextObject = footprintComponent(kind, start, end, definition);
    if (!nextObject) return;
    if (placement && activeFloor) {
      // The drawn rectangle stays aligned to the displayed plan; the binding
      // stores its inverse building transform, not a second absolute position.
      nextObject = bindObjectToFloor(definition, nextObject, placement);
    }
    try {
      const next = parsePlaceScene({
        ...definition,
        version: kind === "building" ? 2 : definition.version,
        objects: [...definition.objects, nextObject],
      });
      change(next);
      setSelected(nextObject.id);
      setDrawFootprint(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const handleUndo = () => {
    const last = undoStack.at(-1);
    if (!last) return;
    setDefinition(last);
    setUndoStack((old) => old.slice(0, -1));
    setProposal(null);
    setError("");
    const restored = last.objects.find((o) => o.id === selected);
    if (!restored) setSelected(null);
    else if (restored.placement) setFloorId(restored.placement.floor_id);
  };

  const handleSelectLevel = (nextFloorId: string) => {
    const nextFloor = floors.find((f) => f.floor.id === nextFloorId);
    setFloorId(nextFloorId);
    if (nextFloor && object?.placement?.floor_id !== nextFloor.floor.id) {
      setSelected(nextFloor.building.id);
    } else if (!nextFloor && object?.placement) {
      setSelected(object.placement.building_id);
    }
    setDrawFootprint(false);
    if (nextFloorId && !FURNISHINGS.includes(kind)) setKind("bench");
  };

  const handleSceneEditProposal = (p: WorldEditProposal) => {
    if (!context?.scene || liveSavedIdentity.current !== savedIdentity) return;
    if (
      p.scene_id !== context.scene.id ||
      p.base_revision !== context.scene.revision
    ) {
      setError(
        "Saved edit belongs to another scene revision. Refresh its saved status."
      );
      return;
    }
    const nextSel = worldEditorSelection(
      p.definition,
      selected,
      floorId || null
    );
    generationJob.current = undefined;
    change(p.definition);
    setProposal(p);
    setMode("split");
    setSelected(nextSel.object_id);
    setFloorId(nextSel.floor_id ?? "");
    setFocusKey((k) => k + 1);
  };

  const handleAdjacentSaved = async (pid?: string) => {
    if (!context) return;
    const previousUrl = window.location.href;
    if (pid) {
      window.history.replaceState(
        null,
        "",
        `/sketch/world?${new URLSearchParams({
          world: context.session_id,
          place: pid,
        })}`
      );
    }
    try {
      await load();
      if (pid) {
        setSelected(null);
        setMode("plan");
      }
    } catch (e) {
      window.history.replaceState(null, "", previousUrl);
      throw e;
    }
  };

  const handleExploreIn3D = () => {
    setIllustratedWalk(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("workflow");
    window.history.replaceState(null, "", url);
    switchView("walk");
  };

  const handleOpenPlaceFromMap = (pid: string, objectId: string | null) => {
    setWorldMapOpen(false);
    position.flush();
    setTour(false);
    setDrawFootprint(false);
    if (pid === context?.place_id) {
      setMode("plan");
      if (objectId) selectObject(objectId);
      else {
        setSelected(null);
        setFloorId("");
      }
      return;
    }
    void openPlace(pid, "plan", objectId);
  };

  const handleComposeSelection = () => {
    if (!object || dirty || busy) return;
    setCapture(null);
    setLoadView(undefined);
    setMode("orbit");
    setFocusKey((k) => k + 1);
  };

  return (
    <main className={s.editor}>
      <WorldEditorHeader
        context={context}
        definition={definition}
        mode={mode}
        network={network}
        demo={demo}
        dirty={dirty}
        busy={busy}
        sceneEditPending={sceneEditPending}
        networkError={networkError}
        selected={selected}
        floorId={floorId}
        selectedCamera={selectedCamera}
        undoCount={undoStack.length}
        confirmedScale={confirmedScale}
        onForkWorld={() => void forkWorld()}
        onOpenWorldMap={() => {
          setMapWalkPose(position.getPose());
          setWorldMapOpen(true);
        }}
        onUndo={handleUndo}
        onPreview={() => void preview()}
      />
      <WorldEditorBanners
        measuringMesh={measuringMesh}
        error={error}
        hasCreationRequest={Boolean(creationRequest.current)}
        busy={busy}
        networkError={networkError}
        positionState={position.state}
        onRetrySave={() => void apply()}
        onReload={() => {
          setError("");
          void load().catch((e) => setError((e as Error).message));
        }}
        onReloadConnections={() =>
          void load().catch((e) => setError((e as Error).message))
        }
        onRetryPosition={position.retry}
      />
      {definition && context ? (
        <div className={s.body}>
          <WorldEditorStage
            context={context}
            definition={definition}
            mode={mode}
            kind={kind}
            floors={floors}
            activeFloor={activeFloor}
            floorId={floorId}
            object={object}
            selected={selected}
            focusKey={focusKey}
            drawFootprint={drawFootprint}
            dirty={dirty}
            busy={busy}
            sceneEditPending={sceneEditPending}
            cameraPending={cameraPending}
            networkError={networkError}
            network={network}
            loadView={loadView}
            positionReady={position.ready}
            positionStatus={position.state.status}
            worldMapOpen={worldMapOpen}
            illustratedWalk={illustratedWalk}
            walkKey={walkKey}
            demo={demo}
            tour={tour}
            handoff={handoff}
            ankhDemo={ankhDemo}
            mapFocused={mapFocused}
            routeAvailable={routeAvailable}
            capture={capture}
            preparedWalkViews={preparedWalkViews}
            walkQuoteRefresh={walkQuoteRefresh}
            walkFirstView={walkFirstView}
            meshBase={meshBase}
            materialBase={materialBase}
            setIllustrationTarget={setIllustrationTarget}
            onWalkPrepared={onWalkPrepared}
            onExploreIn3D={handleExploreIn3D}
            onSwitchView={switchView}
            onToggleFootprint={() => setDrawFootprint((v) => !v)}
            onFrameSelected={() => setFocusKey((k) => k + 1)}
            onReturnToEntrance={() => {
              skipResume.current = true;
              setTour(false);
              setWalkKey((k) => k + 1);
            }}
            onWalkApproach={() => {
              setMode("walk");
              setTour(true);
              setWalkKey((k) => k + 1);
            }}
            onSelectLevel={handleSelectLevel}
            onSelectObject={selectObject}
            onPlaceFootprint={placeFootprint}
            onCancelDrawing={() => setDrawFootprint(false)}
            onCaptureReady={onCaptureReady}
            onRefreshReady={onRefreshReady}
            onPlaceChange={setWalkingPlace}
            getWalkPose={getWalkPose}
            onRecordWalkPose={recordWalkPose}
            onToggleMapFocus={() => setMapFocused((v) => !v)}
          />
          <WorldEditorInspector
            context={context}
            definition={definition}
            savedIdentity={savedIdentity}
            mode={mode}
            network={network}
            walkingPlace={walkingPlace}
            demo={demo}
            newWorld={newWorld}
            dirty={dirty}
            busy={busy}
            creationRequestPending={Boolean(creationRequest.current)}
            sceneEditPending={sceneEditPending}
            cameraPending={cameraPending}
            illustratedWalk={illustratedWalk}
            handoff={handoff}
            capture={capture}
            refreshIllustration={refreshIllustration}
            refreshView={refreshView}
            captureMotion={captureMotion}
            illustrationTarget={illustrationTarget}
            selected={selected}
            floorId={floorId}
            floors={floors}
            activeFloorId={activeFloor?.floor.id}
            placement={placement}
            object={object}
            template={template}
            ankhDemo={ankhDemo}
            confirmedScale={confirmedScale}
            kind={kind}
            shapes={shapes}
            shape={shape}
            proposal={proposal}
            walkViewsRefresh={walkViewsRefresh}
            walkFirstView={walkFirstView}
            preparedWalkViews={preparedWalkViews}
            walkQuoteRefresh={walkQuoteRefresh}
            onSceneEditPendingChange={(value) => {
              if (liveSavedIdentity.current === savedIdentity) {
                setSceneEditPending(value);
              }
            }}
            onSceneEditProposal={handleSceneEditProposal}
            onOpenPlace={(pid) => void openPlace(pid)}
            onLoadCameraPath={loadCameraPath}
            onArtworkAccepted={onArtworkAccepted}
            onCameraPendingChange={setCameraPending}
            onOpenIllustration={() => switchView("illustration")}
            onSelectedViewChange={setSelectedCamera}
            onComposeSelection={
              mode === "walk" ? undefined : handleComposeSelection
            }
            onAdjacentSaved={handleAdjacentSaved}
            onBusy={setBusy}
            onTargetFloorChange={(target) => {
              setFloorId(target?.floor_id ?? "");
              setSelected(target?.building_id ?? null);
              setFocusKey((k) => k + 1);
            }}
            onBuilderPreview={(p, target) => {
              generationJob.current = p.generation_job_id;
              change(p.definition);
              setProposal(p);
              setMode("split");
              setFloorId(target?.floor_id ?? "");
              setSelected(target?.building_id ?? null);
              setFocusKey((k) => k + 1);
            }}
            onPlaceMesh={placeMesh}
            onReplaceMesh={replaceMesh}
            onTemplateChange={(nextTemplate, nextDef) => {
              setTemplate(nextTemplate);
              change(nextDef);
            }}
            onChange={change}
            onConfirmedScaleChange={setConfirmedScale}
            onSelectGround={() => {
              setSelected(null);
              setFloorId("");
            }}
            onSelectObject={selectObject}
            onClearSelected={() => setSelected(null)}
            onError={setError}
            onKindChange={setKind}
            onAdd={add}
            onShapeChange={setShape}
            onUpdateObject={updateObject}
            onAssignFloor={assignFloor}
            onFloorSelect={(id) => {
              setFloorId(id);
              if (!FURNISHINGS.includes(kind)) setKind("bench");
            }}
            onDuplicateMesh={duplicateSelectedMesh}
            onSetMeshStretch={(stretch) => void setMeshStretch(stretch)}
            onSetMeshOrientation={setMeshOrientation}
            onToggleMeshShell={toggleMeshShell}
            onRestoreRevision={(nextDef) => {
              change(nextDef);
              void preview(nextDef);
            }}
            onApplyProposal={() => void apply()}
            onCancelProposal={() => setProposal(null)}
          />
        </div>
      ) : (
        !error && <p className={s.loading}>Loading place...</p>
      )}
      <WorldMapOverlay
        open={worldMapOpen}
        context={context}
        network={network}
        selected={selected}
        walkPose={mapWalkPose}
        meshBase={meshBase}
        materialBase={materialBase}
        positionReady={position.ready}
        dirty={dirty}
        busy={busy}
        networkError={networkError}
        onClose={() => setWorldMapOpen(false)}
        onWalk={() => {
          setWorldMapOpen(false);
          switchView("walk");
        }}
        onOpenPlace={handleOpenPlaceFromMap}
      />
    </main>
  );
}

function WorldMapOverlay({
  open,
  context,
  network,
  selected,
  walkPose,
  meshBase,
  materialBase,
  positionReady,
  dirty,
  busy,
  networkError,
  onClose,
  onWalk,
  onOpenPlace,
}: {
  open: boolean;
  context: Context | null;
  network: PlaceNetwork | null;
  selected: string | null;
  walkPose: WalkPose | null;
  meshBase: string | undefined;
  materialBase: string | undefined;
  positionReady: boolean;
  dirty: boolean;
  busy: boolean;
  networkError: string;
  onClose: () => void;
  onWalk: () => void;
  onOpenPlace: (pid: string, objectId: string | null) => void;
}) {
  if (!open || !context?.scene) return null;
  const activeNetwork: PlaceNetwork = network ?? {
    chunks: [{ scene: context.scene, x: 0, z: 0 }],
    connections: [],
  };
  return (
    <ConnectedWorldMap
      network={activeNetwork}
      placeId={context.place_id}
      selectedObject={selected}
      walkPose={walkPose}
      assetBaseUrl={meshBase}
      materialBaseUrl={materialBase}
      onClose={onClose}
      canWalk={positionReady && !dirty && !busy && !networkError}
      onWalk={onWalk}
      onOpenPlace={onOpenPlace}
    />
  );
}
