import type { Collection, Document } from "mongodb";
import type {
  Entity,
  EntityBBox,
  EntityExtractionResult,
  EntityKind,
  EntityState,
  EntityUpdate,
  ExtractedEntity,
  WorldContextEntity,
  WorldEntityGeo,
  WorldStateSnapshot,
} from "@openflipbook/config";
import { getDb } from "./db";
import { optimisticReplace } from "./optimistic-update";

const COLLECTION = "world_state";
const SCHEMA_VERSION = 1;
const MIN_ADDED_CONFIDENCE = 0.3;
const MAX_FACTS_PER_ENTITY = 12;
const MAX_PRIOR_ENTITIES_FOR_EXTRACTION = 30;
// Continuity injection — how many entities to ship into the planner's context.
// Smaller than the extraction prior slice because every entity inflates the
// image-gen prompt with an appearance sentence the renderer has to honour; too
// many and the prompt drifts.
const MAX_CONTINUITY_ENTITIES = 8;

// Causality state-write gate. Entity state promotes to a sticky cross-page
// constraint in the planner, so low-confidence state diffs are dropped and
// keys restricted to a canonical allow-list before reaching the registry.
// This guard is the enforcement point; the extractor prompt has a companion nudge.
const MIN_STATE_WRITE_CONFIDENCE = 0.6;

// Canonical state keys the planner is willing to honour. Anything else
// the VLM emits is logged (so we can grow the list deliberately) and
// dropped at the merge layer. The set deliberately stays small to keep
// the planner's CAUSALITY block tractable.
const CANONICAL_STATE_KEYS = new Set([
  // Doors / portals / containers.
  "open",
  "closed",
  "locked",
  "broken",
  // Light + fire.
  "lit",
  "extinguished",
  "burning",
  // Living conditions.
  "wounded",
  "defeated",
  "asleep",
  "awake",
  "alive",
  "dead",
  // Presence / location.
  "present",
  "absent",
  "hidden",
  // Pose / state.
  "posture",
  // Inventory / ownership.
  "held_by",
  "location",
  // Environmental.
  "time",
  "weather",
]);

interface EntityDoc {
  scene_id?: string;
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
  // Sparse map node_id → bbox. Pre-Phase-4 docs have no entries; the
  // hover-chip overlay falls back to no-render in that case.
  appearance_bboxes: Record<string, EntityBBox>;
  // Sparse map node_id → SAM3 border polygon ([x,y] pairs, 0..1 image space).
  // Populated behind WORLD_SEGMENT_BORDERS; absent on older/box-only docs.
  appearance_borders?: Record<string, [number, number][]>;
  pinned_by_user: boolean;
  confidence: number;
  updated_at: Date;
  // Soft-delete tombstone. When non-null, the entity is hidden from snapshot
  // reads and excluded from the continuity slice, but its name + aliases STILL
  // participate in the in-payload index so the extractor can't silently re-add
  // the same character. The codex panel offers a brief Undo window; otherwise
  // tombstones accumulate (a future purge sweep collapses them ~30 days out).
  deleted_at?: Date | null;
  // The map geometry the delete removed, so an Undo can put it back. Without
  // it an undone delete returned to the codex with no footprint at all.
  // Server-side only: a tombstoned entity is filtered out of every snapshot.
  deleted_geos?: WorldEntityGeo[] | null;
}

interface WorldStateDoc extends Document {
  _id: string;
  entities: EntityDoc[];
  updated_at: Date;
  schema_version: number;
}

async function collection(): Promise<Collection<WorldStateDoc>> {
  const db = await getDb();
  return db.collection<WorldStateDoc>(COLLECTION);
}

function entityToWire(doc: EntityDoc): Entity {
  return {
    id: doc.id,
    kind: doc.kind,
    name: doc.name,
    aliases: doc.aliases,
    appearance: doc.appearance,
    ...(doc.interior_appearance ? { interior_appearance: doc.interior_appearance } : {}),
    reference_image_url: doc.reference_image_url,
    facts: doc.facts,
    state: doc.state,
    first_seen_node_id: doc.first_seen_node_id,
    last_seen_node_id: doc.last_seen_node_id,
    appears_on_node_ids: doc.appears_on_node_ids,
    appearance_bboxes: doc.appearance_bboxes ?? {},
    appearance_borders: doc.appearance_borders ?? {},
    pinned_by_user: doc.pinned_by_user,
    confidence: doc.confidence,
    updated_at: doc.updated_at.toISOString(),
  };
}

function snapshotFromDoc(doc: WorldStateDoc): WorldStateSnapshot {
  return {
    session_id: doc._id,
    entities: doc.entities.map(entityToWire),
    updated_at: doc.updated_at.toISOString(),
  };
}

function emptySnapshot(sessionId: string): WorldStateSnapshot {
  return {
    session_id: sessionId,
    entities: [],
    updated_at: new Date(0).toISOString(),
  };
}

export async function getWorldState(
  sessionId: string
): Promise<WorldStateSnapshot> {
  const col = await collection();
  const doc = await col.findOne({ _id: sessionId });
  if (!doc) return emptySnapshot(sessionId);
  // Snapshot readers never see tombstoned entities. The in-payload merge
  // index DOES still include them (see `applyExtractionToEntities`) so
  // the extractor's re-add gets silently dropped.
  const live: WorldStateDoc = {
    ...doc,
    entities: doc.entities.filter((e) => !e.deleted_at),
  };
  return snapshotFromDoc(live);
}

