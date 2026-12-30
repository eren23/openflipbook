import type {
  AspectRatio,
  Autonomy,
  EnterAs,
  ImageTier,
  RenderMode,
  ScaleKind,
  ScaleTier,
} from "./scale";
import type {
  EntityKind,
  EntityState,
  PlaceRenderReference,
  ProjectedEntity,
  SceneView,
} from "./world";

export type GenerateMode = "query" | "tap" | "edit" | "expand" | "ascend";
export type SourceKind = "map" | "ground" | "interior";

/** The words of a page that explains. The planner decides them once. The picture, the
 *  text under it, the words to tap and the next page all use these. A page that has
 *  them is a page of a book and not a place. */
export interface Lesson {
  /** Two or three sentences. */
  text: string;
  /** The only words in the picture. Each one opens the next page. */
  labels: string[];
  /** The look of the whole book. */
  style: string;
  /** The word of the last page that opened this one. */
  word?: string;
  /** The pencil plan of the picture, one thing on each line. The painter works over it, and the next page starts from it. */
  drawing?: string;
  /** Where the labels are in the picture. Only when somebody has looked. */
  spots?: LessonSpot[];
  /** The page moves: the stored clip that starts and ends with its picture. */
  loop?: string;
}

/** [left, top, right, bottom], from 0 to 1. */
export type SpotBox = [number, number, number, number];

/** A label in the picture: its printed word, and the thing that it names. */
export interface LessonSpot {
  label: string;
  word: SpotBox;
  thing: SpotBox;
}

/** A line or an area of the pencil plan, or the words of a label with their middle point. The sheet is 1600 x 900. */
export type PencilStroke =
  | { d: string; color: string; width: number; fill?: string; dash?: boolean }
  | { words: string; x: number; y: number };

/** A page that the reader has read on the way to a new one. */
export interface TrailPage {
  title: string;
  text: string;
  labels: string[];
  /** The pencil plan. Only the last page has it. */
  drawing?: string;
}

/** A page that is written and not painted yet. The browser only keeps it until the tap. */
export interface PlannedPage {
  page_title: string;
  text: string;
  labels: string[];
  style: string;
  drawing: string;
  prompt?: string;
  same?: string;
  view?: string;
  author?: string;
}

export interface GenerateRequestBody {
  /** Only the web proxy can enable private evidence for the owner. */
  capture_evidence?: boolean;
  target_geo_id?: string;
  place_reference?: PlaceRenderReference;
  strict_world?: boolean;
  arrival_intent?: "exterior" | "interior";
  query: string;
  aspect_ratio: AspectRatio;
  web_search: boolean;
  session_id: string;
  current_node_id: string;
  mode?: GenerateMode;
  image?: string;
  parent_query?: string;
  parent_title?: string;
  click?: { x_pct: number; y_pct: number };
  click_hint?: string;
  image_tier?: ImageTier;
  image_model?: string;
  max_attempts?: number;
  verify?: boolean;
  skip_draft?: boolean;
  edit_instruction?: string;
  sketch_input?: Record<string, unknown> | null;
  edit_mask?: string;
  edit_region?: { x: number; y: number; w: number; h: number };
  output_locale?: string;
  prefetched_subject?: string;
  prefetched_style?: string;
  prefetched_subject_context?: string;
  prefetched_enter_as?: EnterAs;
  prefetched_place_form?: string;
  prefetched_surroundings?: string;
  surroundings_pov?: boolean;
  surroundings_behind?: string;
  prior_rejected_subject?: string;
  session_style_anchor?: string;
  world_context?: WorldContextEntity[];
  condition_image_urls?: string[];
  condition_roles?: string[];
  world_mode?: boolean;
  autonomy?: Autonomy;
  render_mode?: RenderMode;
  /** Only the web server fills this, from the saved pages. */
  trail?: TrailPage[];
  /** Write the pages behind these words and paint none of them. */
  plan_words?: string[];
  /** The page is written already: only paint it. */
  plan?: PlannedPage;
  suppress_map_labels?: boolean;
  /** A typed prompt on a later page. Its level is not known, and the places of
   *  the page before are not part of it. */
  unframed?: boolean;
  outward_depth?: number;
  outward_context?: string;
  source_kind?: SourceKind;
  known_neighbors?: string[];
  around_tier?: ScaleTier;
  scene_view?: SceneView;
  expected_layout?: ProjectedEntity[];
  layout_legend?: { color: string; label: string }[];
  trace_id?: string;
}

