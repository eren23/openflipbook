// Painted views. The owner of a place asks for one view of the walk, the builder paints its walls, and the paint stays on them.
// A film of a walk (city-films.ts) is ordered in the same way, so it uses the same functions.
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

/** What a person can order in a place. The money, the states, the files and the page in Play are the same for both. */
export interface Kind {
  /** The list in the document of the place, and the address at the builder. */
  list: "views" | "films";
  /** The builder tells the price under this name. */
  price: "view" | "film";
  files: (id: string) => string[];
  /** Keeps these files, in the same order. A DamagedFile can be asked for again. */
  store: (place: CityDoc, id: string, files: CityFile[]) => Promise<void>;
  off: string;
  busy: string;
  refused: string;
  damaged: string;
}

const VIEWS: Kind = {
  list: "views", price: "view", files: paintFiles,
  store: (place, _, files) => copyCityFiles(place.session_id, place._id, files),
  off: "Painting is not available now.",
  busy: "The painter still works on another view. Wait until it is done.",
  refused: "The builder refused this view.",
  damaged: "The picture did not arrive whole. Try again.",
};

/** What the 3D page sends of a view. */
interface Take extends CityPlate { shows: unknown[]; full: string; bare: string; depth: string }

/** What the builder says about a view or a film. `files` is null when the list is not acceptable. */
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

function parseAnswer(value: unknown, names: string[]): Answer | null {
  const raw = record(value), state = text(raw.state).replace("filmed", "painted");
  if (!["working", "painted", "refused", "failed"].includes(state)) return null;
  const listed = parseFiles(raw.files, names), files = listed && names.map(name => listed.find(f => f.name === name)!);
  return { state: state as Answer["state"], message: text(raw.message), again: raw.again === true, spent_usd: money(raw.spent_usd), plate: camera(raw.plate), files };
}

/** The largest landmark names the page in Play. */
function titleOf(shows: unknown[]): string {
  const [largest] = shows.map(record).filter(s => text(s.name)).sort((a, b) => Number(b.share) - Number(a.share));
  return largest ? `${text(largest.name, 160)}, from the street` : "Street view";
}

/** The price of one view or one film, or null when nobody can make it now. A slow builder must not hold up the walk. */
export async function priceOf(kind: Kind): Promise<CityQuote | null> {
  try {
    const response = await cityBackend("capabilities", {}, 3_000);
    const able = record(await response.json());
    return response.ok && able.enabled === true ? parseQuote(able[kind.price]) : null;
  } catch {
    return null;
  }
}

export const paintPrice = () => priceOf(VIEWS);

/** The price that the person said yes to. */
export async function agreed(kind: Kind, max_usd: unknown): Promise<string> {
  const price = await priceOf(kind);
  if (!price) throw new CreatorError(kind.off, 503);
  if (Number(max_usd) !== Number(price.max_usd)) throw new CreatorError("The price changed. Open this page again to see it.", 409);
  return price.max_usd;
}

/** The painted views of a place, as the walk page sees them. */
export const paintsOf = (doc: CityDoc): CityPaint[] =>
  (doc.views ?? []).map(({ id, state, message, again, off, plate }) => ({ id, state, message, again, off, plate }));

export async function placeOf(sessionId: string, nodeId: unknown): Promise<CityDoc> {
  const doc = isSafeId(nodeId) ? await findBuild(cityId(sessionId, nodeId)) : null;
  if (!doc) throw new CreatorError("This place was not found.", 404);
  if (doc.state !== "ready") throw new CreatorError("This place is not ready yet.", 409);
  return doc;
}

const list = async (place: CityDoc) => ({ views: paintsOf((await findBuild(place._id)) ?? place) });

// --- Money and state -------------------------------------------------------

/** What somebody wants to have: its id, and the title of its page in Play. */
interface Wish { id: string; title: string }

/** Changes the list of views or films in one transaction. */
async function change({ list }: Kind, place: CityDoc, run: (orders: PaintDoc[], db: Db, session: ClientSession) => Promise<PaintDoc[]>): Promise<void> {
  await withDbTransaction(async (db, session) => {
    const doc = await builds(db).findOne({ _id: place._id }, { session });
    const orders = await run(doc?.[list] ?? [], db, session);
    await builds(db).updateOne({ _id: place._id }, { $set: { [list]: orders } }, { session });
  });
}

/** Writes the end of an order and gives back what it did not spend, once. */
async function settle(kind: Kind, place: CityDoc, order: PaintDoc, end: Partial<PaintDoc>): Promise<void> {
  await change(kind, place, async (orders, db, session) => {
    const now = orders.find(o => o.id === order.id);
    if (now?.state !== "painting" || now.attempt !== order.attempt) return orders;
    const next = { ...now, ...end };
    next.charged = await giveBack(db, session, next);
    return orders.map(o => o === now ? next : o);
  });
}

/** Reserves the money and writes the order as painting. The result is null when nothing has to be ordered. */
async function reserve(kind: Kind, place: CityDoc, wish: Wish, max: number): Promise<PaintDoc | null> {
  let order: PaintDoc | null = null;
  await change(kind, place, async (orders, db, session) => {
    order = null; // a transaction can run twice
    const old = orders.find(o => o.id === wish.id);
    if (old && !old.again) return orders;
    if (orders.some(o => o.state === "painting")) throw new CreatorError(kind.busy, 409);
    const need = cents(max - (old?.charged ?? 0));
    const ledger_ids = need > 0 ? await reserveGenerationSpend(db, session, place.session_id, "city", need, "CITY_DAILY_CAP_USD") : old!.ledger_ids;
    // The builder still has the first pictures of this order, so an old title stays.
    const first = { title: wish.title, spent_usd: 0, attempt: 0, created_at: new Date(), ...old };
    order = {
      ...first, id: wish.id, state: "painting", message: "", again: false, off: false, plate: null, node_id: null,
      charged: max, ledger_ids, attempt: first.attempt + 1, ordered_at: new Date(),
    };
    return [...orders.filter(o => o !== old), order];
  });
  return order;
}

