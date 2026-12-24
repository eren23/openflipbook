// The paid steps of a film: the start picture and the film itself.
// Each request has an exact quote, gets one claim in the database and goes to the provider one time.
import assert from "node:assert/strict";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { readServerEnv, requireMongo } from "../../lib/env.ts";
import { reserveGenerationSpend } from "../../lib/generation-reservation.ts";
import { MAX_MOTION_BYTES, silentMotionVideo } from "../../lib/motion-video.ts";
import { canonical, secureFile, sha256 } from "../image-led-preview-gate.mjs";

export const digest = (data) => sha256(canonical(data));
export const filmModel = "minimax/h3-max/camera-controls";
export const filmName = "route-phone";
const filmCents = 8; // for each second in 768P
const pictureModel = "google/nano-banana-3/edit";
const pictureReservation = 0.15;
const pictureRates = {
  input_text_tokens: "0.000001764",
  input_image_tokens: "0.000001764",
  output_tokens: "0.000008823",
  output_image_tokens: "0.000035294",
};
const pictureSettings = {
  num_images: 2,
  output_format: "png",
  aspect_ratio: "16:9",
  resolution: "1K",
  safety_tolerance: "4",
  limit_generations: true,
  enable_web_search: false,
  enable_image_search: false,
  sync_mode: false,
  background: "opaque",
  thinking_level: "medium",
};
const freshFor = 10 * 60 * 1000;
// With one of these answers, the provider puts nothing in its queue.
const refusals = [400, 401, 403, 404, 413, 422, 429];
const alreadySent = "This request was already sent. Do not send it again.";
const placeholder = (hash) => "https://example.com/" + hash + ".png";
const usd = (value) => "$" + value.toFixed(2);

// Keep the picture data out of the saved plan.
export function filmRequest(base, start) {
  const body = canonical({ ...base.controls, image_url: start.image });
  const frames = [start.sha256];
  const body_sha256 = sha256(body);
  const input_sha256 = digest({ plan: base, frames, body_sha256 });
  return { plan: { ...base, variants: [{ frames, body_sha256, input_sha256 }] }, body };
}

export function checkOwner(owner, plan) {
  const { manifest, binding_sha256, ordered_sha256 } = plan.evidence;
  assert.equal(owner.kind, "atlas-phone-route-owner-v1");
  assert.equal(owner.plan_sha256, digest(plan), "The film changed after the approval. Approve it again.");
  assert.equal(owner.still_manifest, manifest.path);
  assert.equal(owner.binding_sha256, binding_sha256);
  assert.deepEqual(owner.positions, ordered_sha256);
  assert.deepEqual(plan.variants[0].frames, ordered_sha256);
  assert.deepEqual(owner.variants, [plan.variants[0].input_sha256]);
  assert.deepEqual([owner.identity, owner.route, owner.temporal], ["accepted", "accepted", "pending"]);
  assert(owner.limit_usd > 0, "Record the limit that the owner approved.");
}

function onlyItem(estimate, model) {
  const { currency, status, items } = estimate;
  assert.deepEqual([currency, status, items.length], ["USD", "complete", 1]);
  assert.deepEqual([items[0].endpoint_id, items[0].status, items[0].error], [model, "complete", null]);
  assert(Number.isFinite(Date.parse(estimate.estimated_at)));
  return items[0];
}

function filmPrice(plan, estimate) {
  const { duration } = plan.controls;
  const item = onlyItem(estimate, plan.model);
  const amount = (duration * filmCents) / 100;
  const { confidence, components } = item.per_request;
  assert.deepEqual([estimate.confidence, confidence, item.warnings], ["exact", "exact", []]);
  assert.deepEqual([item.index, item.count, components.length], [0, 1, 1]);
  const [part] = components;
  assert.deepEqual([part.metric, part.confidence], ["video_seconds", "exact"]);
  assert.deepEqual(part.dimensions, [["resolution", "768p"]]);
  const numbers = [part.rate, part.quantity, item.cost_subtotal, item.cost_total, estimate.cost_total].map(Number);
  assert.deepEqual(numbers, [filmCents / 100, duration, amount, amount, amount], "The provider changed its price.");
  return amount;
}