// Pick the slice of the current registry most likely to overlap a freshly
// generated page. We send name + appearance only — enough for the VLM to
// decide "same as before" vs "new entity" without paying for the whole
// registry every call.
//
// Scoring (higher = more likely to ship): a base recency score (0..1,
// linear over the registry's age range) plus a strong overlap bonus when
// the caption / scene description contains the entity's name or any
// alias as a whole-word substring. Pinned entries get a guaranteed
// inclusion floor so user-curated characters always stay in scope.
export async function listPriorEntitiesForExtraction(
  sessionId: string,
  captionHint?: string
): Promise<Array<Pick<Entity, "id" | "kind" | "name" | "aliases" | "appearance">>> {
  const col = await collection();
  const doc = await col.findOne(
    { _id: sessionId },
    { projection: { entities: 1 } }
  );
  if (!doc || !doc.entities || doc.entities.length === 0) return [];
  // Tombstoned entities are not eligible for the prior slice. The extractor
  // would otherwise see them, match them to a depicted character, and emit a
  // presence-ping that revives the registry entry.
  // A 3D editor scene copies the painted town under the same names. The
  // painted entity owns the name on pages; a match on the copy would pin
  // bboxes (and derived geos) to the editor object instead.
  const painted = new Set(doc.entities.filter((e) => !e.deleted_at && !e.scene_id).map((e) => e.name.trim().toLowerCase()));
  const liveEntities = doc.entities.filter((e) => !e.deleted_at && !(e.scene_id && painted.has(e.name.trim().toLowerCase())));
  if (liveEntities.length === 0) return [];

  const hintLower = (captionHint ?? "").toLowerCase();
  const wordBoundary = (needle: string): boolean => {
    if (!needle) return false;
    const n = needle.toLowerCase();
    if (!hintLower.includes(n)) return false;
    // Reject substring-only hits like "ana" in "banana" — match whole
    // words / hyphen-bounded fragments so a generic noun in the caption
    // doesn't falsely pull an unrelated entity into scope.
    const idx = hintLower.indexOf(n);
    const before = idx === 0 ? "" : hintLower[idx - 1] ?? "";
    const after =
      idx + n.length >= hintLower.length
        ? ""
        : hintLower[idx + n.length] ?? "";
    const isBoundary = (c: string) => !c || !/[a-z0-9]/i.test(c);
    return isBoundary(before) && isBoundary(after);
  };

  // Time scale: how far each doc's updated_at sits between oldest and newest.
  // 1.0 = freshest, 0.0 = oldest. Single-entity registries get 1.0 by default.
  const times = liveEntities.map((e) => e.updated_at.getTime());
  const newest = Math.max(...times);
  const oldest = Math.min(...times);
  const span = Math.max(1, newest - oldest);

  type Scored = (typeof liveEntities)[number] & { _score: number };
  const scored: Scored[] = liveEntities.map((e) => {
    const recency = (e.updated_at.getTime() - oldest) / span;
    const nameHit = wordBoundary(e.name) ? 1 : 0;
    const aliasHit = e.aliases.some(wordBoundary) ? 0.6 : 0;
    const pinBoost = e.pinned_by_user ? 0.4 : 0;
    return { ...e, _score: recency + nameHit + aliasHit + pinBoost };
  });
  scored.sort((a, b) => b._score - a._score);
  return scored.slice(0, MAX_PRIOR_ENTITIES_FOR_EXTRACTION).map((e) => ({
    id: e.id,
    kind: e.kind,
    name: e.name,
    aliases: e.aliases,
    appearance: e.appearance,
  }));
}

export interface MergeExtractionOptions {
  isInterior?: boolean;
  checkFailed?: boolean;
  focusEntityId?: string | null;
}

interface MergeExtractionInput {
  session_id: string;
  node_id: string;
  result: EntityExtractionResult;
  options?: MergeExtractionOptions;
}

export interface MergeExtractionOutput {
  snapshot: WorldStateSnapshot;
  added_ids: string[];
  updated_ids: string[];
}

// Optimistic-concurrency retries. Two parallel extractions for the same
// session would otherwise both read the same doc and the later replaceOne
// would silently overwrite the earlier. We filter the write on
// `updated_at` (the read's seen timestamp) and re-run the merge on
// conflict. 4 attempts is well over the realistic burst — extraction is
// fire-and-forget per page so contention is bursty but rarely deep.
const OPTIMISTIC_RETRY_LIMIT = 4;

