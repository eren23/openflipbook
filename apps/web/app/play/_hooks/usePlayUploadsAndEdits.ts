import { useCallback } from "react";
import type {
  ChangeEvent,
  Dispatch,
  DragEvent,
  FormEvent,
  MutableRefObject,
  RefObject,
  SetStateAction,
} from "react";
import type {
  EntityEditPlan,
  GenerateRequestBody,
  ImageTier,
  MapCrop,
  WorldEntityGeo,
} from "@openflipbook/config";
import { parseAzgaarExport } from "@/lib/azgaar-import";
import { buildMaskPng, type EditRegionBox } from "@/lib/edit-mask";
import { applyPlanInstruction } from "@/lib/geo-to-edit";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";
import { resolveOutputLocale, type SupportedLocale } from "@/lib/i18n";
import { orderedRefs } from "@/lib/image-condition";
import {
  EDIT_REGION_ENABLED,
  persistNode,
  readFileAsDataUrl,
  triggerExtraction,
  type ClientGenerateBody,
  type Phase,
} from "@/app/play/_lib/play-helpers";
import { playNodeUrl } from "@/lib/play-url";
import { withEstimatedView, type Page } from "@/lib/session-pages";
import { SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";
import { newTraceId } from "@/lib/trace";
import { projectTopDown } from "@/lib/world-geometry";
import { decodeSpatialImage } from "@/hooks/useSpatialNavigation";

interface HistoryState {
  items: Page[];
  trail: string[];
  trailIdx: number;
}

interface StyleAnchor {
  nodeId: string;
  style: string;
}

interface PlanWorldGraph {
  place_label?: string;
  entities?: { visual?: string }[];
  empty_regions?: { note?: string }[];
  clarifiers?: string[];
  contradictions?: string[];
}

interface PlanWorldPayload {
  graph?: PlanWorldGraph;
  solved?: WorldEntityGeo[] | null;
  error?: string;
}

export interface UsePlayUploadsAndEditsOptions {
  sessionId: string;
  input: string;
  phase: Phase;
  page: Page | null;
  history: HistoryState;
  resuming: boolean;
  resumeError: string | null;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
  styleAnchor: StyleAnchor | null;
  worldEnabled: boolean;
  worldDomLabels: boolean;
  editInstruction: string;
  editRegion: EditRegionBox | null;
  geoBounds: MapCrop;
  imgRef: RefObject<HTMLImageElement | null>;
  abortRef: MutableRefObject<AbortController | null>;
  lastGenerateRef: MutableRefObject<ClientGenerateBody | null>;
  bindTrace: (traceId: string, opts?: { announce?: boolean }) => void;
  spatialCancel: () => void;
  generate: (body: ClientGenerateBody) => Promise<void>;
  geoRefetch: () => Promise<void>;
  promptForHint: (
    xPx: number,
    yPx: number,
    question?: string,
  ) => Promise<string | null>;
  setPage: Dispatch<SetStateAction<Page | null>>;
  setHistory: Dispatch<SetStateAction<HistoryState>>;
  setPhase: Dispatch<SetStateAction<Phase>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setStatusMsg: Dispatch<SetStateAction<string | null>>;
  setIsDraggingFile: Dispatch<SetStateAction<boolean>>;
  setEditInstruction: Dispatch<SetStateAction<string>>;
  setEditMode: Dispatch<SetStateAction<boolean>>;
  setEditRegion: Dispatch<SetStateAction<EditRegionBox | null>>;
  setCodexOpen: Dispatch<SetStateAction<boolean>>;
}

function appendHistoryPage(prev: HistoryState, persisted: Page): HistoryState {
  const newId = persisted.nodeId ?? "";
  const existingIdx = prev.items.findIndex((p) => p.nodeId === newId);
  const items =
    existingIdx >= 0
      ? prev.items.map((p, i) => (i === existingIdx ? persisted : p))
      : [...prev.items, persisted];
  const trail = [...prev.trail.slice(0, prev.trailIdx + 1), newId];
  return { items, trail, trailIdx: trail.length - 1 };
}

function buildPlannedWorldQuery(
  graph: PlanWorldGraph,
  description: string,
): string {
  const visuals = (graph.entities ?? [])
    .map((e) => e.visual)
    .filter((v): v is string => !!v && v.trim().length > 0)
    .slice(0, 12)
    .join("; ");
  const empties = (graph.empty_regions ?? [])
    .map((r) => r.note)
    .filter((n): n is string => !!n && n.trim().length > 0);
  const emptyClause = empties.length
    ? ` Leave these areas clear and empty: ${empties.join(", ")}.`
    : "";
  return (
    `A top-down illustrated map of ${graph.place_label ?? "the place"}. ${description}.` +
    (visuals ? ` Showing: ${visuals}.` : "") +
    emptyClause
  );
}

function planWorldBlockError(graph: PlanWorldGraph | undefined): string {
  const contradictions = graph?.contradictions ?? [];
  return `That place doesn't quite work: ${contradictions.join("; ") || "unresolved"}`;
}

function interpretPlanWorldPayload(
  ok: boolean,
  data: PlanWorldPayload,
):
  | { kind: "solved"; graph: PlanWorldGraph; solved: WorldEntityGeo[] }
  | { kind: "ask"; questions: string[] }
  | { kind: "error"; message: string } {
  if (!ok) {
    return {
      kind: "error",
      message: data.error ?? "describe-a-place is off (set WORLD_FROM_DESCRIPTION)",
    };
  }
  if (data.solved && data.graph) {
    return { kind: "solved", graph: data.graph, solved: data.solved };
  }
  const questions = data.graph?.clarifiers ?? [];
  if (questions.length > 0) return { kind: "ask", questions };
  return { kind: "error", message: planWorldBlockError(data.graph) };
}

async function requestPlanWorldRound(
  sessionId: string,
  description: string,
  answers: string[],
) {
  const res = await fetch(
    `/api/world/${encodeURIComponent(sessionId)}/plan-world`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, description, answers }),
    },
  );
  const data = (await res.json().catch(() => ({}))) as PlanWorldPayload;
  return interpretPlanWorldPayload(res.ok, data);
}