export function filmOrder({ plan, body }, owner) {
  const [variant] = plan.variants;
  const item = { endpoint_id: plan.model, input: { ...plan.controls, image_url: placeholder(variant.frames[0]) } };
  function quote(estimate) {
    checkOwner(owner, plan);
    const reservation = filmPrice(plan, estimate);
    const data = {
      kind: "atlas-motion-quote-v1",
      name: filmName,
      model: plan.model,
      owner_sha256: digest(owner),
      plan_sha256: digest(plan),
      estimate_sha256: digest(estimate),
      estimator_input_sha256: digest(item),
      estimated_at: estimate.estimated_at,
      controls: plan.controls,
      ...variant,
      expected_cost: reservation,
      reservation,
      retry_allowance: 0,
      bucket: "production",
    };
    return { ...data, quote_sha256: digest(data) };
  }
  return {
    name: filmName,
    files: "",
    model: plan.model,
    body,
    item,
    quote,
    limit: owner.limit_usd,
    key: "atlas-motion-v1:" + variant.body_sha256,
    collection: "atlas_motion_trials",
    session: "atlas-" + digest(plan),
    spend: ["motion", "MOTION_DAILY_CAP_USD", "3"],
    receive: receiveFilm,
  };
}

export function pictureOrder(id, prompt, images) {
  const inputs = images.map(({ name, sha256: hash }) => ({ name, sha256: hash }));
  const body = canonical({ ...pictureSettings, prompt, image_urls: images.map((i) => i.image) });
  const body_sha256 = sha256(body);
  const input = { ...pictureSettings, prompt, image_urls: images.map((i) => placeholder(i.sha256)) };
  function quote(estimate) {
    const item = onlyItem(estimate, pictureModel);
    const rates = Object.fromEntries(item.per_request.components.map(({ metric, rate }) => [metric, rate]));
    assert.deepEqual(rates, pictureRates, "The provider changed its rates.");
    const cost = Number(item.cost_subtotal);
    assert(cost > 0 && cost <= pictureReservation, "The estimate is higher than the reserved amount.");
    const data = {
      kind: "map-walk-still-quote-v1",
      model: pictureModel,
      body_sha256,
      images: inputs,
      estimate_sha256: digest(estimate),
      estimated_at: estimate.estimated_at,
      estimated_cost: cost,
      reservation: pictureReservation,
      retry_allowance: 0,
    };
    return { ...data, quote_sha256: digest(data) };
  }
  return {
    name: id,
    files: id + "-",
    model: pictureModel,
    body,
    item: { endpoint_id: pictureModel, input },
    quote,
    key: "map-walk-still-v1:" + body_sha256,
    collection: "map_walk_stills",
    session: "map-walk-" + body_sha256,
    spend: ["illustration", "ILLUSTRATION_DAILY_CAP_USD", "4"],
    receive: receivePictures,
  };
}

/** Write a new file. The same content is fine, so a step that stopped halfway can run again. */
export async function save(root, name, value) {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value, null, 2));
  try {
    await writeFile(join(root, name), data, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    assert.equal(sha256(await readFile(join(root, name))), sha256(data), "Another file has the name " + name + ". Move it away and try again.");
  }
}
const load = async (root, name) => JSON.parse(await readFile(await secureFile(root, name)));
const claimFile = (order) => order.name + "-claim.json";
const queueFile = (order) => order.name + "-queue.json";

