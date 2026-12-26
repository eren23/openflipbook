import type { ScaleTier } from "./scale";

export type EntityKind = "person" | "place" | "item" | "creature";

export type EntityState = Record<string, string | number | boolean>;

export interface EntityBBox {
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  name: string;
  aliases: string[];
  appearance: string;
  interior_appearance?: string;
  reference_image_url: string | null;
  facts: string[];
  state: EntityState;
  first_seen_node_id: string | null;
  last_seen_node_id: string | null;
  appears_on_node_ids: string[];
  appearance_bboxes: Record<string, EntityBBox>;
  appearance_borders?: Record<string, [number, number][]>;
  pinned_by_user: boolean;
  confidence: number;
  updated_at: string;
}

export interface WorldVec2 {
  x: number;
  y: number;
}

export interface PlaceIdentityAnchor {
  node_id: string;
  image_key: string;
  bbox: EntityBBox;
}

export interface PlaceRenderReference {
  geo_id: string;
  label: string;
  visual: string;
  image_data_url: string;
  bbox: EntityBBox;
  provenance?: {
    kind: "curated" | "first_seen" | "source_bbox" | "map_projection";
    node_id: string;
    image_sha256: string;
  };
}

export interface PlaceUpdate {
  expected_updated_at: string;
  label?: string;
  visual?: string;
  identity_locked?: boolean;
  reference?: { node_id: string; bbox: EntityBBox } | null;
}

export interface WorldEntityGeo {
  floor_id?: string;
  room_id?: string;
  identity_anchor?: PlaceIdentityAnchor | null;
  identity_locked?: boolean;
  id: string;
  entity_id: string | null;
  parent_id?: string | null;
  kind: EntityKind;
  label: string;
  pos: WorldVec2;
  height: number;
  /** The picture does not show the height: it is a guess or the default. */
  height_guessed?: boolean;
  elevation?: number;
  footprint: { w: number; d: number };
  scale?: number;
  scale_tier?: ScaleTier;
  heading?: number;
  visual: string;
  state: EntityState;
  confidence: number;
  source: "extracted" | "user" | "derived";
  updated_at: string;
  scene_id?: string | null;
  border?: WorldVec2[];
  height_m?: number;
}

export interface ObserverPose {
  pos: WorldVec2;
  eye_height: number;
  gaze: number;
  pitch?: number;
  fov: number;
}

export interface MapCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WalkClipRow {
  from_shot: number;
  to_shot: number;
  video_url: string;
  model: string;
  seconds: number;
  play_until?: number;
}

export interface WalkShotRow {
  index: number;
  distance: number;
  sees: { label: string; share: number }[];
}

export interface StoredWalk {
  clips: WalkClipRow[];
  shots: WalkShotRow[];
  spent_usd: number;
  created_at: string;
}

export type ViewLevel = "map" | "building" | "street" | "eye";

export type ViewSpecProjection = "top_down" | "oblique" | "isometric" | "eye_level";

export interface ViewSpec {
  projection: ViewSpecProjection;
  pitch_deg?: number;
  azimuth_deg?: number;
  camera_height?: "ground" | "eye" | "rooftop" | "aerial" | number;
  fov_deg?: number;
  source: "policy" | "user" | "estimated";
}

export interface SceneView {
  node_id: string;
  level: ViewLevel;
  observer: ObserverPose | null;
  map_crop: MapCrop | null;
  closeup?: boolean;
  focus_id?: string | null;
  scale_tier?: ScaleTier;
  view?: ViewSpec | null;
  enter_index?: number | null;
  place_form?: string;
}

export interface TransitionContextV1 {
  version: 1;
  source_node_id: string;
  source_image_key: string;
  target_point: { x_pct: number; y_pct: number };
  target_geo_id: string | null;
  target_bbox: EntityBBox | null;
  target_provenance: "tap" | "source_bbox";
  source_view: SceneView | null;
  destination_view: SceneView | null;
}

export type TransitionSeed = Omit<
  TransitionContextV1,
  "source_image_key" | "destination_view"
>;

export interface ProjectedEntity {
  id: string;
  label: string;
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  depth: number;
  h_pos: string;
  v_pos: string;
  size: string;
}

