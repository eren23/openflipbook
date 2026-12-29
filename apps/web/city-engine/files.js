// The files of a city: packed into this page (window.FILES), or in the folder that the address names (?world=/api/city/<id>).
import { plate } from "./views.mjs";

const asks = new URLSearchParams(location.search),
  asked = asks.get("world") ?? "",
  build = asks.get("v"); // a browser keeps the files of a city, so each build has addresses of its own

/** The folder of a city, or null. Only a folder of this site counts, because an address can come from anybody. */
export const folder = (path) => (/^(\/[\w-]+)+\/?$/.test(path) ? path.replace(/\/$/, "") : null);

const home = folder(asked);

/** True when an app shows this page. The page then has no start card. */
export const inApp = !!home;

/** The surface pictures lie next to this page. All other files belong to the city. */
export function address(name) {
  if (window.FILES) return window.FILES[name];
  if (name.startsWith("tex/")) return name;
  if (!home) throw Error("no city was named");
  return `${home}/${name}${build ? `?v=${encodeURIComponent(build)}` : ""}`;
}

/** A point of the picture that the app shows -> the same place in the picture that the city was built from. pairs: x, y, x, y of each place that both pictures show. The nearest ones count most. */
export function moved(pairs, u, v) {
  let [a, b, all] = [0, 0, 0];
  for (const [x, y, p, q] of pairs) {
    const near = 1 / ((x - u) ** 2 + (y - v) ** 2 + 1e-5);
    a += near * (p - x);
    b += near * (q - y);
    all += near;
  }
  return all ? [u + a / all, v + b / all] : [u, v];
}

async function load(name) {
  const r = await fetch(address(name));
  if (!r.ok) throw Error(`the file ${name} did not arrive (${r.status})`);
  return r;
}

export const json = async (name) => (await load(name)).json();
export const bytes = async (name) => (await load(name)).arrayBuffer();
export const unzip = async (name) =>
  new Uint8Array(await new Response((await load(name)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

/** A picture that is ready to be drawn. */
export async function picture(name, into = new Image()) {
  into.src = address(name);
  await into.decode();
  return into;
}

/** The painted views that people added to this place. It opens without them too. */
export async function plates() {
  const list = (window.FILES ? "plates.json" in window.FILES : inApp) ? await json("plates.json").catch(() => []) : [];
  return [list].flat().flatMap((p) => {
    try {
      return plate(p);
    } catch {
      return [];
    }
  });
}

/** Tells the page around this one what happens here. */
export const tell = (what, more) => {
  if (window.parent !== window) window.parent.postMessage({ type: "city", what, ...more }, location.origin);
};
