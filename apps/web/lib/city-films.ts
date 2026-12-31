// Films of a walk. The 3D page takes the pictures of the way that the owner drew, this server joins them, and the builder makes a film from them.
import { PER, PICTURES } from "../city-engine/film.mjs";
import { findBuild, type CityDoc } from "./city-build";
import { record, text, type CityFilm } from "./city-build-types";
import { agreed, order, placeOf, priceOf, reconcile, type Kind } from "./city-views";
import { CreatorError } from "./creator-error";
import { joinPictures } from "./motion-video";

const FILMS: Kind = {
  list: "films", price: "film", files: id => [`${id}.jpg`, `${id}.mp4`],
  off: "Films are not available now.",
  busy: "Another film of this place is still in work. Wait until it is done.",
  refused: "The builder refused this film.",
  damaged: "The film did not arrive whole. Press Go on to fetch it again.",
};
const ID = /^film-[a-z0-9-]{1,35}$/;
const WALK = { pictures: PICTURES, rate: PER, width: 1920, height: 1080, stills: [0, PICTURES >> 1, PICTURES - 1] };
const NAME = 160; // letters

export const filmPrice = () => priceOf(FILMS);

/** The films of a place, as the walk page sees them. */
export const filmsOf = (doc: CityDoc): CityFilm[] => (doc.films ?? []).map(({ id, state, message, again, node_id }) => ({ id, state, message, again, node_id }));

const list = async (place: CityDoc) => ({ films: filmsOf((await findBuild(place._id)) ?? place) });

/** What the walk knows about its pictures: both ends of the way, the time and the weather, and the landmarks in the first, the middle and the last picture. */
function aboutOf(value: unknown, place: string) {
  const { from, to, hour, seen } = record(JSON.parse(String(value)));
  const names = (seen as unknown[][]).map(list => list.slice(0, 20).map(name => text(name, NAME)));
  if (names.length !== WALK.stills.length) throw new Error("A walk tells the landmarks of three pictures");
  return { place: place.slice(0, NAME), start: text(from, NAME), goal: text(to, NAME), hour: text(hour, NAME), seen: names };
}

/** The title of its page in Play. A point in the streets has no name. */
const titleOf = (start: string, goal: string) => ["A walk", start && `from ${start}`, goal && `to ${goal}`].filter(Boolean).join(" ");

const address = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString("base64")}`;

/** The pictures of a walk, ready for the builder. This is before any money is reserved, so a mistake costs nothing. */
async function walkOf(told: URLSearchParams, pictures: ReadableStream<Uint8Array> | null, place: string) {
  try {
    const about = aboutOf(told.get("about"), place);
    if (!pictures) throw new Error("A new film needs the pictures of its walk");
    const { guide, stills } = await joinPictures(pictures, WALK);
    const [first, middle, last] = stills.map(still => address("image/jpeg", still));
    return { title: titleOf(about.start, about.goal), body: { about, guide: address("video/mp4", guide), first, middle, last } };
  } catch (error) {
    console.error("[city-films] a walk was not accepted", error);
    throw new CreatorError("The pictures of this walk did not arrive whole. Make the film again.", 400);
  }
}

export async function readFilms(sessionId: string, nodeId: unknown) {
  const place = await placeOf(sessionId, nodeId);
  await reconcile(FILMS, place);
  return list(place);
}

/** Orders one film. The price in the address is the yes of the person. A film that goes on needs only its id: the builder has its pictures, and its title stays. */
export async function startFilm(sessionId: string, told: URLSearchParams, pictures: ReadableStream<Uint8Array> | null) {
  const id = text(told.get("id"));
  if (!ID.test(id)) throw new CreatorError("This film has no right id.", 400);
  const place = await placeOf(sessionId, told.get("node")), max_usd = await agreed(FILMS, told.get("max_usd"));
  const old = place.films?.find(film => film.id === id);
  if (old && !old.again) return list(place);
  const { title, body } = old ? { title: "", body: {} } : await walkOf(told, pictures, place.name);
  await order(FILMS, place, { id, title }, max_usd, body);
  return list(place);
}
