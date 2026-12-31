// The shapes that the city builder, the city routes and Play share.

export const CITY_FILE = /^[a-z0-9-]{1,40}\.(json|bin|jpg|png|glb|mp4)$/;
const MAX_FILES = 100;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
export const MAX_PLACES = 60;

export type CityState = "running" | "ready" | "failed" | "stopped";
export interface CityStep { id: string; label: string }
export interface CityFile { name: string; bytes: number; sha256: string }
export interface CityQuote {
  expected_usd: string;
  max_usd: string;
  /** The place was planned in meters before somebody painted it. It has a map from above. */
  planned: boolean;
}
export interface CityCapabilities {
  enabled: boolean;
  reason: string | null;
  steps: CityStep[];
  /** The sign of the builder. A changed builder has another one. */
  builder: string;
}

/** The state of a build, as the builder reports it. */
export interface CityBuild {
  state: CityState;
  step: string;
  done: string[];
  spent_usd: number;
  message: string;
  builder: string;
  /** null means that the list of files is not acceptable. */
  files: CityFile[] | null;
}

/** One place, as Play sees it. */
export interface CityPlace {
  id: string;
  state: CityState;
  step: string;
  done: string[];
  spent_usd: string;
  max_usd: string;
  message: string;
  /** The builder has changed since it made this place. It can make the place again for free. */
  older: boolean;
}

export interface CityView extends Omit<CityCapabilities, "builder"> {
  quote: CityQuote | null;
  place: CityPlace | null;
}

/** The camera of a painted view. The 3D page needs no more to put the paint on the walls. */
export interface CityPlate { id: string; at: number[]; yaw: number; pitch: number; fov: number; w: number; h: number }

/** One view of the walk that a person asked the painter for. */
export interface CityPaint {
  id: string;
  state: "painting" | "painted" | "refused" | "failed";
  message: string;
  /** The same view can be asked for again, and nothing is paid twice. */
  again: boolean;
  /** The owner took the paint off the walls. Its page in Play stays. */
  off: boolean;
  plate: CityPlate | null;
}

/** One film of a walk that a person asked for. It has the states of a painted view. */
export interface CityFilm extends Pick<CityPaint, "id" | "state" | "message" | "again"> {
  /** Its page in Play, when the film is there. */
  node_id: string | null;
}

/** The two files of a painted view: the picture, and the distances with the amount of paint. */
export const paintFiles = (id: string) => [`${id}.jpg`, `${id}.png`];

/** The views whose paint is on the walls. */
export const onWalls = <T extends CityPaint>(views: T[] = []) => views.filter(v => v.state === "painted" && !v.off);

type Raw = Record<string, unknown>;
export const record = (v: unknown): Raw => v && typeof v === "object" ? v as Raw : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
export const text = (v: unknown, max = 500): string => typeof v === "string" ? v.slice(0, max) : "";
const STATES: readonly string[] = ["running", "ready", "failed", "stopped"];

export const usd = (value: number) => value.toFixed(2);

export function money(v: unknown): number {
  const n = Number(v);
  return typeof v === "string" && Number.isFinite(n) && n >= 0 ? n : 0;
}

export function parseCapabilities(value: unknown): CityCapabilities {
  const raw = record(value);
  const steps = list(raw.steps).map(record).map(s => ({ id: text(s.id, 40), label: text(s.label, 120) }));
  return { enabled: raw.enabled === true, reason: text(raw.reason) || null, builder: text(raw.builder, 40), steps: steps.filter(s => s.id && s.label) };
}

export function parseQuote(value: unknown): CityQuote | null {
  const raw = record(value), expected = money(raw.expected_usd), max = money(raw.max_usd);
  return max > 0 && max <= 10 ? { expected_usd: usd(expected), max_usd: usd(max), planned: raw.planned === true } : null;
}

function validFile(f: Raw): boolean {
  return CITY_FILE.test(text(f.name)) && Number.isSafeInteger(f.bytes) && Number(f.bytes) > 0 && /^[0-9a-f]{64}$/.test(text(f.sha256));
}

export function parseFiles(value: unknown, needed = ["city.json"]): CityFile[] | null {
  const files = list(value).map(record);
  const total = files.reduce((n, f) => n + Number(f.bytes), 0);
  if (files.length > MAX_FILES || !files.every(validFile) || !(total <= MAX_TOTAL_BYTES)) return null;
  if (!needed.every(name => files.some(f => f.name === name))) return null;
  return files.map(f => ({ name: text(f.name), bytes: Number(f.bytes), sha256: text(f.sha256) }));
}

export function parseBuild(value: unknown): CityBuild | null {
  const raw = record(value);
  if (!STATES.includes(text(raw.state))) return null;
  return {
    state: raw.state as CityState,
    step: text(raw.step, 40),
    done: list(raw.done).map(d => text(d, 40)),
    spent_usd: money(raw.spent_usd),
    message: text(raw.message),
    builder: text(raw.builder, 40),
    files: raw.state === "ready" ? parseFiles(raw.files) : [],
  };
}
