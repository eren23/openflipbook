import { createHash } from "node:crypto";
import type { ClientSession, Db } from "mongodb";
import sharp from "sharp";
import { cityBackend, cityBackendJson } from "./city-build-backend";
import { cityFileKey, cityFileType, copyCityFiles, DamagedFile } from "./city-build-files";
import {
  CITY_FILE, MAX_PLACES, onWalls, paintFiles, parseBuild, parseCapabilities, parseQuote, usd,
  type CityBuild, type CityCapabilities, type CityFile, type CityPaint, type CityPlace, type CityQuote, type CityState, type CityView,
} from "./city-build-types";
import { CreatorError } from "./creator-error";
import { getDb, getNode, withDbTransaction, type NodeRow } from "./db";
import { reserveGenerationSpend } from "./generation-reservation";
import { isSafeId } from "./ids";
import { getStoredBytes } from "./r2";
import { requireOwner } from "./session-owner";
import { getWorldState } from "./world";
import { requireWorldRead } from "./world-access";

const COLLECTION = "city_builds";
// While a start is on its way to the builder, a read does not ask the builder, and nobody can stop the place.
const START_WINDOW_MS = 90_000;

/** The money of one order. */
interface Charge {
  /** The amount that the spend ledger holds for the order now. */
  charged: number;
  spent_usd: number;
  ledger_ids: string[];
}

/** A painted view or a film of a walk in the document of its place (city-views.ts, city-films.ts). */
export interface PaintDoc extends CityPaint, Charge {
  /** The title of its page in Play. */
  title: string;
  node_id: string | null;
  /** Counts the orders. An answer about an old order changes nothing. */
  attempt: number;
  ordered_at: Date;
  created_at: Date;
}

export interface CityDoc extends Charge {
  _id: string;
  session_id: string;
  node_id: string;
  name: string;
  state: CityState;
  step: string;
  done: string[];
  expected_usd: string;
  max_usd: number;
  /** Missing in places from before the plans. */
  planned?: boolean;
  /** Counts the starts. An answer about an old start changes nothing. */
  attempt: number;
  starting_until: Date | null;
  message: string;
  files: CityFile[];
  /** The sign of the builder that made the files. Missing in places from before the signs. */
  builder?: string;
  /** The painted views, the last one that somebody asked for at the end. */
  views?: PaintDoc[];
  /** The films of a walk, in the same order. They have no camera. */
  films?: PaintDoc[];
  created_at: Date;
}

export const builds = (db: Db) => db.collection<CityDoc>(COLLECTION);
export const cents = (value: number) => Math.round(value * 100) / 100;
// One picture has one place. The id comes from the picture.
export const cityId = (sessionId: string, nodeId: string) => `city_${createHash("sha256").update(`${sessionId}:${nodeId}`).digest("hex").slice(0, 32)}`;
// An uploaded picture has no title of its own. The builder then takes the name that it reads in the picture.
const titleOf = (node: NodeRow) => (node.page_title === "Uploaded image" ? "" : node.page_title.slice(0, 120));
export const findBuild = async (id: string) => builds(await getDb()).findOne({ _id: id });

export const configured = () => Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB);
export const OFF: CityView = { enabled: false, reason: "Saving is not set up", steps: [], quote: null, place: null };

/** The same owner check as the other writes of Play. */
export async function ownCity(sessionId: string) {
  if (!configured()) throw new CreatorError("Saving is not set up", 503);
  if (!(await requireOwner(sessionId)).ok) throw new CreatorError("This session belongs to another browser", 403);
}

async function picture(sessionId: string, nodeId: unknown): Promise<NodeRow> {
  const node = isSafeId(nodeId) ? await getNode(nodeId) : null;
  if (!node || node.session_id !== sessionId) throw new CreatorError("Picture not found", 404);
  return node;
}

/** The sign of a picture. The builder knows a plan by the sign of its picture. */
const signOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function pictureBytes(node: NodeRow) {
  const stored = await getStoredBytes(node.image_key);
  if (!stored) throw new CreatorError("The saved picture is not available", 503);
  return stored.bytes;
}