async function resolvePlannedWorld(
  sessionId: string,
  description: string,
  promptForHint: UsePlayUploadsAndEditsOptions["promptForHint"],
): Promise<
  | { ok: true; graph: PlanWorldGraph; solved: WorldEntityGeo[] }
  | { ok: false; error: string | null }
> {
  const cx = typeof window !== "undefined" ? window.innerWidth / 2 : 400;
  const cy = typeof window !== "undefined" ? window.innerHeight / 2 : 280;
  let answers: string[] = [];
  for (let round = 0; round < 4; round += 1) {
    const step = await requestPlanWorldRound(sessionId, description, answers);
    if (step.kind === "solved") {
      return { ok: true, graph: step.graph, solved: step.solved };
    }
    if (step.kind === "error") {
      return { ok: false, error: step.message };
    }
    const answer = await promptForHint(cx, cy, step.questions.join("  ·  "));
    if (answer == null) return { ok: false, error: null };
    answers = [...answers, answer];
  }
  return {
    ok: false,
    error: "Couldn't resolve the place after a few rounds — try rephrasing.",
  };
}

function resolveEditStyleRef(
  styleAnchor: StyleAnchor | null,
  history: HistoryState,
  currentImage: string,
): string | null {
  const ref =
    (styleAnchor
      ? history.items.find((p) => p.nodeId === styleAnchor.nodeId)?.imageDataUrl
      : null) ??
    history.items.find((p) => p.parentId == null)?.imageDataUrl ??
    null;
  return ref !== currentImage ? ref : null;
}

async function buildRegionMaskFields(
  region: EditRegionBox | null,
  imgEl: HTMLImageElement | null,
): Promise<Partial<GenerateRequestBody>> {
  if (!EDIT_REGION_ENABLED || !region || !imgEl?.naturalWidth) return {};
  try {
    return {
      edit_mask: await buildMaskPng(imgEl.naturalWidth, imgEl.naturalHeight, region),
      edit_region: region,
    };
  } catch {
    return {};
  }
}

