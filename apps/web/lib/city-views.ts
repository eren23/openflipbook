// Painted views. The owner of a place asks for one view of the walk, the builder paints its walls, and the paint stays on them.
import type { ClientSession, Db } from "mongodb";
import { plate } from "../city-engine/views.mjs";
import { builds, cents, cityId, findBuild, giveBack, type CityDoc, type PaintDoc } from "./city-build";
import { cityBackend } from "./city-build-backend";
import { cityFileKey, copyCityFiles, DamagedFile } from "./city-build-files";
import { money, paintFiles, parseFiles, parseQuote, record, text, type CityFile, type CityPaint, type CityPlate, type CityQuote } from "./city-build-types";
import { CreatorError } from "./creator-error";
import { insertNode, withDbTransaction } from "./db";
import { reserveGenerationSpend } from "./generation-reservation";
import { isSafeId } from "./ids";

// An order needs at most this time to arrive at the builder. Until then the builder can still tell how the last try ended.
const ARRIVE_MS = 30_000;
// The builder waits up to 100 seconds for the painter before it answers an order.
const ORDER_MS = 130_000;
// After this time an order that the builder does not know can no longer arrive there.
const LOST_MS = ORDER_MS + ARRIVE_MS;
// A view that failed so often is given up. Otherwise the button could never ask for another view.
const MAX_TRIES = 3;
const PNG = "data:image/png;base64,";

/** What the 3D page sends of a view. */
interface Take extends CityPlate { shows: unknown[]; full: string; bare: string; depth: string }

/** What the builder says about a view. `files` is null when the list is not acceptable. */
interface Answer { state: "working" | "painted" | "refused" | "failed"; message: string; again: boolean; spent_usd: number; plate: CityPlate | null; files: CityFile[] | null }

/** The camera, or null when the 3D page would not take it. */
function camera(value: unknown): CityPlate | null {
  try { return typeof record(value).id === "string" ? plate(value) : null; }
  catch { return null; }
}

function parseTake(value: unknown): Take | null {
  const from = camera(value), { shows, full, bare, depth } = record(value);
  const pictures = [full, bare, depth].every(p => typeof p === "string" && p.startsWith(PNG));
  return from && pictures && Array.isArray(shows) ? { ...from, shows, full, bare, depth } as Take : null;
}

function parseAnswer(value: unknown, id: string): Answer | null {
  const raw = record(value), names = paintFiles(id), state = text(raw.state);
  if (!["working", "painted", "refused", "failed"].includes(state)) return null;
  const files = parseFiles(raw.files, names)?.filter(f => names.includes(f.name)) ?? null;
  return { state: state as Answer["state"], message: text(raw.message), again: raw.again === true, spent_usd: money(raw.spent_usd), plate: camera(raw.plate), files };
}

/** The largest landmark names the page in Play. */
function titleOf(shows: unknown[]): string {
  const [largest] = shows.map(record).filter(s => text(s.name)).sort((a, b) => Number(b.share) - Number(a.share));
  return largest ? `${text(largest.name, 160)}, from the street` : "Street view";
}

/** The price of one view, or null when nobody can paint now. A slow builder must not hold up the walk. */
export async function paintPrice(): Promise<CityQuote | null> {
  try {
    const response = await cityBackend("capabilities", {}, 3_000);
    const { enabled, view } = record(await response.json());
    return response.ok && enabled === true ? parseQuote(view) : null;
  } catch {
    return null;
  }
}

/** The painted views of a place, as the walk page sees them. */
export const paintsOf = (doc: CityDoc): CityPaint[] =>
  (doc.views ?? []).map(({ id, state, message, again, off, plate }) => ({ id, state, message, again, off, plate }));

async function placeOf(sessionId: string, nodeId: unknown): Promise<CityDoc> {
  const doc = isSafeId(nodeId) ? await findBuild(cityId(sessionId, nodeId)) : null;
  if (!doc) throw new CreatorError("This place was not found.", 404);
  if (doc.state !== "ready") throw new CreatorError("This place is not ready yet.", 409);
  return doc;
}

const list = async (place: CityDoc) => ({ views: paintsOf((await findBuild(place._id)) ?? place) });

// --- Money and state -------------------------------------------------------

/** Changes the list of views in one transaction. */
async function change(place: CityDoc, run: (views: PaintDoc[], db: Db, session: ClientSession) => Promise<PaintDoc[]>): Promise<void> {
  await withDbTransaction(async (db, session) => {
    const doc = await builds(db).findOne({ _id: place._id }, { session });
    const views = await run(doc?.views ?? [], db, session);
    await builds(db).updateOne({ _id: place._id }, { $set: { views } }, { session });
  });
}

/** Writes the end of an order and gives back what it did not spend, once. */
async function settle(place: CityDoc, order: PaintDoc, end: Partial<PaintDoc>): Promise<void> {
  await change(place, async (views, db, session) => {
    const now = views.find(v => v.id === order.id);
    if (now?.state !== "painting" || now.attempt !== order.attempt) return views;
    const next = { ...now, ...end };
    next.charged = await giveBack(db, session, next);
    return views.map(v => v === now ? next : v);
  });
}

