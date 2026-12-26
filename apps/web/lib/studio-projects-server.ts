import type { Collection, Document } from "mongodb";
import { getDb } from "./db";

export interface StudioProjectSummary {
  id: string;
  name: string;
  count: number;
  time: number;
}

export interface StudioProjectPayload {
  id: string;
  active: string;
  pages: Array<Record<string, unknown>>;
}

interface StudioProjectDoc extends Document {
  _id: string;
  owner_token: string;
  name: string;
  count: number;
  updated_at: number;
  book: StudioProjectPayload;
}

const COLLECTION = "studio_projects";
const MAX_PROJECTS_PER_OWNER = 50;

export function studioPersistenceConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB);
}

async function projectsCol(): Promise<Collection<StudioProjectDoc>> {
  return (await getDb()).collection<StudioProjectDoc>(COLLECTION);
}

export function isValidStudioProject(value: unknown): value is StudioProjectPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    v.id.length > 0 &&
    v.id.length <= 120 &&
    typeof v.active === "string" &&
    Array.isArray(v.pages) &&
    v.pages.length > 0 &&
    v.pages.length <= 80
  );
}

export async function saveStudioProject(
  ownerToken: string,
  book: StudioProjectPayload,
): Promise<StudioProjectSummary> {
  const first = book.pages[0] as Record<string, unknown> | undefined;
  const name = typeof first?.title === "string" && first.title.trim() ? first.title.trim().slice(0, 140) : "Untitled project";
  const now = Date.now();
  const col = await projectsCol();
  const existing = await col.findOne({ _id: book.id });
  if (existing && existing.owner_token !== ownerToken) {
    throw new Error("forbidden");
  }
  await col.updateOne(
    { _id: book.id },
    {
      $set: {
        owner_token: ownerToken,
        name,
        count: book.pages.length,
        updated_at: now,
        book,
      },
    },
    { upsert: true },
  );
  return { id: book.id, name, count: book.pages.length, time: now };
}

export async function listStudioProjects(ownerToken: string): Promise<StudioProjectSummary[]> {
  const col = await projectsCol();
  const docs = await col
    .find({ owner_token: ownerToken }, { projection: { _id: 1, name: 1, count: 1, updated_at: 1 } })
    .sort({ updated_at: -1 })
    .limit(MAX_PROJECTS_PER_OWNER)
    .toArray();
  return docs.map((d) => ({
    id: d._id,
    name: d.name,
    count: d.count,
    time: d.updated_at,
  }));
}

export async function loadStudioProject(
  ownerToken: string,
  id: string,
): Promise<StudioProjectPayload | null> {
  const col = await projectsCol();
  const doc = await col.findOne({ _id: id, owner_token: ownerToken });
  return doc ? doc.book : null;
}