async function persistUploadedSeed(
  sessionId: string,
  dataUrl: string,
  uploadTrace: string,
  signal: AbortSignal,
  setPage: Dispatch<SetStateAction<Page | null>>,
  setHistory: Dispatch<SetStateAction<HistoryState>>,
): Promise<void> {
  const seedTitle = "Uploaded image";
  const saved = await persistNode(
    {
      parent_id: null,
      session_id: sessionId,
      query: seedTitle,
      page_title: seedTitle,
      image_data_url: dataUrl,
      image_model: "user-upload",
      prompt_author_model: "user-upload",
      aspect_ratio: "16:9",
      final_prompt: "",
    },
    uploadTrace,
  );
  if (signal.aborted) return;
  if (!saved) {
    if (SPATIAL_TRANSITIONS_ENABLED) {
      throw new Error("Image could not be saved. Your current view is unchanged.");
    }
    return;
  }
  const persisted: Page = {
    nodeId: saved.id,
    sessionId,
    query: seedTitle,
    title: seedTitle,
    imageDataUrl: dataUrl,
    ...(saved.image_key ? { imageKey: saved.image_key } : {}),
    parentId: null,
  };
  setPage(persisted);
  setHistory((prev) => appendHistoryPage(prev, persisted));
  window.history.replaceState({}, "", playNodeUrl(sessionId, saved.id));
  void triggerExtraction({
    sessionId,
    nodeId: saved.id,
    imageDataUrl: dataUrl,
    caption: seedTitle,
    traceId: uploadTrace,
  }).then((res) => {
    if (signal.aborted || !res?.estimatedSceneView) return;
    const stamped = res.estimatedSceneView;
    setPage((prev) => prev && withEstimatedView(prev, saved.id, stamped));
    setHistory((prev) => ({ ...prev, items: prev.items.map((p) => withEstimatedView(p, saved.id, stamped)) }));
  });
}

function buildPlanWorldGenerateBody(
  sessionId: string,
  page: Page | null,
  description: string,
  graph: PlanWorldGraph,
  solved: WorldEntityGeo[],
  imageTier: ImageTier,
  loopWire: Partial<GenerateRequestBody>,
  devModel: string | null,
  outputLocale: SupportedLocale,
  styleAnchor: StyleAnchor | null,
): ClientGenerateBody {
  return {
    query: buildPlannedWorldQuery(graph, description),
    aspect_ratio: "16:9",
    web_search: false,
    session_id: sessionId,
    current_node_id: page?.nodeId ?? "",
    mode: "query",
    image_tier: imageTier,
    ...loopWire,
    ...(devModel ? { image_model: devModel } : {}),
    output_locale: resolveOutputLocale(outputLocale),
    world_mode: true,
    render_mode: "place_submap",
    expected_layout: projectTopDown(solved, MAP_IMAGE_FRAME),
    scene_view: {
      node_id: page?.nodeId ?? "",
      level: "map",
      observer: null,
      map_crop: MAP_IMAGE_FRAME,
      view: {
        projection: "top_down",
        pitch_deg: -90,
        camera_height: "aerial",
        azimuth_deg: 0,
        source: "policy",
      },
    },
    ...(styleAnchor ? { session_style_anchor: styleAnchor.style } : {}),
  };
}

async function stageUploadedImage(
  file: File,
  sessionId: string,
  signal: AbortSignal,
  bindTrace: UsePlayUploadsAndEditsOptions["bindTrace"],
  setPage: Dispatch<SetStateAction<Page | null>>,
  setHistory: Dispatch<SetStateAction<HistoryState>>,
  setPhase: Dispatch<SetStateAction<Phase>>,
  setError: Dispatch<SetStateAction<string | null>>,
  setStatusMsg: Dispatch<SetStateAction<string | null>>,
): Promise<void> {
  const dataUrl = await readFileAsDataUrl(file);
  if (SPATIAL_TRANSITIONS_ENABLED) await decodeSpatialImage(dataUrl);
  if (signal.aborted) return;
  const seedTitle = "Uploaded image";
  if (!SPATIAL_TRANSITIONS_ENABLED) {
    setPage({
      nodeId: null,
      sessionId,
      query: seedTitle,
      title: seedTitle,
      imageDataUrl: dataUrl,
    });
  }
  setPhase("ready");
  setError(null);
  setStatusMsg(null);
  const uploadTrace = newTraceId();
  bindTrace(uploadTrace);
  const persistence = persistUploadedSeed(
    sessionId,
    dataUrl,
    uploadTrace,
    signal,
    setPage,
    setHistory,
  );
  if (SPATIAL_TRANSITIONS_ENABLED) await persistence;
}

