import type { Entity, MapCrop, PlaceSceneSnapshot, WorldEntityGeo } from "@openflipbook/config";

export type LandmarkArchetype =
  | "dome"
  | "tower"
  | "citadel"
  | "hall"
  | "market"
  | "garden"
  | "bridge"
  | "gate";

export interface LandmarkColors {
  walls: string;
  roof: string;
  accent: string;
}

export interface UnifiedLandmark {
  id: string;
  entityId: string;
  name: string;
  visual: string;
  archetype: LandmarkArchetype;
  /** Center position in metres (x east, z south). */
  x: number;
  z: number;
  /** Footprint width, depth, and height in metres. */
  width: number;
  depth: number;
  height: number;
  /** Facing angle in radians (0 = facing south toward +Z). */
  yaw: number;
  colors: LandmarkColors;
  enterable: boolean;
  scene?: { revision: number; definition: PlaceSceneSnapshot["definition"] };
  /** Recommended 1.7m eye-level arrival pose looking directly at the facade. */
  arrival: { x: number; y: number; z: number; yaw: number };
}

export interface UnifiedStreet {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
}

export interface UnifiedHouse {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  yaw: number;
  wallColor: string;
  roofColor: string;
  seed: number;
}

export interface UnifiedCitySpec {
  revision?: string;
  sessionId: string;
  title: string;
  rootImageUrl: string | null;
  widthM: number;
  depthM: number;
  wallRadiusM: number;
  landmarks: UnifiedLandmark[];
  streets: UnifiedStreet[];
  houses: UnifiedHouse[];
  start: { x: number; y: number; z: number; yaw: number };
  palette: {
    ground: string;
    street: string;
    wall: string;
    roof: string;
    accent: string;
    water: string;
  };
}

export interface CompileUnifiedWorldInput {
  sessionId: string;
  title: string;
  bounds?: MapCrop | null;
  geoEntities: WorldEntityGeo[];
  codexEntities?: Entity[];
  placeScenes?: PlaceSceneSnapshot[];
  rootImageUrl?: string | null;
}

const ARCHETYPE_RULES: ReadonlyArray<{ kind: LandmarkArchetype; pattern: RegExp }> = [
  { kind: "dome", pattern: /\b(glasshouse|conservatory|observatory|dome|orrery|greenhouse|planetarium)\b/i },
  { kind: "tower", pattern: /\b(spire|tower|lighthouse|belfry|obelisk|minaret|watchtower)\b/i },
  { kind: "citadel", pattern: /\b(citadel|castle|palace|cathedral|abbey|fortress|keep|bastion)\b/i },
  { kind: "bridge", pattern: /\b(bridge|aqueduct|viaduct|crossing)\b/i },
  { kind: "gate", pattern: /\b(gate|gatehouse|arch|portal|wall)\b/i },
  { kind: "garden", pattern: /\b(gardens?|park|terraces?|grove|courtyard|orchard)\b/i },
  { kind: "market", pattern: /\b(market|bazaar|square|plaza|harbor|harbour|quay|dock|wharf)\b/i },
];

const COLOR_HEX: ReadonlyArray<{ pattern: RegExp; hex: string }> = [
  { pattern: /\b(obsidian|black|charcoal|ebony)\b/i, hex: "#262a34" },
  { pattern: /\b(cyan|turquoise|teal|aqua)\b/i, hex: "#38c6d9" },
  { pattern: /\b(blue|cobalt|sapphire|navy|indigo|slate)\b/i, hex: "#356199" },
  { pattern: /\b(emerald|green|moss|ivy|jade)\b/i, hex: "#3f7d52" },
  { pattern: /\b(terracotta|red|crimson|brick|coral|rust)\b/i, hex: "#b8543d" },
  { pattern: /\b(gold|golden|amber|ochre|saffron|yellow|brass)\b/i, hex: "#cfa049" },
  { pattern: /\b(cream|ivory|white|marble|limestone|sand|pale)\b/i, hex: "#d8ccb4" },
  { pattern: /\b(purple|violet|amethyst)\b/i, hex: "#6a4c93" },
  { pattern: /\b(brown|oak|timber|wood|bronze|copper)\b/i, hex: "#7b583d" },
];

export function classifyArchetype(label: string, visual: string): LandmarkArchetype {
  const text = `${label} ${visual}`;
  for (const rule of ARCHETYPE_RULES) {
    if (rule.pattern.test(text)) return rule.kind;
  }
  return "hall";
}

function findColor(text: string, fallback: string): string {
  for (const entry of COLOR_HEX) {
    if (entry.pattern.test(text)) return entry.hex;
  }
  return fallback;
}

