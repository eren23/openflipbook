import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../image-led-preview-gate.mjs";
import { buy, digest, filmModel, filmOrder, filmRequest, get, pictureOrder, price } from "./buy.mjs";
import { estimateFor, memory, provider } from "./stand-ins.mjs";

const art = { image: "data:image/png;base64," + Buffer.from("art").toString("base64"), sha256: sha256("art") };
const controls = { duration: 9, resolution: "768P", prompt: "Walk to the gate." };

function film(change = {}, settings = controls) {
  const evidence = {
    manifest: { path: "s1.reviewed.json" },
    binding_sha256: sha256("start"),
    ordered_sha256: [art.sha256],
  };
  const request = filmRequest({ kind: "atlas-phone-route-v1", model: filmModel, controls: settings, evidence }, art);
  const owner = {
    kind: "atlas-phone-route-owner-v1",
    identity: "accepted",
    route: "accepted",
    temporal: "pending",
    limit_usd: 5,
    still_manifest: evidence.manifest.path,
    binding_sha256: evidence.binding_sha256,
    positions: [art.sha256],
    variants: [request.plan.variants[0].input_sha256],
    plan_sha256: digest(request.plan),
    ...change,
  };
  return filmOrder(request, owner);
}

const picture = (text = "Paint the gate.") =>
  pictureOrder("s1", text, [{ name: "map.png", image: art.image, sha256: art.sha256 }]);

async function trial(run, { spent = 0, env = {}, answer = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), "film-money-"));
  const { client, rows } = memory();
  if (spent) rows("spend_ledger").set("film:total", { _id: "film:total", total: spent });
  const fake = provider();
  const lines = [];
  const tools = {
    root,
    env: { FAL_KEY: "test-key", FILM_LIMIT_USD: "5", ...env },
    fetch: fake.fetch,
    connect: () => client,
    log: (...text) => lines.push(text.join(" ")),
    ...answer,
  };
  const total = (name) => rows("spend_ledger").get(name)?.total ?? 0;
  try {
    await run({ tools, rows, total, sent: fake.sent, lines, root });
  } finally {
    await rm(root, { recursive: true });
  }
}

test("accept only the approved film at the exact price", () => {
  const order = film();
  const good = () => estimateFor({ items: [order.item] });
  const quote = order.quote(good());
  assert.deepEqual([quote.reservation, quote.retry_allowance, quote.frames], [0.72, 0, [art.sha256]]);
  assert(!JSON.stringify([order.item, quote]).includes("data:image"), "Keep the picture out of the estimate.");
  for (const change of [
    { plan_sha256: digest("other") },
    { binding_sha256: digest("other") },
    { positions: [digest("other")] },
    { route: "pending" },
    { limit_usd: undefined },
  ])
    assert.throws(() => film(change).quote(good()));
  const changed = (edit) => {
    const estimate = good();
    edit(estimate, estimate.items[0]);
    assert.throws(() => order.quote(estimate));
  };
  changed((e) => (e.cost_total = 0.73));
  changed((e) => (e.confidence = "estimated"));
  changed((_, item) => (item.endpoint_id = "other"));
  changed((_, item) => (item.warnings = ["Price changes today."]));
  changed((_, item) => (item.per_request.components[0].rate = 0.09));
});

test("accept the price of a picture only below the reserved amount and with the known rates", () => {
  const order = picture();
  const good = () => estimateFor({ items: [order.item] });
  assert.deepEqual([order.quote(good()).reservation, order.quote(good()).estimated_cost], [0.15, 0.1312]);
  const changed = (edit, message) => {
    const estimate = good();
    edit(estimate.items[0]);
    assert.throws(() => order.quote(estimate), message);
  };
  changed((item) => (item.cost_subtotal = "0.151"), /higher/);
  changed((item) => item.per_request.components.pop(), /rates/);
});

test("book the money, then send one request", async () => {
  for (const order of [film(), picture()])
    await trial(async ({ tools, rows, total, sent, lines }) => {
      const quote = await price(order, tools);
      assert.deepEqual([sent.length, total("film:total")], [0, 0], "A price check costs nothing.");
      await buy(order, quote.quote_sha256, tools);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].body, order.body);
      assert.equal(total("film:total"), quote.reservation);
      const [job] = rows(order.collection).values();
      assert.deepEqual([job._id, job.state, job.request_id], [order.key, "queued", "request-0000"]);
      assert(lines.some((line) => line.includes("request-0000")), "Show the number before a disk can fail.");
      await assert.rejects(buy(order, quote.quote_sha256, tools), /already sent/);
      assert.deepEqual([sent.length, total("film:total")], [1, quote.reservation]);
      assert(!lines.join().includes("test-key"));
    });
});