// A typed prompt on a later page can show anything. It gets no level here.
export function unframedQuery(page: Page | null): { unframed?: true } {
  return page?.nodeId ? { unframed: true } : {};
}

interface TypedQueryArgs {
  query: string;
  sessionId: string;
  page: Page | null;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
  styleAnchor: StyleAnchor | null;
  worldEnabled: boolean;
  worldDomLabels: boolean;
}

/** What a typed text asks for, from the toolbar and from an address with ?q=. With the world on, it can be a place to enter. */
export function typedQuery(args: TypedQueryArgs): ClientGenerateBody {
  return {
    query: args.query,
    aspect_ratio: "16:9",
    web_search: true,
    session_id: args.sessionId,
    current_node_id: args.page?.nodeId ?? "",
    mode: "query",
    image_tier: args.imageTier,
    ...args.loopWire,
    ...(args.devModel ? { image_model: args.devModel } : {}),
    output_locale: resolveOutputLocale(args.outputLocale),
    ...(args.styleAnchor ? { session_style_anchor: args.styleAnchor.style } : {}),
    ...(args.worldEnabled ? { world_mode: true, ...(args.worldDomLabels ? { suppress_map_labels: true } : {}) } : {}),
    ...unframedQuery(args.page),
  };
}

export function usePlayUploadsAndEdits(opts: UsePlayUploadsAndEditsOptions) {
  const {
    sessionId,
    input,
    phase,
    page,
    history,
    resuming,
    resumeError,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    worldEnabled,
    worldDomLabels,
    editInstruction,
    editRegion,
    geoBounds,
    imgRef,
    abortRef,
    lastGenerateRef,
    bindTrace,
    spatialCancel,
    generate,
    geoRefetch,
    promptForHint,
    setPage,
    setHistory,
    setPhase,
    setError,
    setStatusMsg,
    setIsDraggingFile,
    setEditInstruction,
    setEditMode,
    setEditRegion,
    setCodexOpen,
  } = opts;

  const acceptUploadedImage = useCallback(
    async (file: File) => {
      if (resuming || resumeError) return;
      if (!file.type.startsWith("image/")) {
        setError("Only image files can be used as a seed page.");
        return;
      }
      spatialCancel();
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        await stageUploadedImage(
          file,
          sessionId,
          ac.signal,
          bindTrace,
          setPage,
          setHistory,
          setPhase,
          setError,
          setStatusMsg,
        );
      } catch (err) {
        if (ac.signal.aborted) return;
        lastGenerateRef.current = null;
        setError((err as Error).message);
        setPhase("error");
      }
    },
    [
      sessionId,
      bindTrace,
      spatialCancel,
      resuming,
      resumeError,
      abortRef,
      lastGenerateRef,
      setPage,
      setHistory,
      setPhase,
      setError,
      setStatusMsg,
    ],
  );

  const onFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void acceptUploadedImage(file);
      e.target.value = "";
    },
    [acceptUploadedImage],
  );

  const onDragOver = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (Array.from(e.dataTransfer.items).some((it) => it.kind === "file")) {
        e.preventDefault();
        setIsDraggingFile(true);
      }
    },
    [setIsDraggingFile],
  );

  const onDragLeave = useCallback(
    () => setIsDraggingFile(false),
    [setIsDraggingFile],
  );

  const acceptImportJson = useCallback(
    async (file: File) => {
      if (resuming || resumeError) return;
      try {
        const parsed = parseAzgaarExport(JSON.parse(await file.text()));
        if (!parsed) {
          setError(
            "That JSON isn't an Azgaar full export. In the generator: Export → to JSON → full.",
          );
          return;
        }
        const res = await fetch(
          `/api/world/${encodeURIComponent(sessionId)}/import-map`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              map_name: parsed.mapName,
              entities: parsed.entities,
            }),
          },
        );
        const data = (await res.json()) as { imported?: number; error?: string };
        if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
        setStatusMsg(
          `Imported ${data.imported} places from “${parsed.mapName}” — names and positions are live.`,
        );
        void geoRefetch();
      } catch (err) {
        setError(`Map import failed: ${(err as Error).message}`);
      }
    },
    [sessionId, geoRefetch, resuming, resumeError, setError, setStatusMsg],
  );

  const onDrop = useCallback(
    (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      setIsDraggingFile(false);
      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      if (file.name.endsWith(".json") || file.type === "application/json") {
        void acceptImportJson(file);
        return;
      }
      void acceptUploadedImage(file);
    },
    [acceptUploadedImage, acceptImportJson, setIsDraggingFile],
  );

  const submitQuery = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const q = input.trim();
      if (!q) return;
      void generate(typedQuery({ query: q, sessionId, page, imageTier, loopWire, devModel, outputLocale, styleAnchor, worldEnabled, worldDomLabels }));
    },
    [
      input,
      sessionId,
      page,
      generate,
      imageTier,
      loopWire,
      devModel,
      outputLocale,
      styleAnchor,
      worldEnabled,
      worldDomLabels,
    ],
  );

  const planWorld = useCallback(async () => {
    const description = input.trim();
    if (!description || phase === "generating") return;
    try {
      const outcome = await resolvePlannedWorld(
        sessionId,
        description,
        promptForHint,
      );
      if (!outcome.ok) {
        if (outcome.error) setError(outcome.error);
        return;
      }
      await fetch(`/api/world/${encodeURIComponent(sessionId)}/map`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geos: outcome.solved }),
      }).catch(() => {});
      void generate(
        buildPlanWorldGenerateBody(
          sessionId,
          page,
          description,
          outcome.graph,
          outcome.solved,
          imageTier,
          loopWire,
          devModel,
          outputLocale,
          styleAnchor,
        ),
      );
    } catch (err) {
      setError(`describe-a-place failed: ${(err as Error).message}`);
    }
  }, [
    input,
    phase,
    sessionId,
    page,
    generate,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    promptForHint,
    setError,
  ]);

  const runEdit = useCallback(
    async (instruction: string, region: EditRegionBox | null) => {
      if (!instruction || !page?.imageDataUrl) return;
      const maskFields = await buildRegionMaskFields(region, imgRef.current);
      const editCondition = orderedRefs({
        style: resolveEditStyleRef(styleAnchor, history, page.imageDataUrl),
      });
      void generate({
        query: instruction,
        aspect_ratio: "16:9",
        web_search: false,
        session_id: page.sessionId,
        current_node_id: page.nodeId ?? "",
        mode: "edit",
        image: page.imageDataUrl,
        edit_instruction: instruction,
        parent_query: page.query,
        parent_title: page.title,
        image_tier: imageTier,
        ...loopWire,
        ...(devModel ? { image_model: devModel } : {}),
        output_locale: resolveOutputLocale(outputLocale),
        ...(editCondition.urls.length
          ? {
              condition_image_urls: editCondition.urls,
              condition_roles: editCondition.roles,
            }
          : {}),
        ...(styleAnchor ? { session_style_anchor: styleAnchor.style } : {}),
        ...maskFields,
      });
      setEditInstruction("");
      setEditMode(false);
      setEditRegion(null);
    },
    [
      page,
      generate,
      imageTier,
      loopWire,
      devModel,
      outputLocale,
      styleAnchor,
      history,
      imgRef,
      setEditInstruction,
      setEditMode,
      setEditRegion,
    ],
  );

  const submitEdit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      await runEdit(editInstruction.trim(), editRegion);
    },
    [runEdit, editInstruction, editRegion],
  );

  const geoApplyToImage = useCallback(
    (plan: EntityEditPlan, entitiesAtApply: WorldEntityGeo[]) => {
      const frame =
        geoBounds.w > 0 && geoBounds.h > 0
          ? { w: geoBounds.w, h: geoBounds.h }
          : { w: 100, h: 60 };
      const instruction = applyPlanInstruction(plan.edits, entitiesAtApply, frame);
      if (!instruction) return;
      setCodexOpen(false);
      void runEdit(instruction, null);
    },
    [geoBounds, runEdit, setCodexOpen],
  );

  return {
    acceptUploadedImage,
    onFileInputChange,
    onDragOver,
    onDragLeave,
    onDrop,
    submitQuery,
    planWorld,
    runEdit,
    submitEdit,
    geoApplyToImage,
  };
}