// Apply an extraction result to the world_state doc, allocating ids for
// brand-new entities and folding `updated` diffs into the existing records.
// Idempotent at the field level — same payload run twice produces the same
// state (facts are merged uniquely; node_ids are de-duped).
//
// Concurrency: we run a read-modify-write loop. For an existing row, the
// `replaceOne` filter pins on `updated_at` so two parallel writers
// serialise; the loser retries (capped at OPTIMISTIC_RETRY_LIMIT).
// For a fresh row we use `insertOne` and recover from the duplicate-key
// error by falling through into the optimistic-replace path — that
// closes the previous gap where two parallel first-writes could both
// upsert and clobber.
export async function mergeExtraction(
  input: MergeExtractionInput
): Promise<MergeExtractionOutput> {
  if (input.options?.checkFailed) {
    return {
      snapshot: await getWorldState(input.session_id),
      added_ids: [],
      updated_ids: [],
    };
  }
  const col = await collection();
  // The merge result (added/updated ids) is produced as a side effect of
  // building the replacement doc; capture it from the winning build.
  let result: ApplyResult = { added_ids: [], updated_ids: [] };
  const next = await optimisticReplace<WorldStateDoc>(
    col,
    input.session_id,
    (existing) => {
      const entities: EntityDoc[] = existing
        ? existing.entities.map(cloneEntity)
        : [];
      const now = new Date();
      result = applyExtractionToEntities(
        entities,
        input.node_id,
        input.result,
        now,
        input.options
      );
      return {
        _id: input.session_id,
        entities,
        updated_at: now,
        schema_version: SCHEMA_VERSION,
      };
    },
    {
      retryLimit: OPTIMISTIC_RETRY_LIMIT,
      isDuplicateKeyError,
      label: "mergeExtraction",
    }
  );
  return {
    snapshot: snapshotFromDoc(next),
    added_ids: result.added_ids,
    updated_ids: result.updated_ids,
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  // Mongo duplicate-key error is exposed as MongoServerError with code 11000.
  // Defensive against missing fields so we don't swallow unrelated errors.
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  return code === 11000;
}

function cloneEntity(e: EntityDoc): EntityDoc {
  return {
    ...e,
    aliases: e.aliases.slice(),
    facts: e.facts.slice(),
    state: { ...e.state },
    appears_on_node_ids: e.appears_on_node_ids.slice(),
    appearance_bboxes: { ...(e.appearance_bboxes ?? {}) },
    appearance_borders: { ...(e.appearance_borders ?? {}) },
  };
}

interface ApplyResult {
  added_ids: string[];
  updated_ids: string[];
}

interface EntityNameIndex {
  get(name: string): EntityDoc | undefined;
  index(entity: EntityDoc): void;
  refresh(entity: EntityDoc, prevName: string, prevAliases: string[]): void;
}

function createEntityNameIndex(entities: EntityDoc[]): EntityNameIndex {
  const byNameLower = new Map<string, EntityDoc>();
  const index = (e: EntityDoc) => {
    byNameLower.set(e.name.toLowerCase(), e);
    for (const a of e.aliases) byNameLower.set(a.toLowerCase(), e);
  };
  // Tombstoned entries DO go into the index so the extractor's re-add path can
  // be silently suppressed (see `added` loop below). But they do NOT get
  // presence pings or facts merges; the user explicitly deleted them.
  for (const e of entities) index(e);
  return {
    get: (name: string) => byNameLower.get(name.toLowerCase()),
    index,
    // Drop stale keys pointing at `entity` that are not among its current
    // name/aliases. Necessary after a mid-payload rename so a later entry
    // mentioning the OLD name doesn't collapse into the renamed record.
    refresh(entity: EntityDoc, prevName: string, prevAliases: string[]) {
      if (entity.name !== prevName || entity.aliases !== prevAliases) {
        for (const k of [prevName.toLowerCase(), ...prevAliases.map((a) => a.toLowerCase())]) {
          if (byNameLower.get(k) === entity) byNameLower.delete(k);
        }
      }
      index(entity);
    },
  };
}

function createExtractedEntityDoc(a: ExtractedEntity, nodeId: string, now: Date): EntityDoc {
  // Even for brand-new entities, route state through the gate so a
  // single hallucinated low-confidence state diff can't seed the
  // registry with non-canonical keys. Pinned bypass doesn't apply
  // (the entity didn't exist before this turn).
  const gatedState = mergeEntityState({}, a.state ?? {}, a.confidence, false);
  return {
    id: crypto.randomUUID(),
    kind: a.kind,
    name: a.name,
    aliases: a.aliases ?? [],
    appearance: a.appearance,
    reference_image_url: null,
    facts: (a.facts ?? []).slice(0, MAX_FACTS_PER_ENTITY),
    state: gatedState,
    first_seen_node_id: nodeId,
    last_seen_node_id: nodeId,
    appears_on_node_ids: [nodeId],
    appearance_bboxes: a.bbox ? { [nodeId]: a.bbox } : {},
    appearance_borders: a.border ? { [nodeId]: a.border } : {},
    pinned_by_user: false,
    confidence: a.confidence,
    updated_at: now,
  };
}

const PLACE_STOP_WORDS = new Set([
  "room",
  "hall",
  "inside",
  "interior",
  "exterior",
  "view",
  "great",
  "grand",
  "large",
  "small",
  "main",
  "central",
  "north",
  "south",
  "east",
  "west",
  "city",
  "town",
  "place",
  "building",
  "street",
]);

function significantPlaceTokens(label: string): string[] {
  return label
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 4 && !PLACE_STOP_WORDS.has(tok));
}

function normalizeFocusId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw.startsWith("geo_") ? raw.slice(4) : raw;
}

function findFocusPlace(
  entities: EntityDoc[],
  focusEntityId: string | null | undefined,
): EntityDoc | undefined {
  const normalized = normalizeFocusId(focusEntityId);
  if (!normalized) return undefined;
  return entities.find(
    (e) => e.id === normalized && !e.deleted_at && e.kind === "place",
  );
}