// Strict discriminated union view of a generate command by mode.
export type GenerateCommand =
  | (GenerateRequestBody & { mode: "query" })
  | (GenerateRequestBody & { mode: "tap"; click: { x_pct: number; y_pct: number }; image: string })
  | (GenerateRequestBody & { mode: "edit"; image: string; edit_instruction: string })
  | (GenerateRequestBody & { mode: "expand"; image?: string })
  | (GenerateRequestBody & { mode: "ascend"; image: string });

export interface WorldContextEntity {
  id: string;
  kind: EntityKind;
  name: string;
  aliases: string[];
  appearance: string;
  /** The saved look of the inside, for the next entry. */
  interior_appearance?: string;
  reference_image_url?: string | null;
  state?: EntityState;
  footprint?: { w: number; d: number };
  height?: number;
  location_hint?: string;
}

export interface ResolveClickRequestBody {
  image_data_url: string;
  x_pct: number;
  y_pct: number;
  parent_title?: string;
  parent_query?: string;
  output_locale?: string;
  prior_rejected_subject?: string;
  world_mode?: boolean;
  autonomy?: Autonomy;
  trace_id?: string;
}

export interface ResolveClickPoint {
  x: number;
  y: number;
}

export interface ResolveClickBBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ResolveClickResponse {
  subject: string;
  style: string;
  subject_context?: string;
  groundable?: boolean;
  confidence?: number;
  point?: ResolveClickPoint | null;
  bbox?: ResolveClickBBox | null;
  enter_as?: EnterAs;
  place_form?: string;
  clarifiers?: string[];
  surroundings?: string;
}

export interface GenerateProgressEvent {
  type: "progress";
  frame_index: number;
  jpeg_b64: string;
  trace_id?: string;
}

export interface Citation {
  url: string;
  title?: string | null;
}

export interface GroundingSummary {
  score: number;
  mean_iou: number;
  matched: string[];
  missing: string[];
  extra: string[];
  repaired: boolean;
  iterations: number;
}

export interface EditVerdict {
  alignment: number | null;
  medium: number | null;
  outside_change: number | null;
  attempts: number;
  accepted: boolean;
}

export interface DecisionReceipt {
  id: string;
  site: string;
  mode: string;
  verdict: Record<string, string | null>;
  incumbent: Record<string, string | null>;
  agree: boolean | null;
  p: Record<string, number>;
  applied: boolean;
  latency_ms: number;
  cost_usd: number;
  error: string | null;
}

export interface FeatureMark {
  name: string;
  status: "kept" | "changed" | "missing" | "occluded";
}

export interface NeighborMark {
  name: string;
  status: "correct" | "moved" | "missing" | "occluded";
}

export interface SentRefRecord {
  role: string;
  sha256: string;
  bytes: number;
}

export interface RejectedAttemptRecord {
  attempt: number;
  sha256: string;
  same_place: number | null;
  conformance: number | null;
  medium: number | null;
  detail: number | null;
  interior: number | null;
  rationale: string;
}

export interface ViewVerdict {
  arrival?: {
    status: "pass" | "fail" | "unknown";
    checks: Record<
      "near_target" | "exterior" | "single_target" | "scene_not_map",
      "pass" | "fail" | "unknown"
    >;
    rationale: string;
  };
  same_place: number | null;
  conformance: number | null;
  medium: number | null;
  detail: number | null;
  interior: number | null;
  attempts: number;
  accepted: boolean;
  feature_marks?: FeatureMark[];
  neighbor_marks?: NeighborMark[];
  rationale?: string;
}