async function call({ env, fetch }, url, body) {
  assert(env.FAL_KEY, "Set FAL_KEY, the key for the provider.");
  const headers = { Authorization: "Key " + env.FAL_KEY };
  if (body) Object.assign(headers, { "Content-Type": "application/json", "X-Fal-No-Retry": "1" });
  const method = body ? "POST" : "GET";
  const reply = await fetch(url, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(90000) });
  const text = await reply.text();
  if (reply.ok) return JSON.parse(text);
  const error = new Error("Provider HTTP " + reply.status + ". " + text.replace(/data:[^"]+/g, "[image]").slice(0, 250));
  throw Object.assign(error, { refused: refusals.includes(reply.status) });
}

// The count has no date. All films share it.
function budget(env, order) {
  const limit = Number(env.FILM_LIMIT_USD);
  assert(limit > 0, "Set FILM_LIMIT_USD to the total that the owner allows for all films.");
  if (order.limit !== undefined) assert.equal(order.limit, limit, "The limit changed after the approval. Approve the film again.");
  return { id: env.FILM_LEDGER || "film:total", limit };
}

export function openDatabase() {
  return new MongoClient(requireMongo(readServerEnv()).uri, { serverSelectionTimeoutMS: 4000 });
}

async function withDb(tools, run) {
  const client = tools.connect();
  try {
    return await run(client.db(tools.env.MONGODB_DB), client);
  } finally {
    await client.close();
  }
}

export async function price(order, tools) {
  const { root, env, log } = tools;
  const total = budget(env, order);
  const estimate = await call(tools, "https://api.fal.ai/v1/models/pricing/estimate", canonical({ items: [order.item] }));
  const quote = order.quote(estimate);
  const spent = await withDb(tools, async (db) => (await db.collection("spend_ledger").findOne({ _id: total.id }))?.total ?? 0);
  log(usd(spent) + " of " + usd(total.limit) + " is spent or reserved in " + total.id + ".");
  log("This request reserves " + usd(quote.reservation) + ".");
  const left = total.limit - spent;
  assert(quote.reservation <= left + 1e-9, "The limit leaves " + usd(left) + ". This request needs " + usd(quote.reservation) + ".");
  await save(root, order.files + "estimate-" + quote.estimate_sha256 + ".json", estimate);
  await save(root, order.files + "quote-" + quote.quote_sha256 + ".json", quote);
  return quote;
}

function checkQuote(order, saved, estimate, approval, now) {
  const changed = "The request changed after the quote. Check the price again.";
  assert(digest(saved) === digest(order.quote(estimate)), changed);
  assert.equal(saved.quote_sha256, approval);
  assert(sha256(order.body) === saved.body_sha256, changed);
  const age = now - Date.parse(saved.estimated_at);
  assert(age > -30000 && age < freshFor, "Check the price again. The quote is older than 10 minutes.");
}

async function transaction(client, work) {
  const session = client.startSession();
  try {
    return await session.withTransaction(() => work(session), { writeConcern: { w: "majority" } });
  } finally {
    await session.endSession();
  }
}

// Book the money and claim the request in one transaction. The same request cannot get a second claim.
const claim = (client, db, order, quote, total) =>
  transaction(client, async (session) => {
    const [kind, cap, fallback] = order.spend;
    const now = new Date();
    const ledger_ids = await reserveGenerationSpend(
      db, session, order.session, kind, quote.reservation, cap, now, fallback, total,
    );
    const job = { _id: order.key, state: "claimed", quote, ledger_ids, created_at: now };
    await db.collection(order.collection).insertOne(job, { session });
    return ledger_ids;
  });

const release = (client, db, order, { reservation }, ledger_ids) =>
  transaction(client, async (session) => {
    const { deletedCount } = await db.collection(order.collection).deleteOne({ _id: order.key, state: "claimed" }, { session });
    if (!deletedCount) return;
    for (const _id of ledger_ids)
      await db.collection("spend_ledger").updateOne({ _id }, { $inc: { total: -reservation } }, { session });
  });

const isRequest = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{8,160}$/.test(id);

// Send the request one time. Only a clear refusal proves that the provider did not take it.
async function send(order, tools) {
  try {
    const { request_id } = await call(tools, "https://queue.fal.run/" + order.model, order.body);
    assert(isRequest(request_id), "The answer has no request number.");
    return request_id;
  } catch (error) {
    const text = error.refused
      ? "The provider refused the request, so it costs nothing. Repair the cause and check the price again. "
      : "The answer of the provider is missing. The request can still exist and cost money. Do not send it again. Look for it in the request list of the provider. ";
    throw Object.assign(new Error(text + error.message), { refused: error.refused });
  }
}

async function keepNumber(order, { root }, db, request_id) {
  const { _id, quote_sha256, claimed_at } = await load(root, claimFile(order));
  await save(root, queueFile(order), { _id, quote_sha256, claimed_at, request_id });
  await db.collection(order.collection).updateOne({ _id: order.key, state: "claimed" }, { $set: { state: "queued", request_id } });
}

export async function buy(order, approval, tools) {
  const { root, env, log, now = Date.now } = tools;
  const total = budget(env, order);
  assert(env.FAL_KEY, "Set FAL_KEY, the key for the provider.");
  assert(/^[a-f0-9]{64}$/.test(approval ?? ""), "Give the number of the quote.");
  const quote = await load(root, order.files + "quote-" + approval + ".json").catch(() => assert.fail("Find the quote of this film."));
  assert(/^[a-f0-9]{64}$/.test(quote.estimate_sha256));
  const estimate = await load(root, order.files + "estimate-" + quote.estimate_sha256 + ".json");
  checkQuote(order, quote, estimate, approval, now());
  await withDb(tools, async (db, client) => {
    assert(!(await db.collection(order.collection).findOne({ _id: order.key })), alreadySent);
    // The claim in the folder stops every other request for this picture or film until the answer is here.
    const mark = join(root, claimFile(order));
    const note = { _id: order.key, quote_sha256: quote.quote_sha256, claimed_at: new Date().toISOString(), input: order.item.input };
    await writeFile(mark, JSON.stringify(note, null, 2), { flag: "wx", mode: 0o600 }).catch((error) => {
      throw error.code === "EEXIST" ? new Error(alreadySent) : error;
    });
    const undo = async (error) => {
      await unlink(mark);
      throw error;
    };
    const ledger_ids = await claim(client, db, order, quote, total).catch(undo);
    const request_id = await send(order, tools).catch(async (error) => {
      if (!error.refused) throw error;
      await release(client, db, order, quote, ledger_ids);
      return undo(error);
    });
    log("The provider took the request. Its number is " + request_id + ".");
    await keepNumber(order, tools, db, request_id);
  });
}

const address = ({ model }, id) => "https://queue.fal.run/" + model.split("/").slice(0, 2).join("/") + "/requests/" + id;

async function progress(order, tools, id) {
  const state = await call(tools, address(order, id) + "/status");
  assert.equal(state.request_id, id);
  return state;
}

// After a lost answer, the number from the request list of the provider is enough to continue.
async function find(order, tools, number) {
  assert(isRequest(number), "Give the number of the request from the list of the provider.");
  await progress(order, tools, number);
  await withDb(tools, async (db) => {
    const job = await db.collection(order.collection).findOne({ request_id: number });
    assert(!job || job._id === order.key, "This number belongs to another request.");
    await keepNumber(order, tools, db, number);
  });
}

async function download({ fetch }, address) {
  const url = new URL(address);
  assert(url.protocol === "https:" && !url.port && !url.username && !url.password);
  assert(url.hostname === "fal.media" || url.hostname.endsWith(".fal.media"), "Download only from fal.media.");
  const reply = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(90000) });
  assert(reply.ok, "Check the output of this request.");
  const parts = [];
  let size = 0;
  for await (const part of reply.body) {
    size += part.length;
    assert(size <= MAX_MOTION_BYTES);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function receiveFilm({ video }, { queue, quote, tools }) {
  const raw = await download(tools, video.url);
  await save(tools.root, filmName + "-original.mp4", raw);
  const { bytes } = await silentMotionVideo(raw);
  await save(tools.root, filmName + "-playback.mp4", bytes);
  return {
    kind: "atlas-motion-receipt-v1",
    name: filmName,
    request_id: queue.request_id,
    quote_sha256: quote.quote_sha256,
    model: quote.model,
    input_sha256: quote.input_sha256,
    body_sha256: quote.body_sha256,
    frames: quote.frames,
    queue_sha256: digest(queue),
    raw_sha256: sha256(raw),
    playback_sha256: sha256(bytes),
  };
}

async function receivePictures({ images, usage }, { order, queue, quote, tools }) {
  const pictures = [];
  for (const [i, { url }] of images.entries()) {
    const name = order.name + "-take-" + (i + 1) + ".png";
    const data = await download(tools, url);
    await save(tools.root, name, data);
    pictures.push({ name, sha256: sha256(data), bytes: data.length });
  }
  const { request_id } = queue;
  return { kind: "map-walk-still-receipt-v1", model: order.model, request_id, quote_sha256: quote.quote_sha256, pictures, usage };
}

// This step costs nothing. Run it again while the provider works.
export async function get(order, tools, number) {
  const { root, log } = tools;
  if (number) await find(order, tools, number);
  const queue = await load(root, queueFile(order));
  const quote = await load(root, order.files + "quote-" + queue.quote_sha256 + ".json");
  assert(queue._id === order.key, "The request changed after it was sent. Restore the text that is in " + claimFile(order) + ".");
  const { status, error } = await progress(order, tools, queue.request_id);
  log("The provider reports " + status + ".");
  if (status !== "COMPLETED") return null;
  // A failed request is also completed.
  assert(!error, "The provider could not finish this request: " + error + ' Read "If something goes wrong" in docs/FILM.md.');
  const result = await call(tools, address(order, queue.request_id));
  const receipt = await order.receive(result, { order, queue, quote, tools });
  await save(root, order.name + "-receipt.json", receipt);
  await withDb(tools, (db) =>
    db.collection(order.collection).updateOne({ _id: order.key }, { $set: { state: "downloaded", receipt } }),
  );
  return receipt;
}