async function capabilities(timeout?: number): Promise<CityCapabilities> {
  try { return parseCapabilities(await cityBackendJson("capabilities", undefined, timeout)); }
  catch { return { enabled: false, reason: "The builder is not available", steps: [], builder: "" }; }
}

async function quoteFor(node: NodeRow): Promise<CityQuote> {
  const bytes = await pictureBytes(node);
  const { width, height } = await sharp(bytes).metadata();
  const quote = parseQuote(await cityBackendJson("quote", { method: "POST", body: JSON.stringify({ width, height, sha256: signOf(bytes) }) }));
  if (!quote) throw new CreatorError("The builder gave no price", 503);
  return quote;
}

const savedQuote = (doc: CityDoc): CityQuote => ({ expected_usd: doc.expected_usd, max_usd: usd(doc.max_usd), planned: doc.planned === true });

// --- Money and state -------------------------------------------------------

/** Gives back what an order did not spend. Call it once, in the transaction that writes the end. The result is what the ledger still holds. */
export async function giveBack(db: Db, session: ClientSession, order: Charge): Promise<number> {
  const release = cents(order.charged - order.spent_usd);
  if (release <= 0) return order.charged;
  const ledger = db.collection<{ _id: string; total: number }>("spend_ledger");
  for (const ledgerId of order.ledger_ids) await ledger.updateOne({ _id: ledgerId }, { $inc: { total: -release } }, { session });
  return cents(order.charged - release);
}

/** Writes a new state. A place that does not run gives back what it did not spend, once. */
async function settle(id: string, attempt: number, patch: Partial<CityDoc>): Promise<CityDoc> {
  return withDbTransaction(async (db, session) => {
    const doc = (await builds(db).findOne({ _id: id }, { session }))!;
    if (doc.state !== "running" || doc.attempt !== attempt) return doc;
    const next = { ...doc, ...patch, starting_until: null };
    // A finished place keeps its files until all new ones are there. So it stays open when its new build ends early.
    if (next.state !== "running" && next.files.length) next.state = "ready";
    if (next.state !== "running") next.charged = await giveBack(db, session, next);
    const { _id, ...fields } = next;
    await builds(db).updateOne({ _id }, { $set: fields }, { session });
    return next;
  });
}

async function finish(doc: CityDoc, build: CityBuild): Promise<CityDoc> {
  const progress = { step: build.step, done: build.done, spent_usd: build.spent_usd };
  try {
    if (!build.files) throw new DamagedFile("list");
    await copyCityFiles(doc.session_id, doc._id, build.files);
    return await settle(doc._id, doc.attempt, { ...progress, state: "ready", files: build.files, builder: build.builder, message: "" });
  } catch (error) {
    if (error instanceof DamagedFile) {
      return settle(doc._id, doc.attempt, { ...progress, state: "failed", files: [], message: "A finished file did not arrive whole. Press Go on to fetch it again." });
    }
    // The connection or the store failed. The next read tries again.
    return settle(doc._id, doc.attempt, { ...progress, message: "Saving the files. This can take a moment." });
  }
}

function apply(doc: CityDoc, build: CityBuild): Promise<CityDoc> {
  if (build.state === "ready") return finish(doc, build);
  const { state, step, done, spent_usd, message } = build;
  return settle(doc._id, doc.attempt, { state, step, done, spent_usd, message });
}

async function reconcile(doc: CityDoc): Promise<CityDoc> {
  if (doc.state !== "running" || (doc.starting_until && doc.starting_until > new Date())) return doc;
  try {
    const response = await cityBackend(`builds/${doc._id}`);
    if (response.status === 404) return await settle(doc._id, doc.attempt, { state: "stopped", message: "The build stopped. Press Go on." });
    const build = response.ok ? parseBuild(await response.json()) : null;
    return build ? await apply(doc, build) : doc;
  } catch {
    return doc;
  }
}

const wire = (doc: CityDoc, able?: CityCapabilities): CityPlace => ({
  id: doc._id, state: doc.state, step: doc.step, done: doc.done, spent_usd: usd(doc.spent_usd),
  max_usd: usd(doc.max_usd), message: doc.message,
  older: doc.state === "ready" && able?.enabled === true && able.builder !== "" && able.builder !== doc.builder,
});