export function extractColorsFromVisual(
  archetype: LandmarkArchetype,
  visual: string,
): LandmarkColors {
  const low = visual.toLowerCase();
  const roofMatch = low.match(/([a-z]+\s+){0,2}(dome|roof|roofs|spire|cap|tiled|glass)/);
  const wallMatch = low.match(/([a-z]+\s+){0,2}(wall|walls|tower|stone|brick|plaster|obsidian|marble)/);
  const accentMatch = low.match(/([a-z]+\s+){0,2}(crystal|glow|window|windows|awning|canopy|lantern)/);
  const defaultRoof = archetype === "dome" ? "#3b84b8" : archetype === "tower" ? "#3b4252" : "#a9523b";
  const defaultWall = archetype === "tower" ? "#333947" : "#cfc2a8";
  const defaultAccent = archetype === "dome" ? "#38c6d9" : "#e8b35a";
  return {
    walls: wallMatch ? findColor(wallMatch[0], defaultWall) : defaultWall,
    roof: roofMatch ? findColor(roofMatch[0], defaultRoof) : defaultRoof,
    accent: accentMatch ? findColor(accentMatch[0], defaultAccent) : defaultAccent,
  };
}

function seededRand(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function eyeLevelCameraForLandmark(lm: UnifiedLandmark): {
  x: number;
  y: number;
  z: number;
  yaw: number;
} {
  const standOff = lm.depth / 2 + Math.max(14, lm.width * 0.92, lm.height * 1.15);
  const x = Number((lm.x + Math.sin(lm.yaw) * standOff).toFixed(2));
  const z = Number((lm.z + Math.cos(lm.yaw) * standOff).toFixed(2));
  // Camera yaw in Three.js YXZ: yaw=0 looks along -Z, so looking from +Z toward landmark is 0.
  const yaw = Number(Math.atan2(x - lm.x, z - lm.z).toFixed(3));
  return { x, y: 1.7, z, yaw };
}

const MIN_ARCHETYPE_HEIGHT: Record<LandmarkArchetype, number> = {
  tower: 18,
  dome: 14,
  citadel: 13,
  gate: 9,
  hall: 8,
  bridge: 6,
  market: 4,
  garden: 2.5,
};

function compileLandmark(
  geo: WorldEntityGeo,
  bounds: MapCrop,
  scaleX: number,
  scaleZ: number,
  codexById: Map<string, Entity>,
  scene?: PlaceSceneSnapshot,
): UnifiedLandmark {
  const codex = geo.entity_id ? codexById.get(geo.entity_id) : undefined;
  const visual = (codex?.appearance || geo.visual || geo.label).trim();
  const archetype = classifyArchetype(geo.label, visual);
  const x = Number(((geo.pos.x - (bounds.x + bounds.w / 2)) * scaleX).toFixed(1));
  const z = Number(((geo.pos.y - (bounds.y + bounds.h / 2)) * scaleZ).toFixed(1));
  const width = Number(Math.max(8, Math.min(46, geo.footprint.w * scaleX * 0.72)).toFixed(1));
  const depth = Number(Math.max(8, Math.min(46, geo.footprint.d * scaleZ * 0.72)).toFixed(1));
  const height = Number(
    Math.max(MIN_ARCHETYPE_HEIGHT[archetype], Math.min(48, geo.height_m ?? geo.height * 2.1)).toFixed(1),
  );
  const lm: UnifiedLandmark = {
    id: geo.id,
    entityId: geo.entity_id ?? geo.id,
    name: geo.label,
    visual,
    archetype,
    x,
    z,
    width,
    depth,
    height,
    yaw: -(geo.heading ?? 0),
    colors: extractColorsFromVisual(archetype, visual),
    enterable: archetype !== "garden" && archetype !== "bridge",
    arrival: { x, y: 1.7, z: z + 18, yaw: 0 },
  };
  if (scene) {
    const { definition: d, revision } = scene;
    lm.scene = { revision, definition: d };
    lm.width = d.width;
    lm.depth = d.depth;
    lm.height = Math.max(0, ...d.objects.map(o => o.height));
    lm.name = d.label;
    lm.enterable = true;
    const dx = d.entrance.x - d.width / 2;
    const dz = d.entrance.z - d.depth / 2;
    lm.arrival = {
      x: x + dx * Math.cos(lm.yaw) + dz * Math.sin(lm.yaw),
      z: z + dz * Math.cos(lm.yaw) - dx * Math.sin(lm.yaw),
      y: 1.7, yaw: lm.yaw + d.entrance.yaw,
    };
  } else lm.arrival = eyeLevelCameraForLandmark(lm);
  return lm;
}

function buildStreets(landmarks: UnifiedLandmark[], halfSpan: number): UnifiedStreet[] {
  const streets: UnifiedStreet[] = [
    { x1: -halfSpan, z1: 0, x2: halfSpan, z2: 0, width: 9 },
    { x1: 0, z1: -halfSpan, x2: 0, z2: halfSpan, width: 9 },
  ];
  for (let i = 0; i < landmarks.length; i++) {
    const a = landmarks[i]!;
    streets.push({ x1: a.x, z1: a.z + a.depth * 0.55, x2: 0, z2: 0, width: 6.5 });
    const next = landmarks[(i + 1) % landmarks.length];
    if (next && next !== a) {
      streets.push({
        x1: a.x,
        z1: a.z + a.depth * 0.55,
        x2: next.x,
        z2: next.z + next.depth * 0.55,
        width: 5.5,
      });
    }
  }
  return streets;
}

function pointNearLandmark(x: number, z: number, landmarks: UnifiedLandmark[], pad: number): boolean {
  for (const lm of landmarks) {
    const dx = x - lm.x, dz = z - lm.z;
    const ahead = dx * Math.sin(lm.yaw) + dz * Math.cos(lm.yaw);
    const across = dx * Math.cos(lm.yaw) - dz * Math.sin(lm.yaw);
    const approach = Math.hypot(lm.arrival.x - lm.x, lm.arrival.z - lm.z);
    if (ahead > 0 && ahead < approach + pad && Math.abs(across) < pad) return true;
    if (
      Math.abs(x - lm.x) < lm.width / 2 + pad &&
      Math.abs(z - lm.z) < lm.depth / 2 + pad
    ) {
      return true;
    }
  }
  return false;
}

function buildFillerHouses(
  sessionId: string,
  landmarks: UnifiedLandmark[],
  wallRadiusM: number,
): UnifiedHouse[] {
  const rand = seededRand(hashText(sessionId) ^ 0x9e3779b9);
  const wallTones = ["#d6c7ae", "#cbb799", "#dfd2bc", "#c4b296", "#baa68a"];
  const roofTones = ["#a9523b", "#8d4736", "#515f73", "#9b5e42", "#6a5244"];
  const houses: UnifiedHouse[] = [];
  const step = 18;
  const lim = Math.min(130, wallRadiusM - 16);
  let idx = 0;
  for (let gx = -lim; gx <= lim; gx += step) {
    for (let gz = -lim; gz <= lim; gz += step) {
      if (Math.hypot(gx, gz) > wallRadiusM - 14) continue;
      if (Math.abs(gx) < 9 || Math.abs(gz) < 9) continue;
      const x = gx + (rand() - 0.5) * 4;
      const z = gz + (rand() - 0.5) * 4;
      if (pointNearLandmark(x, z, landmarks, 11)) continue;
      const w = 6.5 + rand() * 5.5;
      const d = 6 + rand() * 5;
      const h = 5.5 + rand() * 5.5;
      houses.push({
        id: `house_${idx++}`,
        x: Number(x.toFixed(1)),
        z: Number(z.toFixed(1)),
        width: Number(w.toFixed(1)),
        depth: Number(d.toFixed(1)),
        height: Number(h.toFixed(1)),
        yaw: Math.floor(rand() * 4) * (Math.PI / 2),
        wallColor: wallTones[Math.floor(rand() * wallTones.length)]!,
        roofColor: roofTones[Math.floor(rand() * roofTones.length)]!,
        seed: idx,
      });
    }
  }
  return houses;
}

export function buildDemoCityInput(): CompileUnifiedWorldInput {
  const now = "2026-12-26T00:00:00.000Z";
  return {
    sessionId: "demo",
    title: "Meridian Harbor",
    bounds: { x: 0, y: 0, w: 100, h: 60 },
    rootImageUrl: null,
    geoEntities: [
      {
        id: "geo_observatory",
        entity_id: "e_obs",
        parent_id: null,
        kind: "place",
        label: "Starlight Conservatory",
        pos: { x: 50, y: 24 },
        height: 11,
        footprint: { w: 16, d: 14 },
        visual: "octagonal blue glass dome with glowing cyan crystal arches and pale limestone walls",
        state: {},
        confidence: 1,
        source: "user",
        updated_at: now,
      },
      {
        id: "geo_belltower",
        entity_id: "e_bell",
        parent_id: null,
        kind: "place",
        label: "High Watch Spire",
        pos: { x: 28, y: 20 },
        height: 16,
        footprint: { w: 9, d: 9 },
        visual: "tall dark slate tower with glowing amber lantern windows",
        state: {},
        confidence: 1,
        source: "user",
        updated_at: now,
      },
      {
        id: "geo_market",
        entity_id: "e_mkt",
        parent_id: null,
        kind: "place",
        label: "Saffron Market Square",
        pos: { x: 68, y: 36 },
        height: 4,
        footprint: { w: 15, d: 12 },
        visual: "open cobbled market square with golden saffron and terracotta striped awnings",
        state: {},
        confidence: 1,
        source: "user",
        updated_at: now,
      },
      {
        id: "geo_gardens",
        entity_id: "e_gdn",
        parent_id: null,
        kind: "place",
        label: "Terraced River Gardens",
        pos: { x: 32, y: 43 },
        height: 2.5,
        footprint: { w: 18, d: 11 },
        visual: "stepped stone-walled emerald green gardens overlooking the harbor canal",
        state: {},
        confidence: 1,
        source: "user",
        updated_at: now,
      },
      {
        id: "geo_gate",
        entity_id: "e_gate",
        parent_id: null,
        kind: "place",
        label: "South Harbor Gate",
        pos: { x: 50, y: 53 },
        height: 8,
        footprint: { w: 12, d: 7 },
        visual: "twin limestone gatehouse towers with terracotta roofs",
        state: {},
        confidence: 1,
        source: "user",
        updated_at: now,
      },
    ],
  };
}

function compileGeometry(input: CompileUnifiedWorldInput) {
  const bounds: MapCrop = input.bounds ?? { x: 0, y: 0, w: 100, h: 60 };
  const widthM = input.placeScenes?.length ? Math.max(bounds.w, 1) : 320;
  const scaleX = widthM / Math.max(bounds.w, 1);
  const scaleZ = scaleX;
  const depthM = Math.round(bounds.h * scaleZ);
  const codexById = new Map((input.codexEntities ?? []).map((e) => [e.id, e]));
  const places = input.geoEntities.filter((e) => e.kind === "place" && e.parent_id == null);
  const sourcePlaces = places.length > 0 ? places : input.geoEntities.slice(0, 12);
  const scenes = new Map(input.placeScenes?.map(s => [s.place_id, s]));
  const landmarks = sourcePlaces.map((geo) =>
    compileLandmark(geo, bounds, scaleX, scaleZ, codexById, scenes.get(geo.id)),
  );
  return { landmarks, widthM, depthM };
}

export function compileUnifiedWorld(input: CompileUnifiedWorldInput): UnifiedCitySpec {
  const { landmarks, widthM, depthM } = compileGeometry(input);
  const maxLandmarkDist = landmarks.reduce(
    (acc, lm) => Math.max(acc, Math.hypot(lm.x, lm.z) + Math.max(lm.width, lm.depth)),
    80,
  );
  const wallRadiusM = Math.round(Math.max(115, maxLandmarkDist + 28));
  const streets = buildStreets(landmarks.filter(lm => !lm.scene), wallRadiusM - 8);
  const houses = input.placeScenes?.length ? [] : buildFillerHouses(input.sessionId, landmarks, wallRadiusM);
  const first = landmarks[0];
  const start = first
    ? first.arrival
    : { x: 0, y: 1.7, z: 36, yaw: 0 };

  return {
    sessionId: input.sessionId,
    title: input.title || "Untitled World",
    rootImageUrl: input.rootImageUrl ?? null,
    widthM,
    depthM,
    wallRadiusM,
    landmarks,
    streets,
    houses,
    start,
    palette: {
      ground: "#6d7b52",
      street: "#8f8574",
      wall: "#cfc2a8",
      roof: "#a9523b",
      accent: "#38c6d9",
      water: "#2d5f73",
    },
  };
}

/** Export canonical world.json format compatible with the standalone walkable city engine. */
export function toWalkableWorldJson(spec: UnifiedCitySpec): Record<string, unknown> {
  const ringPts = 24;
  const wall = Array.from({ length: ringPts }, (_, i) => {
    const a = (i / ringPts) * Math.PI * 2;
    return [
      Number((Math.cos(a) * spec.wallRadiusM).toFixed(1)),
      Number((Math.sin(a) * spec.wallRadiusM).toFixed(1)),
    ];
  });
  return {
    name: spec.title,
    seed: spec.sessionId,
    start: [spec.start.x, spec.start.z, spec.start.yaw],
    wall,
    places: spec.landmarks.map((lm) => ({
      name: lm.name,
      kind: lm.archetype,
      words: lm.visual,
      at: [lm.x, lm.z],
      size: [lm.width, lm.depth, lm.height],
      turn: Math.round((lm.yaw * 180) / Math.PI),
      colors: lm.colors,
    })),
  };
}