function hasSharedPlaceToken(aTokens: string[], bTokens: string[]): boolean {
  for (const a of aTokens) {
    for (const b of bTokens) {
      if (a === b || (a.length >= 5 && b.startsWith(a)) || (b.length >= 5 && a.startsWith(b))) {
        return true;
      }
    }
  }
  return false;
}

function isWholeFrameInteriorAddition(added: ExtractedEntity, isInterior: boolean): boolean {
  if (!isInterior) return false;
  if (!added.bbox) return true;
  return added.bbox.w_pct * added.bbox.h_pct >= 0.45;
}

function isLikelyFocusPlaceAlias(
  focus: EntityDoc,
  added: ExtractedEntity,
  isInterior: boolean,
): boolean {
  if (added.kind !== "place") return false;
  if (isWholeFrameInteriorAddition(added, isInterior)) return true;
  const focusNames = [focus.name, ...focus.aliases].map((s) => s.toLowerCase());
  const addedAliases = (added.aliases ?? []).map((s) => s.toLowerCase());
  if (addedAliases.some((a) => focusNames.includes(a))) return true;
  const focusTokens = focusNames.flatMap(significantPlaceTokens);
  const addedTokens = [added.name, ...(added.aliases ?? [])].flatMap(significantPlaceTokens);
  return hasSharedPlaceToken(focusTokens, addedTokens);
}

function stripLocationForInterior(
  state: EntityState,
  protectExterior: boolean,
): EntityState {
  if (!protectExterior || !("location" in state)) return state;
  const { location: _dropped, ...rest } = state;
  return rest;
}

function mergeExtractedUpdate(
  u: EntityUpdate,
  nameIndex: EntityNameIndex,
  nodeId: string,
  now: Date,
  updatedIds: Set<string>,
  options?: MergeExtractionOptions,
): void {
  const target = nameIndex.get(u.match_name);
  if (!target || target.deleted_at) return;
  if (u.confidence < MIN_ADDED_CONFIDENCE && !target.pinned_by_user) return;
  const prevName = target.name;
  const prevAliases = target.aliases;
  applyUpdate(target, u, nodeId, now, Boolean(options?.isInterior));
  nameIndex.refresh(target, prevName, prevAliases);
  updatedIds.add(target.id);
}

function resolveAdditionTarget(
  a: ExtractedEntity,
  nameIndex: EntityNameIndex,
  focusPlace: EntityDoc | undefined,
  isInterior: boolean,
): { target: EntityDoc; addNameAsAlias: boolean } | null {
  const direct = nameIndex.get(a.name);
  if (direct) return { target: direct, addNameAsAlias: false };
  if (focusPlace && isLikelyFocusPlaceAlias(focusPlace, a, isInterior)) {
    return { target: focusPlace, addNameAsAlias: true };
  }
  return null;
}

function mergeExtractedAddition(
  a: ExtractedEntity,
  entities: EntityDoc[],
  nameIndex: EntityNameIndex,
  nodeId: string,
  now: Date,
  addedIds: string[],
  updatedIds: Set<string>,
  focusPlace: EntityDoc | undefined,
  isInterior: boolean,
): void {
  if (a.confidence < MIN_ADDED_CONFIDENCE) return;
  const matched = resolveAdditionTarget(a, nameIndex, focusPlace, isInterior);
  if (matched) {
    // Tombstone wins: re-add by the same name is suppressed (the
    // whole point of soft-delete is to break the whack-a-mole loop).
    if (matched.target.deleted_at) return;
    const prevName = matched.target.name;
    const prevAliases = matched.target.aliases;
    reconcileAddedIntoExisting(
      matched.target,
      a,
      nodeId,
      now,
      isInterior,
      matched.addNameAsAlias,
    );
    updatedIds.add(matched.target.id);
    nameIndex.refresh(matched.target, prevName, prevAliases);
    return;
  }
  const doc = createExtractedEntityDoc(a, nodeId, now);
  entities.push(doc);
  nameIndex.index(doc);
  addedIds.push(doc.id);
}

// Pure merge: applies an extraction result to an in-memory entities array.
// Exported for the optimistic retry loop AND the test surface. Mutates
// `entities` in place. The lowercase-name index is rebuilt incrementally
// so renames/aliases produced earlier in the same payload are visible to
// later entries.
function applyExtractionToEntities(
  entities: EntityDoc[],
  nodeId: string,
  result: EntityExtractionResult,
  now: Date,
  options?: MergeExtractionOptions,
): ApplyResult {
  if (options?.checkFailed) {
    return { added_ids: [], updated_ids: [] };
  }
  const nameIndex = createEntityNameIndex(entities);
  const focusPlace = findFocusPlace(entities, options?.focusEntityId);
  const isInterior = Boolean(options?.isInterior);
  const added_ids: string[] = [];
  const updated_ids = new Set<string>();
  for (const u of result.updated) {
    mergeExtractedUpdate(u, nameIndex, nodeId, now, updated_ids, options);
  }
  for (const a of result.added) {
    mergeExtractedAddition(
      a,
      entities,
      nameIndex,
      nodeId,
      now,
      added_ids,
      updated_ids,
      focusPlace,
      isInterior,
    );
  }
  return { added_ids, updated_ids: Array.from(updated_ids) };
}