test("stop at the limit of the owner for all films together", async () => {
  await trial(
    async ({ tools, total, sent, lines }) => {
      const order = film();
      await assert.rejects(price(order, tools), /leaves \$0\.40/);
      assert(lines.some((line) => line.includes("$4.60 of $5.00")));
      // Another film can spend the rest after this price check.
      tools.env.FILM_LIMIT_USD = "5.5";
      const other = film({ limit_usd: 5.5 });
      const quote = await price(other, tools);
      await tools.connect().db().collection("spend_ledger").updateOne({ _id: "film:total" }, { $inc: { total: 0.5 } });
      await assert.rejects(buy(other, quote.quote_sha256, tools), /cap reached/);
      assert.deepEqual([sent.length, total("motion:" + new Date().toISOString().slice(0, 10))], [0, 0]);
      assert.equal(total("film:total"), 5.1);
    },
    { spent: 4.6 },
  );
});

test("refuse a paid step without the limit, with another limit or with another quote", async () => {
  await trial(async ({ tools, rows, sent }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    const refuse = (change, message) =>
      assert.rejects(buy(change.order ?? order, change.quote ?? quote_sha256, { ...tools, ...change.tools }), message);
    const env = (change) => ({ tools: { env: { ...tools.env, ...change } } });
    await refuse(env({ FILM_LIMIT_USD: undefined }), /FILM_LIMIT_USD/);
    await refuse(env({ FILM_LIMIT_USD: "6" }), /limit changed/);
    await refuse(env({ FAL_KEY: "" }), /FAL_KEY/);
    await refuse({ quote: digest("other") }, /quote/);
    await refuse({ order: { ...order, body: order.body + " " } }, /changed/);
    await refuse({ tools: { now: () => Date.now() + 700000 } }, /price again/);
    assert.equal(sent.length, 0);
    assert.equal(rows("spend_ledger").size, 0);
    assert.equal(rows(order.collection).size, 0);
  });
});

test("keep the claim when the answer of the provider is lost, then collect the request by its number", async () => {
  await trial(async ({ tools, rows, total, sent, root }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    const job = () => rows(order.collection).get(order.key);
    const files = async () => (await readdir(root)).filter((name) => /-(claim|queue)\.json$/.test(name));
    let calls = 0;
    const lost = {
      ...tools,
      fetch: async () => {
        calls++;
        throw new Error("socket closed");
      },
    };
    await assert.rejects(buy(order, quote_sha256, lost), /Do not send it again/);
    assert.deepEqual([calls, total("film:total"), job().state], [1, 0.72, "claimed"]);
    assert.deepEqual(await files(), ["route-phone-claim.json"]);

    // A change of the film or an empty database must not lead to a second payment.
    await assert.rejects(buy(order, quote_sha256, lost), /already sent/);
    const other = film({}, { ...controls, prompt: "Walk to the bridge." });
    const next = await price(other, tools);
    await assert.rejects(buy(other, next.quote_sha256, tools), /already sent/);
    assert.deepEqual([calls, sent.length, total("film:total")], [1, 0, 0.72]);

    const reply = (status, body) => ({ ...tools, fetch: async () => Response.json(body, { status }) });
    await assert.rejects(get(order, reply(404, { detail: "Not found" }), "019a1b2c-3d4e"), /404/);
    await assert.rejects(get(order, tools, "no/number"), /number/);
    assert.deepEqual(await files(), ["route-phone-claim.json"], "Keep only a number that the provider knows.");
    rows(order.collection).set("another", { _id: "another", request_id: "request-other" });
    const seen = [];
    const waiting = (request_id) => ({
      ...tools,
      fetch: async (url) => seen.push(url) && Response.json({ request_id, status: "IN_PROGRESS" }),
    });
    await assert.rejects(get(order, waiting("request-other"), "request-other"), /another/);
    assert.equal(await get(order, waiting("019a1b2c-3d4e"), "019a1b2c-3d4e"), null);
    assert.deepEqual([job().state, job().request_id], ["queued", "019a1b2c-3d4e"]);
    assert.equal(seen.at(-1), "https://queue.fal.run/minimax/h3-max/requests/019a1b2c-3d4e/status");
    const queue = JSON.parse(await readFile(join(root, "route-phone-queue.json")));
    assert.deepEqual([queue._id, queue.request_id, queue.quote_sha256], [order.key, "019a1b2c-3d4e", quote_sha256]);
    assert.equal(await get(order, waiting("019a1b2c-3d4e")), null, "The next call needs no number.");
  });
});