export async function readCity(sessionId: string, nodeId: unknown): Promise<CityView> {
  const node = await picture(sessionId, nodeId);
  const found = await findBuild(cityId(sessionId, node.id));
  const doc = found && await reconcile(found);
  // A ready place needs no builder. So it only asks quickly if the builder has changed.
  const able = await capabilities(doc?.state === "ready" ? 3_000 : undefined);
  if (doc?.state === "ready") return { enabled: true, reason: null, steps: [], quote: savedQuote(doc), place: wire(doc, able) };
  if (doc) return { ...able, quote: savedQuote(doc), place: wire(doc) };
  return { ...able, quote: able.enabled ? await quoteFor(node) : null, place: null };
}

// --- Start and stop --------------------------------------------------------

/** The saved places of this picture that have a real box, as shares of the picture. */
async function savedPlaces(sessionId: string, nodeId: string) {
  const { entities } = await getWorldState(sessionId);
  const share = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;
  return entities.flatMap(entity => {
    const box = entity.kind === "place" ? entity.appearance_bboxes?.[nodeId] : undefined;
    if (!box) return [];
    const [left, top, right, bottom] = [share(box.x_pct), share(box.y_pct), share(box.x_pct + box.w_pct), share(box.y_pct + box.h_pct)];
    return right > left && bottom > top ? [{ name: entity.name.slice(0, 160), box: [left, top, right, bottom] }] : [];
  }).slice(0, MAX_PLACES);
}

/** The most that the next build may cost, and what the ledger holds for it. The answers of a finished place are paid for already. */
function terms(quote: CityQuote, old: CityDoc | null, again: boolean) {
  const max = old?.max_usd ?? Number(quote.max_usd), charged = again && old ? old.charged : max;
  return { max_usd: max, charged, need: cents(charged - (old?.charged ?? 0)) };
}

function nextDoc(node: NodeRow, quote: CityQuote, old: CityDoc | null, money: Pick<CityDoc, "max_usd" | "charged" | "ledger_ids">): CityDoc {
  return {
    _id: cityId(node.session_id, node.id), session_id: node.session_id, node_id: node.id, name: titleOf(node),
    step: "", done: [], spent_usd: 0, expected_usd: quote.expected_usd, planned: quote.planned, files: [], created_at: new Date(),
    ...old,
    state: "running", message: "", ...money,
    attempt: (old?.attempt ?? 0) + 1, starting_until: new Date(Date.now() + START_WINDOW_MS),
  };
}

/** Reserves the money and marks the place as running. `go` is false when it already runs. */
async function reserve(node: NodeRow, quote: CityQuote, again: boolean): Promise<{ doc: CityDoc; go: boolean }> {
  const id = cityId(node.session_id, node.id);
  return withDbTransaction(async (db, session) => {
    const old = await builds(db).findOne({ _id: id }, { session });
    if (old && (old.state === "running" || (old.state === "ready" && !again))) return { doc: old, go: false };
    const { need, ...money } = terms(quote, old, again);
    const ledger_ids = need > 0
      ? await reserveGenerationSpend(db, session, node.session_id, "city", need, "CITY_DAILY_CAP_USD")
      : old!.ledger_ids;
    const doc = nextDoc(node, quote, old, { ...money, ledger_ids });
    const { _id, ...fields } = doc;
    await builds(db).updateOne({ _id }, { $set: fields }, { session, upsert: true });
    return { doc, go: true };
  });
}

async function order(node: NodeRow) {
  const stored = await pictureBytes(node);
  const image = sharp(stored);
  const bytes = (await image.metadata()).format === "jpeg" ? stored : await image.jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
  return { image: `data:image/jpeg;base64,${bytes.toString("base64")}`, places: await savedPlaces(node.session_id, node.id) };
}