function recordEntityPresence(
  target: EntityDoc,
  nodeId: string,
  bbox: EntityUpdate["bbox"],
  border: EntityUpdate["border"],
  confidence: number,
  now: Date,
): void {
  if (!target.appears_on_node_ids.includes(nodeId)) {
    target.appears_on_node_ids.push(nodeId);
  }
  // Re-localized box for THIS node: a recurring entity is detected again on
  // re-appearance, so it keeps a per-node bbox. Without this the entity drops
  // out of the world map + overlay every time it's re-seen.
  if (bbox) {
    target.appearance_bboxes = {
      ...target.appearance_bboxes,
      [nodeId]: bbox,
    };
  }
  if (border) {
    target.appearance_borders = {
      ...(target.appearance_borders ?? {}),
      [nodeId]: border,
    };
  }
  target.last_seen_node_id = nodeId;
  target.updated_at = now;
  // Confidence drifts upward as the entity is seen again — a strong signal
  // of "yes this is a real recurring entity", which dampens user-delete
  // sweeps that filter on low confidence.
  target.confidence = Math.min(1, Math.max(target.confidence, confidence));
}

function applyAppearanceUpdate(
  target: EntityDoc,
  rawAppearance: string | undefined,
  protectExterior: boolean,
): void {
  if (typeof rawAppearance !== "string" || !rawAppearance.trim() || target.pinned_by_user) {
    return;
  }
  if (protectExterior) {
    target.interior_appearance = rawAppearance.trim();
    return;
  }
  target.appearance = rawAppearance.trim();
}

function applyTextualChanges(
  target: EntityDoc,
  c: EntityUpdate["changes"],
  protectExterior: boolean,
): void {
  if (
    typeof c.name === "string" &&
    c.name.trim() &&
    !target.pinned_by_user &&
    !protectExterior
  ) {
    // Do not auto-rename pinned entities or exterior place records from a room view.
    target.name = c.name.trim();
  }
  if (Array.isArray(c.aliases)) {
    target.aliases = dedupeStrings([...target.aliases, ...c.aliases]);
  }
  applyAppearanceUpdate(target, c.appearance, protectExterior);
  if (Array.isArray(c.facts) && c.facts.length) {
    target.facts = dedupeStrings([...target.facts, ...c.facts]).slice(
      0,
      MAX_FACTS_PER_ENTITY
    );
  }
}

// Applies an extractor `updated` entry. Empty `changes` is a deliberate
// presence-ping (see `_coerce_entity_update` in providers/llm.py): the
// entity reappeared but nothing new was observed, so we still bump
// last_seen + appears_on + confidence so the entity stays inside the
// recency-based prior slice on the next page.
function applyUpdate(
  target: EntityDoc,
  update: EntityUpdate,
  nodeId: string,
  now: Date,
  isInterior = false,
): void {
  const protectExterior = isInterior && target.kind === "place";
  const c = update.changes;
  applyTextualChanges(target, c, protectExterior);
  if (c.state && typeof c.state === "object" && !Array.isArray(c.state)) {
    // Incoming-wins on extractor diffs; user-CRUD merges use target-wins.
    // Documented in mergeEntities so the two policies don't drift again.
    // Gate state writes on confidence + canonical key allow-list.
    target.state = mergeEntityState(
      target.state,
      stripLocationForInterior(c.state as EntityState, protectExterior),
      update.confidence,
      target.pinned_by_user
    );
  }
  recordEntityPresence(target, nodeId, update.bbox, update.border, update.confidence, now);
}

// Gated state merge. Any key/value the VLM emits would otherwise land in Mongo
// and get promoted to a sticky cross-page constraint by the planner's CAUSALITY
// clause, so a write requires enough confidence AND a key in a small canonical
// allow-list. Pinned entities bypass the confidence floor (the user explicitly
// trusts that record), but the key filter still applies because the planner
// only knows how to render canonical keys.
export function mergeEntityState(
  target: EntityState,
  incoming: EntityState,
  confidence: number,
  pinnedTarget: boolean
): EntityState {
  if (!pinnedTarget && confidence < MIN_STATE_WRITE_CONFIDENCE) return target;
  const next: EntityState = { ...target };
  for (const [rawKey, rawValue] of Object.entries(incoming ?? {})) {
    const key = rawKey.trim().toLowerCase();
    if (!key || !CANONICAL_STATE_KEYS.has(key)) {
      // Log once per call so we can grow the allow-list deliberately. In
      // the browser this surfaces in the devtools console; in tests it's
      // silenced by vitest's default reporter.
      if (typeof console !== "undefined" && key) {
        console.warn(
          `[world-memory] dropping non-canonical state key "${key}"`
        );
      }
      continue;
    }
    const value = normaliseStateValue(rawValue);
    if (value === undefined) continue;
    next[key] = value;
  }
  return next;
}

const STRING_BOOL_STATES: Record<string, boolean> = {
  true: true,
  yes: true,
  false: false,
  no: false,
};

function normaliseStringStateValue(raw: string): string | boolean | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower in STRING_BOOL_STATES) return STRING_BOOL_STATES[lower];
  // Snap to lowercase for short canonical values so the planner sees
  // "open" not "OPEN" or "Open" — same instruction every time, cleaner
  // prompt-cache behaviour.
  return trimmed.length <= 24 ? lower : trimmed;
}

