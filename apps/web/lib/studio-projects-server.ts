import type { Collection, Document } from "mongodb";
import { createHash } from "node:crypto";
import { isSafeId } from "./ids";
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
  images?: (string[] | null)[];
  book: StudioProjectPayload;
}

const COLLECTION = "studio_projects";
const MAX_PROJECTS_PER_OWNER = 50;
export const STUDIO_PROJECT_BYTES = 150 * 1024 * 1024;

export function studioPersistenceConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB);
}

async function projectsCol(): Promise<Collection<StudioProjectDoc>> {
  return (await getDb()).collection<StudioProjectDoc>(COLLECTION);
}

export function isValidStudioProject(value: unknown): value is StudioProjectPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (!isSafeId(v.id) || !Array.isArray(v.pages) || v.pages.length < 1 || v.pages.length > 60) return false;
  return validPages(v.pages, v.active) && Buffer.byteLength(JSON.stringify(value)) <= STUDIO_PROJECT_BYTES;
}

function validPages(pages: Record<string, unknown>[], active: unknown) {
  const ids = new Set<string>();
  for (const page of pages) {
    if (!page || !isSafeId(page.id) || ids.has(page.id)) return false;
    ids.add(page.id);
  }
  return isSafeId(active) && ids.has(active);
}

const chunkSize = 4 * 1024 * 1024;

async function imagesCol() {
  return (await getDb()).collection<{ _id: string; owner: string; data: string }>("studio_images");
}

// Projects of one owner can share parts, so remove only the parts that no project names.
// ponytail: a save of the same owner that runs at the same time is not locked out.
async function dropUnusedImages(owner: string, parts: (string[] | null)[]) {
  if (!parts.some(Boolean)) return;
  const docs = await (await projectsCol()).find({ owner_token: owner }, { projection: { images: 1 } }).toArray();
  const used = new Set(docs.flatMap((doc) => (doc.images ?? []).flatMap((ids) => ids ?? [])));
  const unused = parts.flatMap((ids) => ids ?? []).filter((id) => !used.has(id));
  if (unused.length) await (await imagesCol()).deleteMany({ _id: { $in: unused }, owner });
}

async function storeImages(owner: string, pages: StudioProjectPayload["pages"]) {
  const col = await imagesCol();
  const images: (string[] | null)[] = [];
  for (const { image } of pages) {
    if (typeof image !== "string") {
      images.push(null);
      continue;
    }
    const parts: string[] = [];
    for (let offset = 0; offset < image.length; offset += chunkSize) {
      const data = image.slice(offset, offset + chunkSize);
      const id = createHash("sha256").update(owner).update(data).digest("hex");
      await col.updateOne({ _id: id, owner }, { $setOnInsert: { data } }, { upsert: true });
      parts.push(id);
    }
    images.push(parts);
  }
  return images;
}

async function restoreImages(owner: string, doc: StudioProjectDoc) {
  const col = await imagesCol();
  for (const [index, ids] of (doc.images ?? []).entries()) {
    if (!ids) continue;
    const chunks: string[] = [];
    for (const id of ids) {
      const chunk = await col.findOne({ _id: id, owner });
      if (!chunk) throw new Error("Cannot restore this picture.");
      chunks.push(chunk.data);
    }
    doc.book.pages[index]!.image = chunks.join("");
  }
  return doc.book;
}

function projectName(book: StudioProjectPayload) {
  const title = book.pages[0]?.title;
  return typeof title === "string" && title.trim() ? title.trim().slice(0, 140) : "Untitled project";
}

function mergePages(book: StudioProjectPayload, previous: StudioProjectPayload | null) {
  const missing = previous?.pages.filter(p => !book.pages.some(page => page.id === p.id)) ?? [];
  const pages = [...book.pages, ...missing];
  if (!isValidStudioProject({ ...book, pages })) throw new Error("full");
  return pages;
}

async function assertMayWrite(owner: string, existing: StudioProjectDoc | null) {
  if (existing) {
    if (existing.owner_token !== owner) throw new Error("forbidden");
    return;
  }
  const count = await (await projectsCol()).countDocuments({ owner_token: owner });
  if (count >= MAX_PROJECTS_PER_OWNER) throw new Error("limit");
}

async function dropReplacedImages(owner: string, before: StudioProjectDoc["images"], now: (string[] | null)[]) {
  const kept = new Set(now.flatMap((ids) => ids ?? []));
  const replaced = (before ?? []).flatMap((ids) => ids ?? []).filter((id) => !kept.has(id));
  if (replaced.length) await dropUnusedImages(owner, [replaced]);
}

export async function saveStudioProject(
  ownerToken: string,
  book: StudioProjectPayload,
): Promise<StudioProjectSummary> {
  const name = projectName(book);
  const now = Date.now();
  const col = await projectsCol();
  const existing = await col.findOne({ _id: book.id });
  await assertMayWrite(ownerToken, existing);
  const previous = existing ? await restoreImages(ownerToken, existing) : null;
  const pages = mergePages(book, previous);
  const images = await storeImages(ownerToken, pages);
  const metadata = pages.map(({ image: _image, ...page }) => page);
  const result = await col.updateOne(
    { _id: book.id, owner_token: ownerToken, updated_at: existing?.updated_at ?? { $exists: false } },
    {
      $set: {
        owner_token: ownerToken,
        name,
        count: pages.length,
        updated_at: now,
        book: { ...book, pages: metadata },
        images,
      },
    },
    { upsert: !existing },
  );
  if (existing && !result.matchedCount) throw new Error("conflict");
  await dropReplacedImages(ownerToken, existing?.images, images);
  return { id: book.id, name, count: pages.length, time: now };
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
  return doc ? restoreImages(ownerToken, doc) : null;
}

export async function deleteStudioProject(ownerToken: string, id: string): Promise<boolean> {
  const col = await projectsCol();
  const doc = await col.findOneAndDelete({ _id: id, owner_token: ownerToken });
  if (!doc) return false;
  await dropUnusedImages(ownerToken, doc.images ?? []);
  return true;
}