export interface GenerateFinalEvent {
  type: "final";
  image_data_url: string;
  page_title: string;
  image_model: string;
  prompt_author_model: string;
  session_id: string;
  final_prompt: string;
  lesson?: Lesson;
  sources?: Citation[];
  image_op?: string;
  grounding?: GroundingSummary;
  edit_verdict?: EditVerdict;
  view_verdict?: ViewVerdict;
  sent_refs?: SentRefRecord[];
  rejected_attempts?: RejectedAttemptRecord[];
  render_unjudged?: boolean;
  layout_suppressed?: boolean;
  scene_view?: Partial<SceneView>;
  session_spend_estimate?: number;
  /** Nobody could paint the page, and this is why. Its picture is the pencil plan. */
  unpainted?: string;
  decisions?: DecisionReceipt[];
  trace_id?: string;
}

export interface GenerateErrorEvent {
  type: "error";
  candidate_image_data_url?: string;
  view_verdict?: ViewVerdict;
  session_spend_estimate?: number;
  message: string;
  detail?: string;
  trace_id?: string;
}

export type GenerateStage =
  | "click_resolving"
  | "click_resolved"
  | "planning"
  | "drawing" // the pencil plan of a page that explains: `strokes` are its new lines
  | "generating_image"
  | "planning_place" // a typed place: where everything stands, in meters
  | "painting_place" // the painter works over the drawing of this plan. The next progress frame is the map from above
  | "draft"
  | "verifying";

export interface GenerateStatusEvent {
  type: "status";
  stage: GenerateStage;
  page_title?: string;
  /** With "planning" and "generating_image": the reader gets the words before the picture. */
  lesson?: Lesson;
  /** With "drawing". */
  strokes?: PencilStroke[];
  subject?: string;
  groundable?: boolean;
  confidence?: number;
  point?: ResolveClickPoint | null;
  bbox?: ResolveClickBBox | null;
  trace_id?: string;
}

/** The answer to `plan_words`: one for each word, as soon as it is ready. */
export interface GeneratePlannedEvent {
  type: "planned";
  word: string;
  plan: PlannedPage;
  trace_id?: string;
}

export interface GenerateNeighborEvent {
  type: "neighbor";
  subject: string;
  scale: ScaleKind;
  page_title: string;
  image_data_url: string;
  image_model: string;
  prompt_author_model: string;
  final_prompt: string;
  lesson?: Lesson;
  session_id: string;
  index: number;
  total: number;
  scene_view?: SceneView;
  trace_id?: string;
}

export interface GenerateExpandDoneEvent {
  type: "expand_done";
  count: number;
  failed?: number;
  trace_id?: string;
}

export interface GenerateAscendReadyEvent {
  type: "ascend_ready";
  view_verdict?: ViewVerdict;
  page_title: string;
  image_data_url: string;
  image_model: string;
  prompt_author_model: string;
  final_prompt: string;
  scale_tier: ScaleTier;
  from_tier: ScaleTier;
  session_id: string;
  render_unjudged?: boolean;
  source_rect?: {
    x_pct: number;
    y_pct: number;
    w_pct: number;
    h_pct: number;
    score: number;
  };
  trace_id?: string;
}

export type GenerateEvent =
  | GeneratePlannedEvent
  | GenerateStatusEvent
  | GenerateProgressEvent
  | GenerateFinalEvent
  | GenerateErrorEvent
  | GenerateNeighborEvent
  | GenerateExpandDoneEvent
  | GenerateAscendReadyEvent;

export interface NodeRecord {
  id: string;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_url: string;
  image_model: string;
  prompt_author_model: string;
  created_at: string;
}

export interface NodeCreateRequest {
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_variants: Record<AspectRatio, string>;
  image_model: string;
  prompt_author_model: string;
}
