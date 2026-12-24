// Stand-ins for the tests: a database in memory and a provider without costs.
const duration = (input) => input.duration;

export function memory() {
  const data = new Map();
  const rows = (name) => data.get(name) ?? data.set(name, new Map()).get(name);
  const same = (row, wanted) => Object.entries(wanted).every(([key, value]) => row[key] === value);
  const collection = (name) => ({
    findOne: async (wanted) => structuredClone([...rows(name).values()].find((row) => same(row, wanted))) ?? null,
    async insertOne(row) {
      if (rows(name).has(row._id)) throw Object.assign(new Error("duplicate key"), { code: 11000 });
      rows(name).set(row._id, structuredClone(row));
    },
    async updateOne({ _id, ...match }, { $inc = {}, $set = {} }, { upsert } = {}) {
      const row = rows(name).get(_id) ?? (upsert ? { _id } : null);
      if (!row || !same(row, match)) return { modifiedCount: 0 };
      for (const [key, value] of Object.entries($inc)) row[key] = (row[key] ?? 0) + value;
      rows(name).set(_id, { ...row, ...structuredClone($set) });
      return { modifiedCount: 1 };
    },
    async deleteOne({ _id, ...match }) {
      const found = rows(name).has(_id) && same(rows(name).get(_id), match);
      return { deletedCount: Number(found && rows(name).delete(_id)) };
    },
  });
  async function withTransaction(work) {
    const before = structuredClone(data);
    try {
      return await work();
    } catch (error) {
      data.clear();
      for (const [name, table] of before) data.set(name, table);
      throw error;
    }
  }
  const client = {
    db: () => ({ collection }),
    startSession: () => ({ withTransaction, endSession: async () => {} }),
    close: async () => {},
  };
  return { client, rows };
}

const pictureRates = {
  input_text_tokens: "0.000001764",
  input_image_tokens: "0.000001764",
  output_tokens: "0.000008823",
  output_image_tokens: "0.000035294",
};

// The provider answers with this shape. A film has an exact price. A picture has an estimate.
export function estimateFor({ items: [{ endpoint_id, input }] }) {
  const now = new Date().toISOString();
  if (!endpoint_id.startsWith("minimax/")) {
    const components = Object.entries(pictureRates).map(([metric, rate]) => ({ metric, rate }));
    const item = { endpoint_id, status: "complete", error: null, per_request: { components }, cost_subtotal: "0.1312" };
    return { currency: "USD", status: "complete", estimated_at: now, items: [item] };
  }
  const cost = (duration(input) * 8) / 100;
  const component = {
    metric: "video_seconds",
    confidence: "exact",
    rate: 0.08,
    quantity: duration(input),
    dimensions: [["resolution", "768p"]],
  };
  const item = {
    index: 0,
    count: 1,
    endpoint_id,
    status: "complete",
    per_request: { confidence: "exact", components: [component] },
    error: null,
    warnings: [],
    cost_subtotal: cost,
    cost_total: cost,
  };
  return {
    estimated_at: now,
    currency: "USD",
    status: "complete",
    confidence: "exact",
    items: [item],
    cost_total: cost,
  };
}

export function provider(files = {}) {
  const sent = [];
  async function fetch(address, { method = "GET", body } = {}) {
    const url = String(address);
    if (url.endsWith("/pricing/estimate")) return Response.json(estimateFor(JSON.parse(body)));
    if (method === "POST") {
      const model = url.slice("https://queue.fal.run/".length);
      return Response.json({ request_id: "request-000" + (sent.push({ model, body }) - 1), status: "IN_QUEUE" });
    }
    const [, id, status] = url.match(/\/requests\/([^/]+)(\/status)?$/) ?? [];
    if (status) return Response.json({ request_id: id, status: "COMPLETED" });
    if (!id) return new Response(files[url]);
    const film = url.includes("/minimax/");
    const names = Object.keys(files).filter((name) => name.endsWith(".mp4") === film);
    return Response.json(film ? { video: { url: names[0] } } : { images: names.map((url) => ({ url })), usage: {} });
  }
  return { fetch, sent };
}
