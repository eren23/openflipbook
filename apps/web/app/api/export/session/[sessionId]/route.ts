import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readServerEnv } from "@/lib/env";
import { buildWorldZip, type WorldExportNode } from "@/lib/export-build";
import { getStoredBytes } from "@/lib/r2";
import { meshSourceBytes, wireMeshSource } from "@/lib/mesh-source";
import { CreatorError } from "@/lib/creator-error";
import { snapshotWorldExport } from "@/lib/world-export-snapshot";
import { downloadPlaceViewExports } from "@/lib/place-view-server";
import { downloadMotionArchive } from "@/lib/motion-archive";
import { downloadPathVideoArchive } from "@/lib/path-video-archive";
import { downloadImageLedWalkArchive } from "@/lib/image-led-walk-archive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
interface Params { params: Promise<{ sessionId: string }> }
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const BUNDLE_BYTES = 384 * 1024 * 1024;

type WorldExportSnapshot = Awaited<ReturnType<typeof snapshotWorldExport>>;
type StoredBlob = NonNullable<Awaited<ReturnType<typeof getStoredBytes>>>;
type ExpectedBlob = { bytes: number; sha256: string };
type RequiredFetcher = (key: string, label: string, expected?: ExpectedBlob) => Promise<StoredBlob>;

interface ExportBudget {
  account: (bytes: Uint8Array) => Uint8Array;
  required: RequiredFetcher;
}

const MAX_REFERENCE_IMAGES = 500;
const MAX_MESH_BYTES = 200 * 1024 * 1024;
const MAX_MATERIAL_BYTES = 64 * 1024 * 1024;

function verifyExpectedIntegrity(bytes: Uint8Array, label: string, expected: ExpectedBlob): void {
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== expected.bytes || actualHash !== expected.sha256) {
    throw new CreatorError(`Saved ${label} is corrupted; nothing was exported`, 503);
  }
}

function createExportBudget(): ExportBudget {
  let totalBytes = 0;
  function account(bytes: Uint8Array): Uint8Array {
    totalBytes += bytes.length;
    if (totalBytes > BUNDLE_BYTES) {
      throw new CreatorError("World export exceeds 384 MiB; nothing was exported", 413);
    }
    return bytes;
  }
  async function required(key: string, label: string, expected?: ExpectedBlob): Promise<StoredBlob> {
    if (expected && (expected.bytes < 1 || expected.bytes > BUNDLE_BYTES - totalBytes)) {
      throw new CreatorError("World export exceeds its asset size limit", 413);
    }
    const stored = await getStoredBytes(key, AbortSignal.timeout(90_000));
    if (!stored || !stored.bytes.length) {
      throw new CreatorError(`Saved ${label} is unavailable; nothing was exported`, 503);
    }
    account(stored.bytes);
    if (expected) verifyExpectedIntegrity(stored.bytes, label, expected);
    return stored;
  }
  return { account, required };
}

async function loadExportNodes(
  docs: WorldExportSnapshot["nodes"],
  required: RequiredFetcher,
): Promise<WorldExportNode[]> {
  const nodes: WorldExportNode[] = [];
  for (const doc of docs) {
    const stored = await required(doc.image_key, "page image");
    const { _id, session_id: _sid, created_at, geo_extracted_at, ...metadata } = doc;
    nodes.push({
      id: _id,
      parent_id: doc.parent_id,
      title: doc.page_title || doc.query,
      query: doc.query,
      created_at: created_at.toISOString(),
      relation: doc.relation ?? "descend",
      scale_tier: doc.scale_tier ?? null,
      click_in_parent: doc.click_in_parent,
      scene_view: doc.scene_view ?? null,
      sources: doc.sources ?? [],
      transition_context: doc.transition_context ?? null,
      content_type: stored.contentType,
      bytes: stored.bytes,
      metadata: { ...metadata, geo_extracted_at: geo_extracted_at?.toISOString() ?? null },
    });
  }
  return nodes;
}

function collectReferenceKeys(
  snapshot: WorldExportSnapshot,
  scenes: Array<{ source_image_key?: string | null }>,
): string[] {
  const keys = [
    ...new Set([
      ...snapshot.worldMap.entities.flatMap((e) => (e.identity_anchor ? [e.identity_anchor.image_key] : [])),
      ...scenes.flatMap((s) => (s.source_image_key ? [s.source_image_key] : [])),
      ...snapshot.nodes.flatMap((n) => (n.transition_context?.source_image_key ? [n.transition_context.source_image_key] : [])),
    ]),
  ];
  if (keys.length > MAX_REFERENCE_IMAGES) {
    throw new CreatorError("World export exceeds 500 reference images; nothing was exported", 413);
  }
  return keys;
}

async function loadReferences(keys: string[], required: RequiredFetcher) {
  const references = [];
  for (const image_key of keys) {
    const stored = await required(image_key, "reference image");
    references.push({ image_key, bytes: stored.bytes, contentType: stored.contentType });
  }
  return references;
}

async function loadMaterialPacks(
  scenes: Array<{ definition: { material_pack?: string } }>,
  account: (bytes: Uint8Array) => Uint8Array,
) {
  if (!scenes.some((s) => s.definition.material_pack === "ankh-street-v1")) return [];
  const atlasPath = join(process.cwd(), "public/demos/ankh-morpork/material-atlas.png");
  return [{ id: "ankh-street-v1", bytes: account(await readFile(atlasPath)) }];
}