function normaliseStateValue(
  raw: string | number | boolean | undefined
): string | number | boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return raw;
  }
  if (typeof raw === "string") return normaliseStringStateValue(raw);
  return undefined;
}

function reconcileAddedAppearance(
  target: EntityDoc,
  rawAppearance: string,
  protectExterior: boolean,
): void {
  const trimmed = rawAppearance.trim();
  if (target.pinned_by_user || !trimmed) return;
  if (protectExterior) {
    target.interior_appearance = trimmed;
    return;
  }
  if (!target.appearance.trim()) {
    target.appearance = trimmed;
  }
}

function collectAddedAliases(
  target: EntityDoc,
  added: ExtractedEntity,
  addNameAsAlias: boolean,
): string[] {
  const extra = added.aliases ? added.aliases.slice() : [];
  if (addNameAsAlias && added.name.toLowerCase() !== target.name.toLowerCase()) {
    extra.push(added.name);
  }
  return extra;
}

function reconcileAddedIntoExisting(
  target: EntityDoc,
  added: ExtractedEntity,
  nodeId: string,
  now: Date,
  isInterior = false,
  addNameAsAlias = false,
): void {
  const protectExterior = isInterior && target.kind === "place";
  reconcileAddedAppearance(target, added.appearance, protectExterior);
  const extraAliases = collectAddedAliases(target, added, addNameAsAlias);
  if (extraAliases.length) {
    target.aliases = dedupeStrings([...target.aliases, ...extraAliases]);
  }
  if (added.facts?.length) {
    target.facts = dedupeStrings([...target.facts, ...added.facts]).slice(
      0,
      MAX_FACTS_PER_ENTITY
    );
  }
  if (added.state) {
    target.state = mergeEntityState(
      target.state,
      stripLocationForInterior(added.state as EntityState, protectExterior),
      added.confidence,
      target.pinned_by_user
    );
  }
  recordEntityPresence(target, nodeId, added.bbox, added.border, added.confidence, now);
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== "string") continue;
    const t = v.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

// Continuity injection ----------------------------------------
// Pure scoring exposed so the test suite can exercise it without a
// MongoDB. Higher score = more relevant to the upcoming generation.
// Inputs are all the lowercase tokens from the query / click subject /
// parent caption joined; an entity scores when its name or any alias
// appears as a whole-word match. Pinned entries get an inclusion floor
// so user-curated characters always survive into the planner context.
export function scoreEntitiesForContinuity(
  entities: Entity[],
  hintText: string,
  parentNodeId: string | null
): Entity[] {
  if (entities.length === 0) return [];
  const hint = (hintText ?? "").toLowerCase();
  const wholeWordMatch = (needle: string): boolean => {
    if (!needle) return false;
    const n = needle.toLowerCase();
    if (!hint.includes(n)) return false;
    const idx = hint.indexOf(n);
    const before = idx === 0 ? "" : hint[idx - 1] ?? "";
    const after =
      idx + n.length >= hint.length ? "" : hint[idx + n.length] ?? "";
    const isBoundary = (c: string) => !c || !/[a-z0-9]/i.test(c);
    return isBoundary(before) && isBoundary(after);
  };
  type Scored = Entity & { _score: number };
  const scored: Scored[] = entities.map((e) => {
    let score = 0;
    if (wholeWordMatch(e.name)) score += 1.0;
    if (e.aliases.some(wholeWordMatch)) score += 0.6;
    // Entity was on the parent page → there's a real chance the click
    // target is leading into a sub-view that should preserve it.
    if (parentNodeId && e.last_seen_node_id === parentNodeId) score += 0.5;
    if (parentNodeId && e.appears_on_node_ids.includes(parentNodeId)) {
      score += 0.3;
    }
    if (e.pinned_by_user) score += 0.8;
    return { ...e, _score: score };
  });
  // Drop entities with no signal at all; they'd just add noise to the
  // planner. Pinned entries already cleared the floor via the pin boost.
  // Recency is a tiebreaker AFTER signal-gating, not an inclusion driver
  // on its own — a fresh-but-irrelevant entity should not get shipped
  // just because its updated_at is recent.
  const survivors = scored.filter((e) => e._score > 0);
  for (const e of survivors) {
    e._score += Math.min(
      0.1,
      0.1 * Math.exp(-ageHoursFromIso(e.updated_at) / 24)
    );
  }
  return survivors.sort((a, b) => b._score - a._score);
}

function ageHoursFromIso(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 1_000_000;
  return (Date.now() - t) / 3_600_000;
}

function entityToContext(e: Entity): WorldContextEntity {
  return {
    id: e.id,
    kind: e.kind,
    name: e.name,
    aliases: e.aliases,
    appearance: e.appearance,
    reference_image_url: e.reference_image_url ?? null,
    state: e.state,
  };
}

/**
 * Resolve the slim slice of the session's world_state to ship into the
 * planner for continuity injection. Pulled by the /api/generate-page
 * proxy before forwarding the request upstream. Best-effort: returns
 * `[]` when the session has no registry yet or the DB is unreachable.
 */