/** Reserves the money and writes the view as painting. The result is null when nothing has to be ordered. */
async function reserve(place: CityDoc, take: Take, max: number): Promise<PaintDoc | null> {
  let order: PaintDoc | null = null;
  await change(place, async (views, db, session) => {
    order = null; // a transaction can run twice
    const old = views.find(v => v.id === take.id);
    if (old && !old.again) return views;
    if (views.some(v => v.state === "painting")) throw new CreatorError("The painter still works on another view. Wait until it is done.", 409);
    const need = cents(max - (old?.charged ?? 0));
    const ledger_ids = need > 0 ? await reserveGenerationSpend(db, session, place.session_id, "city", need, "CITY_DAILY_CAP_USD") : old!.ledger_ids;
    // The painter still has the first pictures of this view, so an old title stays.
    const first = { title: titleOf(take.shows), spent_usd: 0, attempt: 0, created_at: new Date(), ...old };
    order = {
      ...first, id: take.id, state: "painting", message: "", again: false, off: false, plate: null, node_id: null,
      charged: max, ledger_ids, attempt: first.attempt + 1, ordered_at: new Date(),
    };
    return [...views.filter(v => v !== old), order];
  });
  return order;
}

/** The picture becomes a page in Play, a child of the painting. The paint also counts without a page. */
async function savePage(place: CityDoc, { id, title }: PaintDoc): Promise<string | null> {
  const page = `${place._id}_${id}`;
  try {
    await insertNode({
      id: page, parent_id: place.node_id, session_id: place.session_id, query: title, page_title: title,
      image_key: cityFileKey(place.session_id, place._id, `${id}.jpg`), image_model: "walk-view", prompt_author_model: "walk-view",
      aspect_ratio: "16:9", final_prompt: null, relation: "descend",
      scene_view: { node_id: page, level: "eye", observer: null, map_crop: null, view: { projection: "eye_level", source: "policy" }, place_form: "generic" },
    });
  } catch (error) {
    // Two readers can end the same view. The first one made the page.
    if ((error as { code?: unknown }).code === 11000) return page;
    console.error("[city-views] the page of a painted view was not saved", error);
    return null;
  }
  return page;
}

// --- What the builder says -------------------------------------------------

async function finish(place: CityDoc, order: PaintDoc, { spent_usd, plate, files }: Answer): Promise<void> {
  try {
    if (!files || !plate) throw new DamagedFile(order.id);
    await copyCityFiles(place.session_id, place._id, files);
  } catch (error) {
    // The connection or the store failed. The next read tries again.
    if (!(error instanceof DamagedFile)) return;
    return settle(place, order, { state: "failed", message: "The picture did not arrive whole. Try again.", again: order.attempt < MAX_TRIES, spent_usd });
  }
  return settle(place, order, { state: "painted", plate, spent_usd, node_id: await savePage(place, order) });
}

async function apply(place: CityDoc, order: PaintDoc, response: Response): Promise<void> {
  const answer = response.ok ? parseAnswer(await response.json().catch(() => null), order.id) : null;
  if (!answer || answer.state === "working") return;
  if (answer.state === "painted") return finish(place, order, answer);
  const { state, message, again, spent_usd } = answer;
  return settle(place, order, { state, message, again: again && order.attempt < MAX_TRIES, spent_usd });
}

const address = (place: CityDoc, order: PaintDoc) => `builds/${place._id}/views/${order.id}`;

async function send(place: CityDoc, order: PaintDoc, take: Take, max_usd: string): Promise<void> {
  let response: Response;
  try { response = await cityBackend(address(place, order), { method: "PUT", body: JSON.stringify({ ...take, max_usd }) }, ORDER_MS); }
  catch { return; } // The answer is lost. The painter may work. A later read finds out.
  if (response.status < 400 || response.status >= 500) return apply(place, order, response);
  const { detail } = record(await response.json().catch(() => null));
  return settle(place, order, { state: "failed", message: text(detail) || "The builder refused this view." });
}

/** Asks the builder about the view that is still painting. */
async function reconcile(place: CityDoc): Promise<void> {
  const order = place.views?.find(v => v.state === "painting");
  const age = order ? Date.now() - order.ordered_at.getTime() : 0;
  if (!order || age < ARRIVE_MS) return;
  try {
    const response = await cityBackend(address(place, order));
    if (response.status !== 404) return await apply(place, order, response);
    if (age > LOST_MS) await settle(place, order, { state: "failed", message: "The order did not arrive. Try again." });
  } catch {
    // The next read tries again.
  }
}

// --- What the owner can do -------------------------------------------------

export async function readPaints(sessionId: string, nodeId: unknown) {
  const place = await placeOf(sessionId, nodeId);
  await reconcile(place);
  return list(place);
}

/** Orders one view. The price in the request is the yes of the person for this view. */
export async function startPaint(sessionId: string, nodeId: unknown, input: Record<string, unknown>) {
  const take = parseTake(input.view);
  if (!take) throw new CreatorError("This view cannot be painted.", 400);
  const place = await placeOf(sessionId, nodeId), price = await paintPrice();
  if (!price) throw new CreatorError("Painting is not available now.", 503);
  if (Number(input.max_usd) !== Number(price.max_usd)) throw new CreatorError("The price changed. Open this page again to see it.", 409);
  // A view that is done must not keep the next one waiting.
  await reconcile(place);
  const order = await reserve(place, take, Number(price.max_usd));
  if (order) await send(place, order, take, price.max_usd);
  return list(place);
}

/** Takes the paint of one view off the walls. */
export async function takeOff(sessionId: string, nodeId: unknown, id: string | null) {
  const place = await placeOf(sessionId, nodeId);
  await change(place, async views => {
    if (!views.some(v => v.id === id && v.state === "painted")) throw new CreatorError("This paint was not found.", 404);
    return views.map(v => v.id === id ? { ...v, off: true } : v);
  });
  return list(place);
}