async function loadMeshEntry(
  asset: WorldExportSnapshot["meshes"][number],
  privateOwner: boolean,
  budget: ExportBudget,
) {
  const stored = await budget.required(asset.key, "mesh", asset);
  const image_input =
    asset.image_input && privateOwner
      ? {
          ...wireMeshSource(asset.image_input),
          bytes: budget.account(await meshSourceBytes(asset.image_input)),
          original: {
            bytes: budget.account(await meshSourceBytes(asset.image_input, true)),
            sha256: asset.image_input.original.sha256,
            content_type: asset.image_input.original.content_type,
          },
        }
      : undefined;
  return {
    id: asset.id,
    sha256: asset.sha256,
    model: asset.model,
    prompt: asset.prompt,
    bytes: stored.bytes,
    ...(image_input ? { image_input } : {}),
    ...(asset.request_id ? { request_id: asset.request_id } : {}),
    ...(asset.imported ? { imported: asset.imported } : {}),
    ...(asset.parameters ? { parameters: asset.parameters } : {}),
    ...(asset.dependency ? { dependency: asset.dependency } : {}),
    created_at: new Date(asset.created_at).toISOString(),
  };
}

async function loadMeshes(
  assets: WorldExportSnapshot["meshes"],
  privateOwner: boolean,
  budget: ExportBudget,
) {
  const meshes = [];
  let meshBytes = 0;
  for (const asset of assets) {
    meshBytes += asset.bytes;
    if (asset.image_input && privateOwner) {
      meshBytes += asset.image_input.bytes + asset.image_input.original.bytes;
    }
    if (meshBytes > MAX_MESH_BYTES) throw new CreatorError("Mesh export exceeds 200 MiB", 413);
    meshes.push(await loadMeshEntry(asset, privateOwner, budget));
  }
  return meshes;
}

async function loadMaterials(
  assets: WorldExportSnapshot["materials"],
  budget: ExportBudget,
) {
  const materials = [];
  let materialBytes = 0;
  for (const asset of assets) {
    if (!asset.request_id) throw new CreatorError("Material provider provenance is missing", 503);
    materialBytes += asset.bytes;
    if (materialBytes > MAX_MATERIAL_BYTES) throw new CreatorError("Material export exceeds 64 MiB", 413);
    const stored = await budget.required(asset.key, "material", asset);
    materials.push({
      id: asset.id,
      sha256: asset.sha256,
      prompt: asset.prompt,
      model: asset.model,
      request_id: asset.request_id,
      ...(asset.parameters ? { parameters: asset.parameters } : {}),
      ...(asset.image ? { image: asset.image } : {}),
      ...(asset.dependency ? { dependency: asset.dependency } : {}),
      created_at: new Date(asset.created_at).toISOString(),
      bytes: stored.bytes,
    });
  }
  return materials;
}

function accountPlaceViewBytes(
  views: Awaited<ReturnType<typeof downloadPlaceViewExports>>,
  account: (bytes: Uint8Array) => Uint8Array,
): void {
  for (const view of views) {
    for (const pass of view.passes) account(pass.bytes);
    for (const illustration of view.illustrations ?? []) account(illustration.bytes);
  }
}

function buildExportManifest(sessionId: string, snapshot: WorldExportSnapshot) {
  return {
    session_id: sessionId,
    captured_at: snapshot.captured_at,
    visibility: (snapshot.privateOwner ? "owner" : "shared") as "owner" | "shared",
    scene_heads: snapshot.sceneHeads.map(({ _id: _unused, text_edit_fence: _fence, ...s }) => s),
    entity_registry: snapshot.registry,
    workspace: snapshot.workspace,
    external_resources: snapshot.nodes.flatMap((n) =>
      n.descent_video_url ? [{ kind: "arrival_video" as const, node_id: n._id, url: n.descent_video_url }] : [],
    ),
  };
}

/** One metadata snapshot, then immutable downloads. Never return a truncated
 * or missing-image success response masquerading as a whole-world export. */
export async function GET(_req: Request, { params }: Params) {
  const { sessionId } = await params;
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json({ error: "Persistence not configured" }, { status: 503, headers: privateHeaders });
  }
  try {
    const snapshot = await snapshotWorldExport(sessionId);
    const budget = createExportBudget();
    const nodes = await loadExportNodes(snapshot.nodes, budget.required);
    const scenes = snapshot.scenes.map(({ _id: _unused, text_edit_fence: _fence, ...scene }) => scene);
    const references = await loadReferences(collectReferenceKeys(snapshot, scenes), budget.required);
    const packs = await loadMaterialPacks(scenes, budget.account);
    const meshes = await loadMeshes(snapshot.meshes, snapshot.privateOwner, budget);
    const materials = await loadMaterials(snapshot.materials, budget);
    const views = await downloadPlaceViewExports(snapshot.views);
    accountPlaceViewBytes(views, budget.account);
    const motion = await downloadMotionArchive(snapshot.motion, budget.required);
    const pathVideos = await downloadPathVideoArchive(
      snapshot.pathVideos ?? [],
      snapshot.motion.studies,
      snapshot.views.map((view) => view.doc),
      budget.required,
    );
    const imageLedWalks = await downloadImageLedWalkArchive(snapshot.imageLedWalks ?? [], budget.required);
    const bytes = await buildWorldZip(
      nodes,
      snapshot.worldMap,
      snapshot.entities,
      references,
      scenes,
      packs,
      snapshot.artwork,
      meshes,
      snapshot.connections,
      materials,
      views,
      buildExportManifest(sessionId, snapshot),
      motion,
      pathVideos,
      imageLedWalks,
    );
    return new Response(Buffer.from(bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="openflipbook-world-${sessionId.slice(0, 8)}.zip"`,
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof CreatorError ? e.message : "World export unavailable. No archive was created; try again." },
      { status: e instanceof CreatorError ? e.status : 503, headers: privateHeaders },
    );
  }
}