export async function resolveEntitiesForPrompt(args: {
  sessionId: string;
  query: string;
  parentTitle?: string | null;
  parentQuery?: string | null;
  parentNodeId?: string | null;
}): Promise<WorldContextEntity[]> {
  try {
    const col = await collection();
    const doc = await col.findOne(
      { _id: args.sessionId },
      { projection: { entities: 1 } }
    );
    if (!doc || !doc.entities || doc.entities.length === 0) return [];
    // Tombstoned entities never get injected into the planner's
    // continuity context — that would make a deleted character pop
    // back into the next page's prompt.
    const liveDocs = doc.entities.filter((e) => !e.deleted_at);
    if (liveDocs.length === 0) return [];
    const entitiesAsWire = liveDocs.map(entityDocToWire);
    const hint = [
      args.query,
      args.parentTitle ?? "",
      args.parentQuery ?? "",
    ]
      .filter(Boolean)
      .join("\n");
    const scored = scoreEntitiesForContinuity(
      entitiesAsWire,
      hint,
      args.parentNodeId ?? null
    );
    return scored.slice(0, MAX_CONTINUITY_ENTITIES).map(entityToContext);
  } catch {
    return [];
  }
}

function entityDocToWire(doc: EntityDoc): Entity {
  return entityToWire(doc);
}

// User-override helpers --------------------------------------------------
// Merge logic lives in one place.

export async function pinEntity(
  sessionId: string,
  entityId: string,
  pinned: boolean
): Promise<WorldStateSnapshot> {
  return mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === entityId);
    if (target) {
      target.pinned_by_user = pinned;
      target.updated_at = new Date();
    }
  });
}

export async function renameEntity(
  sessionId: string,
  entityId: string,
  name: string,
  aliases: string[] | null
): Promise<WorldStateSnapshot> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("name cannot be empty");
  return mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === entityId);
    if (!target) return;
    // Demote the previous primary name into aliases so the extractor's
    // earlier match_name keys still resolve on the next page.
    const existingAliases = aliases ?? target.aliases;
    target.aliases = dedupeStrings([
      ...existingAliases,
      target.name,
    ]).filter((a) => a.toLowerCase() !== trimmed.toLowerCase());
    target.name = trimmed;
    target.updated_at = new Date();
  });
}

export async function deleteEntity(
  sessionId: string,
  entityId: string,
  // The map geometry this delete is about to remove, kept for the Undo.
  geos: WorldEntityGeo[] = [],
): Promise<WorldStateSnapshot> {
  // Soft-delete rather than splice: a hard delete causes a whack-a-mole loop
  // (extractor re-discovers the entity next page, user deletes again, repeat).
  // Tombstoning keeps the name + aliases in the in-payload index so the
  // extractor's re-add gets silently suppressed.
  return mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === entityId);
    if (target) {
      target.deleted_at = new Date();
      target.deleted_geos = geos.length ? geos : null;
      target.updated_at = new Date();
    }
  });
}

export async function undoDeleteEntity(
  sessionId: string,
  entityId: string
): Promise<WorldStateSnapshot> {
  return (await restoreDeletedEntity(sessionId, entityId)).snapshot;
}

/** Restore a tombstoned entity, and hand back the map geometry its delete
 *  removed so the caller can put that back too. Powers the codex's "Undo"
 *  toast after a delete; reachable via the WorldEntityMutation wire as
 *  `undo_delete`. */
export async function restoreDeletedEntity(
  sessionId: string,
  entityId: string
): Promise<{ snapshot: WorldStateSnapshot; geos: WorldEntityGeo[] }> {
  let geos: WorldEntityGeo[] = [];
  const snapshot = await mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === entityId);
    if (target) {
      geos = target.deleted_geos ?? [];
      target.deleted_at = null;
      target.deleted_geos = null;
      target.updated_at = new Date();
    }
  });
  return { snapshot, geos };
}

export async function setEntityAppearance(
  sessionId: string,
  entityId: string,
  appearance: string,
  referenceImageUrl: string | null
): Promise<WorldStateSnapshot> {
  const trimmed = appearance.trim();
  if (!trimmed) throw new Error("appearance cannot be empty");
  return mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === entityId);
    if (!target) return;
    target.appearance = trimmed;
    if (referenceImageUrl !== undefined) {
      target.reference_image_url = referenceImageUrl;
    }
    target.updated_at = new Date();
  });
}

export async function mergeEntities(
  sessionId: string,
  sourceId: string,
  targetId: string
): Promise<WorldStateSnapshot> {
  if (sourceId === targetId) {
    return getWorldState(sessionId);
  }
  return mutate(sessionId, (entities) => {
    const target = entities.find((e) => e.id === targetId);
    const sourceIdx = entities.findIndex((e) => e.id === sourceId);
    const source = sourceIdx >= 0 ? entities[sourceIdx] : undefined;
    if (!target || !source) return;
    target.aliases = dedupeStrings([
      ...target.aliases,
      source.name,
      ...source.aliases,
    ]);
    target.facts = dedupeStrings([...target.facts, ...source.facts]).slice(
      0,
      MAX_FACTS_PER_ENTITY
    );
    // Unified state-merge policy: later writes win on the same key. The
    // extractor's "updated" diff uses incoming-wins, so consolidations
    // here use source-then-target (target's curated state wins by being
    // applied last). Documented so applyUpdate vs mergeEntities don't
    // drift again.
    target.state = { ...source.state, ...target.state };
    for (const nid of source.appears_on_node_ids) {
      if (!target.appears_on_node_ids.includes(nid)) {
        target.appears_on_node_ids.push(nid);
      }
    }
    // Pin propagation: if either record was user-pinned, the survivor is
    // pinned. Losing curation flags via a merge would be a silent
    // regression of explicit user intent.
    if (source.pinned_by_user) target.pinned_by_user = true;
    target.updated_at = new Date();
    entities.splice(sourceIdx, 1);
  });
}