/** The picture becomes a page in Play, a child of the painting. */
async function savePage(kind: Kind, place: CityDoc, { id, title }: PaintDoc): Promise<string | null> {
  const page = `${place._id}_${id}`, model = `walk-${kind.price}`;
  try {
    await insertNode({
      id: page, parent_id: place.node_id, session_id: place.session_id, query: title, page_title: title,
      image_key: cityFileKey(place.session_id, place._id, `${id}.jpg`), image_model: model, prompt_author_model: model,
      aspect_ratio: "16:9", final_prompt: null, relation: "descend", film: kind.list === "films",
      scene_view: { node_id: page, level: "eye", observer: null, map_crop: null, view: { projection: "eye_level", source: "policy" }, place_form: "generic" },
    });
  } catch (error) {
    // Two readers can end the same order. The first one made the page.
    if ((error as { code?: unknown }).code === 11000) return page;
    console.error(`[city-views] the page of a ${kind.price} was not saved`, error);
    return null;
  }
  return page;
}

// --- What the builder says -------------------------------------------------

async function finish(kind: Kind, place: CityDoc, order: PaintDoc, { spent_usd, plate, files }: Answer): Promise<void> {
  try {
    if (!files || (kind === VIEWS && !plate)) throw new DamagedFile(order.id);
    await kind.store(place, order.id, files);
  } catch (error) {
    // The connection or the store failed. The next read tries again.
    if (!(error instanceof DamagedFile)) return;
    return settle(kind, place, order, { state: "failed", message: kind.damaged, again: order.attempt < MAX_TRIES, spent_usd });
  }
  const node_id = await savePage(kind, place, order);
  // Paint counts without a page. A film has no other address, so the next read tries again.
  if (!node_id && kind !== VIEWS) return;
  return settle(kind, place, order, { state: "painted", plate, spent_usd, node_id });
}

async function apply(kind: Kind, place: CityDoc, order: PaintDoc, response: Response): Promise<void> {
  const answer = response.ok ? parseAnswer(await response.json().catch(() => null), kind.files(order.id)) : null;
  if (!answer || answer.state === "working") return;
  if (answer.state === "painted") return finish(kind, place, order, answer);
  const { state, message, again, spent_usd } = answer;
  return settle(kind, place, order, { state, message, again: again && order.attempt < MAX_TRIES, spent_usd });
}

const address = (kind: Kind, place: CityDoc, order: PaintDoc) => `builds/${place._id}/${kind.list}/${order.id}`;

async function send(kind: Kind, place: CityDoc, order: PaintDoc, body: object): Promise<void> {
  let response: Response;
  try { response = await cityBackend(address(kind, place, order), { method: "PUT", body: JSON.stringify(body) }, ORDER_MS); }
  catch { return; } // The answer is lost. The painter may work. A later read finds out.
  if (response.status < 400 || response.status >= 500) return apply(kind, place, order, response);
  const { detail } = record(await response.json().catch(() => null));
  return settle(kind, place, order, { state: "failed", message: text(detail) || kind.refused });
}

/** Asks the builder about the order that is still in work. */
export async function reconcile(kind: Kind, place: CityDoc): Promise<void> {
  const order = place[kind.list]?.find(o => o.state === "painting");
  const age = order ? Date.now() - order.ordered_at.getTime() : 0;
  if (!order || age < ARRIVE_MS) return;
  try {
    const response = await cityBackend(address(kind, place, order));
    if (response.status !== 404) return await apply(kind, place, order, response);
    if (age > LOST_MS) await settle(kind, place, order, { state: "failed", message: "The order did not arrive. Try again." });
  } catch {
    // The next read tries again.
  }
}

/** Reserves the money and sends the order. `body`: what the builder needs besides the limit. */
export async function order(kind: Kind, place: CityDoc, wish: Wish, max_usd: string, body: object): Promise<void> {
  // One that is done must not keep the next one waiting.
  await reconcile(kind, place);
  const reserved = await reserve(kind, place, wish, Number(max_usd));
  if (reserved) await send(kind, place, reserved, { ...body, max_usd });
}

// --- What the owner can do -------------------------------------------------

export async function readPaints(sessionId: string, nodeId: unknown) {
  const place = await placeOf(sessionId, nodeId);
  await reconcile(VIEWS, place);
  return list(place);
}

/** Orders one view. The price in the request is the yes of the person for this view. */
export async function startPaint(sessionId: string, nodeId: unknown, input: Record<string, unknown>) {
  const take = parseTake(input.view);
  if (!take) throw new CreatorError("This view cannot be painted.", 400);
  const place = await placeOf(sessionId, nodeId), max_usd = await agreed(VIEWS, input.max_usd);
  await order(VIEWS, place, { id: take.id, title: titleOf(take.shows) }, max_usd, take);
  return list(place);
}

/** Takes the paint of one view off the walls. */
export async function takeOff(sessionId: string, nodeId: unknown, id: string | null) {
  const place = await placeOf(sessionId, nodeId);
  await change(VIEWS, place, async views => {
    if (!views.some(v => v.id === id && v.state === "painted")) throw new CreatorError("This paint was not found.", 404);
    return views.map(v => v.id === id ? { ...v, off: true } : v);
  });
  return list(place);
}
