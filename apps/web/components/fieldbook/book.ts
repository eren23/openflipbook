import { parseCameraTrack, type CameraTrack, type SceneKind } from "./camera/track";

export const intents = [
  "start",
  "explore",
  "explain",
  "closer",
  "inside",
  "wider",
  "related",
  "edit",
  "camera",
  "view",
] as const;
export type ExploreIntent = (typeof intents)[number];
export type SpatialRepresentation = "reference" | "estimated" | "authored" | "generated";
export type Region = { x: number; y: number; w: number; h: number };
export type Pin = { x: number; y: number };
export type Marker = { name: string; rect: Region; note: string };
export type Origin = { session: string; node: string };
export type Leaf = {
  id: string;
  parent: string | null;
  intent: ExploreIntent;
  image: string;
  title: string;
  note: string;
  rect?: Region;
  subject?: string;
  marker?: string | null;
  cameraPin?: Pin;
  cameraAim?: Pin;
  memo?: string;
  example?: "bellwater" | "harbor" | "orrery" | "gears" | "sketch" | "wheel";
  tracks?: Partial<Record<SceneKind, CameraTrack>>;
  origin?: Origin;
  space?: SpatialRepresentation;
};
export type Book = { version: 1; id: string; active: string; pages: Leaf[] };
export type Addition = Omit<Leaf, "parent" | "id">;
export const MAX_PAGES = 60;
export const labels: Record<ExploreIntent, string> = {
  start: "Original",
  explain: "Explain",
  closer: "Look closer",
  explore: "Explore",
  inside: "Enter",
  wider: "Go beyond",
  related: "Related idea",
  edit: "Change",
  camera: "Camera",
  view: "Generated view",
};
export const uid = () => crypto.randomUUID();
export function makeBook(art: Addition, projectId: string = uid()): Book {
  const id = uid();
  return { version: 1, id: projectId, active: id, pages: [{ ...art, id, parent: null }] };
}
export function current(book: Book) {
  return book.pages.find((p) => p.id === book.active)!;
}
export function trail(book: Book) {
  const chain: Leaf[] = [];
  let page: Leaf | undefined = current(book);
  while (page && chain.length < book.pages.length) {
    chain.unshift(page);
    const id: string | null = page.parent;
    page = book.pages.find((p) => p.id === id);
  }
  return chain;
}
export function update(book: Book, patch: Partial<Leaf>, target = book.active): Book {
  return { ...book, pages: book.pages.map((p) => (p.id === target ? { ...p, ...patch } : p)) };
}
export function branch(book: Book, page: Addition, parent = book.active): Book {
  if (book.pages.length >= MAX_PAGES)
    throw new Error("Save this book and start a new one. A book holds 60 pages.");
  const id = uid();
  return { ...book, active: id, pages: [...book.pages, { ...page, id, parent }] };
}
export function area(x: number, y: number, w: number, h: number): Region {
  const width = Math.min(1, Math.max(0.03, w)),
    height = Math.min(1, Math.max(0.03, h));
  return {
    x: Math.min(1 - width, Math.max(0, x - width / 2)),
    y: Math.min(1 - height, Math.max(0, y - height / 2)),
    w: width,
    h: height,
  };
}
export function center(r: Region) {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}
export function selectMarker(markers: Marker[], x: number, y: number) {
  return (
    markers.find(({ rect: r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) ?? {
      rect: area(x, y, 0.25, 0.36),
      name: "Selected detail",
      note: "Drag across the artwork to adjust the area, or give this detail a name.",
    }
  );
}

export const BOOK_LIMIT = 150 * 1024 * 1024;
export const bookFull = "A project can hold 150 MiB. Download this one and start a new project.";
export function projectBytes(book: Book) {
  const pages = book.pages.map(({ origin: _origin, ...page }) => ({ ...page, image: "" }));
  const overhead = new TextEncoder().encode(JSON.stringify({ ...book, pages })).byteLength;
  return book.pages.reduce((total, page) => total + page.image.length, overhead);
}

const issue = "Choose a valid OpenFlipbook project file.";
function check(value: unknown): asserts value {
  if (!value) throw new Error(issue);
}
function raster(value: unknown) {
  check(typeof value === "string" && value.length <= BOOK_LIMIT);
  check(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value));
  return value;
}
function cameraPin(pin: Pin) {
  check(pin && [pin.x, pin.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1));
  return { x: pin.x, y: pin.y };
}
function region(rect: Region) {
  check([rect.x, rect.y, rect.w, rect.h].every((n) => Number.isFinite(n) && n >= 0 && n <= 1));
  check(rect.w > 0 && rect.h > 0 && rect.x + rect.w <= 1.00001 && rect.y + rect.h <= 1.00001);
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}
function tracks(input: NonNullable<Leaf["tracks"]>) {
  const result: NonNullable<Leaf["tracks"]> = {};
  for (const kind of ["garden", "depth", "layout", "panorama"] as const) {
    if (!input[kind]) continue;
    const value = parseCameraTrack(input[kind], kind);
    check(value);
    result[kind] = value;
  }
  return result;
}
function metadata(p: Leaf, result: Addition) {
  if (typeof p.marker === "string") result.marker = p.marker.slice(0, 160);
  if (typeof p.memo === "string") result.memo = p.memo.slice(0, 2000);
  if (p.rect) result.rect = region(p.rect);
  if (typeof p.subject === "string") result.subject = p.subject.slice(0, 160);
  if (p.tracks) result.tracks = tracks(p.tracks);
  if (p.example && ["bellwater", "harbor", "orrery", "gears", "sketch", "wheel"].includes(p.example))
    result.example = p.example;
  if (p.space && ["reference", "estimated", "authored", "generated"].includes(p.space))
    result.space = p.space;
}
function content(p: Leaf): Addition {
  check(typeof p.title === "string" && p.title.trim() && p.title.length <= 240);
  check(typeof p.note === "string" && p.note.length <= 4096);
  check(intents.includes(p.intent));
  const result: Addition = { title: p.title, note: p.note, image: raster(p.image), intent: p.intent };
  if (p.intent === "view" && p.cameraPin !== undefined) {
    result.cameraPin = cameraPin(p.cameraPin);
    if (p.cameraAim !== undefined) result.cameraAim = cameraPin(p.cameraAim);
  }
  metadata(p, result);
  return result;
}

// A file can restore local branches. It cannot confer ownership of a hosted world.
export function readBook(raw: unknown): Book {
  const data = raw as Book;
  check(data?.version === 1 && Array.isArray(data.pages));
  check(data.pages.length > 0 && data.pages.length <= MAX_PAGES);
  const known = new Set<string>();
  const pages = data.pages.map((p, i) => {
    check(typeof p.id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(p.id) && !known.has(p.id));
    check(i ? p.parent && known.has(p.parent) : p.parent === null);
    known.add(p.id);
    return { ...content(p), id: p.id, parent: p.parent };
  });
  check(known.has(data.active));
  const book: Book = { version: 1, id: uid(), active: data.active, pages };
  if (projectBytes(book) > BOOK_LIMIT) throw new Error(bookFull);
  return book;
}

export function portable(book: Book) {
  if (projectBytes(book) > BOOK_LIMIT) throw new Error(bookFull);
  return JSON.stringify({ ...book, pages: book.pages.map(({ origin: _origin, ...p }) => p) });
}