export type ViewProjection = "top_down" | "oblique" | "perspective";

export interface ViewEstimate {
  level: ViewLevel;
  projection: ViewProjection;
  pitch_deg: number;
  scale_tier?: ScaleTier;
  confidence?: number;
}

export interface WorldMapSnapshot {
  session_id: string;
  entities: WorldEntityGeo[];
  bounds: MapCrop;
  schema_version: number;
  updated_at: string;
}

export interface ExtractedEntity {
  kind: EntityKind;
  name: string;
  aliases?: string[];
  appearance: string;
  facts?: string[];
  state?: EntityState;
  confidence: number;
  bbox?: EntityBBox | null;
  border?: [number, number][] | null;
}

export interface EntityUpdate {
  match_name: string;
  changes: Partial<Pick<Entity, "name" | "appearance" | "facts" | "state" | "aliases">>;
  confidence: number;
  bbox?: EntityBBox | null;
  border?: [number, number][] | null;
}

export interface EntityExtractionResult {
  added: ExtractedEntity[];
  updated: EntityUpdate[];
}

export interface ExtractEntitiesRequestBody {
  session_id: string;
  node_id: string;
  image_data_url: string;
  caption: string;
  scene_description?: string | null;
  prior_entities: Array<Pick<Entity, "id" | "kind" | "name" | "aliases" | "appearance">>;
  trace_id?: string;
}

export interface ExtractEntitiesResponse {
  result: EntityExtractionResult;
  trace_id?: string;
}

export interface WorldStateSnapshot {
  session_id: string;
  entities: Entity[];
  updated_at: string;
}

export type WorldEntityMutation =
  | { op: "create"; entity: Omit<Entity, "id" | "updated_at"> }
  | { op: "rename"; id: string; name: string; aliases?: string[] }
  | { op: "merge"; source_id: string; target_id: string }
  | { op: "delete"; id: string }
  | { op: "undo_delete"; id: string }
  | { op: "pin"; id: string; pinned: boolean }
  | { op: "set_appearance"; id: string; appearance: string; reference_image_url?: string | null };

export type EntityGeoEdit =
  | { op: "move"; target: string; dx: number; dy: number }
  | { op: "set_height"; target: string; height: number }
  | { op: "set_appearance"; target: string; visual: string }
  | { op: "remove"; target: string }
  | {
      op: "add";
      label: string;
      pos: WorldVec2;
      height?: number;
      footprint?: { w: number; d: number };
    };

export interface EntityEditPlan {
  edits: EntityGeoEdit[];
  blast_radius: string[];
}

export interface EditEntitiesRequestBody {
  session_id: string;
  instruction: string;
  entities: Array<
    Pick<
      WorldEntityGeo,
      "id" | "entity_id" | "label" | "pos" | "height" | "footprint" | "visual"
    >
  >;
  references?: Record<string, string[]>;
  scene_view?: SceneView | null;
  trace_id?: string;
}

export interface EditEntitiesResponse {
  plan: EntityEditPlan;
  trace_id?: string;
}

export type SpatialRelation =
  | "near"
  | "on_wall"
  | "behind"
  | "in_front_of"
  | "left_of"
  | "right_of"
  | "inside"
  | "on_top_of"
  | "facing";

export interface PlannedEntity {
  ref: string;
  kind: EntityKind;
  label: string;
  visual: string;
  footprint?: { w: number; d: number };
  height?: number;
  count?: number;
}

export interface PlannedRelation {
  subject: string;
  relation: SpatialRelation;
  object: string;
  gap?: number;
}

export interface EmptyRegion {
  ref: string;
  note: string;
  approx?: { x: number; y: number; w: number; h: number };
}

export interface SceneGraph {
  place_label: string;
  place_kind: EntityKind;
  bounds_hint?: { w: number; h: number };
  entities: PlannedEntity[];
  relations: PlannedRelation[];
  empty_regions: EmptyRegion[];
  clarifiers: string[];
  contradictions: string[];
}

export interface PlanWorldResponse {
  graph: SceneGraph;
  solved: WorldEntityGeo[] | null;
  trace_id?: string;
}
