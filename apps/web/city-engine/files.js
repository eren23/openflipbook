// The files of a city: packed into this page (window.FILES), or in the folder that the address names (?world=/api/city/<id>).
const asked = new URLSearchParams(location.search).get("world") ?? "";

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
  return `${home}/${name}`;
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

/** Tells the page around this one what happens here. */
export const tell = (what, more) => {
  if (window.parent !== window) window.parent.postMessage({ type: "city", what, ...more }, location.origin);
};