async function send(doc: CityDoc, body: object, again: boolean): Promise<CityDoc> {
  let response: Response;
  try {
    response = await cityBackend(`builds/${doc._id}`, { method: "PUT", body: JSON.stringify({ ...body, name: doc.name, max_usd: usd(doc.max_usd), again }) });
  } catch {
    // The answer is lost. The builder may work. A later read finds out.
    return doc;
  }
  if (response.status >= 400 && response.status < 500) {
    const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail;
    return settle(doc._id, doc.attempt, { state: "failed", message: typeof detail === "string" ? detail : "The builder refused this picture." });
  }
  const build = response.ok ? parseBuild(await response.json().catch(() => null)) : null;
  return build ? apply(doc, build) : doc;
}

export async function startCity(sessionId: string, input: Record<string, unknown>) {
  if (input.confirmed !== true) throw new CreatorError("Say yes to the price first", 400);
  const node = await picture(sessionId, input.node_id);
  if (!(await capabilities()).enabled) throw new CreatorError("Building is not available now", 503);
  const old = await findBuild(cityId(sessionId, node.id)), again = input.again === true;
  if (again && !old?.files.length) throw new CreatorError("This place was never finished", 409);
  const quote = old ? savedQuote(old) : await quoteFor(node);
  if (Number(input.max_usd) !== Number(quote.max_usd)) throw new CreatorError("The price changed. Look at it again.", 409);
  // Read the picture before the reservation, so that a failure here costs nothing.
  const body = await order(node);
  const { doc, go } = await reserve(node, quote, again);
  return { place: wire(go ? await send(doc, body, again) : doc) };
}

export async function stopCity(sessionId: string, nodeId: unknown) {
  const node = await picture(sessionId, nodeId);
  const doc = await findBuild(cityId(sessionId, node.id));
  if (!doc) throw new CreatorError("Nothing to stop", 404);
  if (doc.state !== "running") return { place: wire(doc) };
  // The builder does not know the place yet, so it would start after the money went back.
  if (doc.starting_until && doc.starting_until > new Date()) throw new CreatorError("The build is just starting. Try again in a moment.", 409);
  const response = await cityBackend(`builds/${doc._id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 404) throw new CreatorError("Could not stop. Try again.", 503);
  const build = response.ok ? parseBuild(await response.json().catch(() => null)) : null;
  return { place: wire(await settle(doc._id, doc.attempt, { state: "stopped", message: "Stopped.", spent_usd: build?.spent_usd ?? doc.spent_usd })) };
}

/** The map from above of a place that was planned before somebody painted it, or null. */
export async function cityMap(sessionId: string, nodeId: unknown) {
  const sign = signOf(await pictureBytes(await picture(sessionId, nodeId)));
  const response = await cityBackend(`plans/${sign}/map`);
  return response.ok ? { bytes: Buffer.from(await response.arrayBuffer()), type: "image/jpeg" } : null;
}

// --- Finished places -------------------------------------------------------

/** A place that this browser may see, or null. */
export async function viewCity(id: string): Promise<CityDoc | null> {
  if (!isSafeId(id) || !configured()) return null;
  const doc = await findBuild(id);
  if (doc) await requireWorldRead(doc.session_id);
  return doc;
}

/** The pages of a world that have a finished 3D place: page id -> place id. */
export async function readyPlaces(sessionId: string): Promise<Record<string, string>> {
  const places = await builds(await getDb()).find({ session_id: sessionId, state: "ready" }, { projection: { node_id: 1 } }).toArray();
  return Object.fromEntries(places.map(place => [place.node_id, place._id]));
}

export async function cityFile(id: string, name: string) {
  const doc = CITY_FILE.test(name) ? await viewCity(id) : null;
  if (doc?.state !== "ready") return null;
  const painted = onWalls(doc.views);
  // The 3D page asks for this list when it opens. It is no stored file, because the owner can add paint and take it off.
  if (name === "plates.json") return { bytes: Buffer.from(JSON.stringify(painted.map(v => v.plate))), type: cityFileType(name), changes: true };
  if (![...doc.files.map(f => f.name), ...painted.flatMap(v => paintFiles(v.id))].includes(name)) return null;
  const stored = await getStoredBytes(cityFileKey(doc.session_id, id, name), AbortSignal.timeout(30_000));
  return stored && { bytes: stored.bytes, type: cityFileType(name) };
}