test("start again by hand when the provider never got the request", async () => {
  await trial(async ({ tools, rows, sent, total, root }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    await assert.rejects(buy(order, quote_sha256, { ...tools, fetch: () => Promise.reject(new Error("offline")) }), /offline/);
    const jobs = rows(order.collection);
    const job = jobs.get(order.key);
    jobs.clear();
    await assert.rejects(buy(order, quote_sha256, tools), /already sent/, "An empty database is no reason to pay again.");
    jobs.set(order.key, job);
    // The guide tells the owner to delete this file. The same request stays blocked.
    await rm(join(root, "route-phone-claim.json"));
    await assert.rejects(buy(order, quote_sha256, tools), /already sent/);
    const other = film({}, { ...controls, prompt: "Walk to the gate and stop." });
    await buy(other, (await price(other, tools)).quote_sha256, tools);
    assert.deepEqual([sent.length, total("film:total")], [1, 1.44], "The lost request stays in the total.");
  });
});

test("treat each unclear answer as a request that can exist", async () => {
  const answers = [
    () => Response.json({ detail: "Internal error" }, { status: 500 }),
    () => Response.json({ detail: "Timeout" }, { status: 408 }),
    () => new Response("<html>"),
    () => Response.json({ status: "IN_QUEUE" }),
  ];
  for (const answer of answers)
    await trial(async ({ tools, rows, total }) => {
      const order = picture();
      const { quote_sha256 } = await price(order, tools);
      await assert.rejects(buy(order, quote_sha256, { ...tools, fetch: async () => answer() }), /Do not send it again/);
      assert.deepEqual([total("film:total"), rows(order.collection).get(order.key).state], [0.15, "claimed"]);
      await assert.rejects(buy(order, quote_sha256, tools), /already sent/);
    });
});

test("give the money back when the provider refuses the request", async () => {
  await trial(async ({ tools, rows, sent, total, root }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    const detail = "User is locked. Reason: Exhausted balance.";
    const locked = { ...tools, fetch: async () => Response.json({ detail }, { status: 403 }) };
    await assert.rejects(buy(order, quote_sha256, locked), /costs nothing.*HTTP 403.*Exhausted balance/);
    assert.equal(rows(order.collection).size, 0);
    assert(rows("spend_ledger").size >= 4, "The daily totals count too.");
    for (const { _id, total: left } of rows("spend_ledger").values()) assert.equal(left, 0, _id);
    assert(!(await readdir(root)).includes("route-phone-claim.json"));
    await buy(order, quote_sha256, tools);
    assert.deepEqual([sent.length, total("film:total")], [1, 0.72]);
  });
});

test("free the folder when the limit stops the request", async () => {
  await trial(async ({ tools, sent, root }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    const ledger = tools.connect().db().collection("spend_ledger");
    await ledger.updateOne({ _id: "film:total" }, { $inc: { total: 4.5 } }, { upsert: true });
    await assert.rejects(buy(order, quote_sha256, tools), /cap reached/);
    assert(!(await readdir(root)).includes("route-phone-claim.json"));
    await ledger.updateOne({ _id: "film:total" }, { $inc: { total: -4.5 } });
    await buy(order, quote_sha256, tools);
    assert.equal(sent.length, 1);
  });
});

test("say why the provider could not finish a request", async () => {
  await trial(async ({ tools }) => {
    const order = film();
    const { quote_sha256 } = await price(order, tools);
    await buy(order, quote_sha256, tools);
    const failed = { request_id: "request-0000", status: "COMPLETED", error: "The picture was refused.", error_type: "content_policy_violation" };
    await assert.rejects(get(order, { ...tools, fetch: async () => Response.json(failed) }), /could not finish.*picture was refused/);
  });
});

test("follow only the addresses of this request", async () => {
  await trial(async ({ tools }) => {
    const order = picture();
    const { quote_sha256 } = await price(order, tools);
    await buy(order, quote_sha256, tools);
    const seen = [];
    const reply = (images) => ({
      ...tools,
      fetch: async (url) => {
        seen.push(String(url));
        if (String(url).endsWith("/status")) return Response.json({ request_id: "request-0000", status: "COMPLETED" });
        return Response.json({ images, usage: {} });
      },
    });
    await assert.rejects(get(order, reply([{ url: "https://example.com/take.png" }])), /fal\.media/);
    assert.equal(seen.length, 2);
    const waiting = { ...tools, fetch: async () => Response.json({ request_id: "request-0000", status: "IN_QUEUE" }) };
    assert.equal(await get(order, waiting), null);
    const other = { ...tools, fetch: async () => Response.json({ request_id: "request-0009", status: "COMPLETED" }) };
    await assert.rejects(get(order, other));
  });
});