function sceneBackedEntityChanged(old: EntityDoc, next: EntityDoc | undefined): boolean {
  if (!next) return true;
  return (
    next.name !== old.name ||
    next.appearance !== old.appearance ||
    next.pinned_by_user !== old.pinned_by_user ||
    String(next.deleted_at) !== String(old.deleted_at)
  );
}

function assertSceneBackedEntitiesUnchanged(previous: EntityDoc[], nextEntities: EntityDoc[]): void {
  for (const old of previous) {
    if (!old.scene_id) continue;
    const next = nextEntities.find(e => e.id === old.id);
    if (sceneBackedEntityChanged(old, next)) {
      throw new Error("Edit scene-backed objects or restore their revisions in World editor");
    }
  }
}

// Read-modify-write with optimistic concurrency. Same retry budget as
// mergeExtraction so a rename racing an extraction call doesn't silently
// lose either edit. Same first-write fix: insertOne with duplicate-key
// recovery instead of an unfiltered upsert.
async function mutate(
  sessionId: string,
  fn: (entities: EntityDoc[]) => void
): Promise<WorldStateSnapshot> {
  const col = await collection();
  const next = await optimisticReplace<WorldStateDoc>(
    col,
    sessionId,
    (existing) => {
      const entities = existing ? existing.entities.map(cloneEntity) : [];
      fn(entities);
      assertSceneBackedEntitiesUnchanged(existing?.entities ?? [], entities);
      return {
        _id: sessionId,
        entities,
        updated_at: new Date(),
        schema_version: SCHEMA_VERSION,
      };
    },
    {
      retryLimit: OPTIMISTIC_RETRY_LIMIT,
      isDuplicateKeyError,
      label: "world.mutate",
    }
  );
  return snapshotFromDoc(next);
}

function defaultEntityIdentity(overrides: Partial<EntityDoc>) {
  return {
    id: overrides.id ?? "fixed-id",
    kind: overrides.kind ?? "person",
    name: overrides.name ?? "Mira",
    aliases: overrides.aliases ?? [],
    appearance: overrides.appearance ?? "tall keeper",
    reference_image_url: overrides.reference_image_url ?? null,
    facts: overrides.facts ?? [],
    state: overrides.state ?? {},
  };
}

function defaultEntityPresence(overrides: Partial<EntityDoc>, now: Date) {
  return {
    first_seen_node_id: overrides.first_seen_node_id ?? "node-1",
    last_seen_node_id: overrides.last_seen_node_id ?? "node-1",
    appears_on_node_ids: overrides.appears_on_node_ids ?? ["node-1"],
    appearance_bboxes: overrides.appearance_bboxes ?? {},
    pinned_by_user: overrides.pinned_by_user ?? false,
    confidence: overrides.confidence ?? 0.7,
    updated_at: overrides.updated_at ?? now,
    deleted_at: overrides.deleted_at ?? null,
  };
}

// Test surface — small wrappers used by unit tests so we don't have to spin
// up MongoDB in CI. Both `applyExtractionToEntities` (pure merge for
// extraction) and `mergeEntitiesPure` (in-memory shape of the merge-CRUD
// operation) are exposed so the database-bound code paths can stay thin.
export const __test = {
  scoreEntitiesForContinuity,
  mergeIntoEntities(
    existing: EntityDoc[],
    nodeId: string,
    result: EntityExtractionResult,
    options?: MergeExtractionOptions,
  ): {
    entities: EntityDoc[];
    added_ids: string[];
    updated_ids: string[];
  } {
    const entities = existing.map(cloneEntity);
    const now = new Date();
    const out = applyExtractionToEntities(entities, nodeId, result, now, options);
    return {
      entities,
      added_ids: out.added_ids,
      updated_ids: out.updated_ids,
    };
  },
  mergeEntitiesPure(
    existing: EntityDoc[],
    sourceId: string,
    targetId: string
  ): EntityDoc[] {
    const entities = existing.map(cloneEntity);
    const target = entities.find((e) => e.id === targetId);
    const sourceIdx = entities.findIndex((e) => e.id === sourceId);
    const source = sourceIdx >= 0 ? entities[sourceIdx] : undefined;
    if (!target || !source) return entities;
    target.aliases = dedupeStrings([
      ...target.aliases,
      source.name,
      ...source.aliases,
    ]);
    target.facts = dedupeStrings([...target.facts, ...source.facts]).slice(
      0,
      MAX_FACTS_PER_ENTITY
    );
    target.state = { ...source.state, ...target.state };
    for (const nid of source.appears_on_node_ids) {
      if (!target.appears_on_node_ids.includes(nid)) {
        target.appears_on_node_ids.push(nid);
      }
    }
    if (source.pinned_by_user) target.pinned_by_user = true;
    target.updated_at = new Date();
    entities.splice(sourceIdx, 1);
    return entities;
  },
  makeEntity(overrides: Partial<EntityDoc>): EntityDoc {
    const now = new Date();
    return {
      ...defaultEntityIdentity(overrides),
      ...defaultEntityPresence(overrides, now),
    };
  },
};
