import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { listNodesBySession, type NodeRow } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import { getWorldState } from "@/lib/world";
import { getWorldMap } from "@/lib/world-map";
import type { SceneView, WorldEntityGeo } from "@openflipbook/config";
import AtlasView, {
  type AtlasEntity,
  type AtlasNode,
} from "@/components/atlas-view";
import FogMap from "@/components/fog-map";
import { buildTravelogue } from "@/lib/travelogue";
import type { MapCrop } from "@openflipbook/config";

interface AtlasPageProps {
  params: Promise<{ sessionId: string }>;
}

const cachedSessionNodes = cache(async (sessionId: string): Promise<NodeRow[] | null> => {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_PUBLIC_BASE_URL) {
    return null;
  }
  try {
    const out: NodeRow[] = [];
    let cursor: string | null = null;
    // Paginate so big sessions still hydrate fully (listNodesBySession caps
    // at 200 per call). Cap at 20 pages = 4000 nodes — past that the layout
    // is unrenderable in a browser anyway and we'd rather fail loud than
    // silently truncate the DAG.
    let truncated = true;
    for (let i = 0; i < 20; i++) {
      const { rows, next_cursor } = await listNodesBySession(sessionId, {
        cursor,
        limit: 200,
      });
      out.push(...rows);
      if (!next_cursor) {
        truncated = false;
        break;
      }
      cursor = next_cursor;
    }
    if (truncated) {
      console.warn(
        `[atlas] session ${sessionId} hit pagination cap of 4000 nodes — DAG may be incomplete and orphan nodes may appear.`
      );
    }
    return out;
  } catch {
    return null;
  }
});

function publicImageUrl(key: string): string | null {
  const env = readServerEnv();
  if (!env.R2_PUBLIC_BASE_URL) return null;
  const base = env.R2_PUBLIC_BASE_URL.replace(/\/$/, "");
  return `${base}/${key}`;
}

export async function generateMetadata({
  params,
}: AtlasPageProps): Promise<Metadata> {
  const { sessionId } = await params;
  const nodes = await cachedSessionNodes(sessionId);
  if (!nodes || nodes.length === 0) {
    return {
      title: "Atlas — empty",
      robots: { index: false, follow: false },
    };
  }
  const root = nodes.find((n) => n.parent_id == null) ?? nodes[0]!;
  const title = `Atlas: ${root.page_title || root.query}`;
  const description = `An openflipbook session — ${nodes.length} pages. Pan, zoom, and explore the branching tree.`;
  const ogImage = publicImageUrl(root.image_key);
  return {
    title,
    description,
    openGraph: {
      type: "article",
      title,
      description,
      url: `/atlas/${sessionId}`,
      ...(ogImage ? { images: [{ url: ogImage }] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
    alternates: { canonical: `/atlas/${sessionId}` },
  };
}

async function loadAtlasEntities(sessionId: string): Promise<AtlasEntity[]> {
  try {
    const snapshot = await getWorldState(sessionId);
    return snapshot.entities.map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      appears_on_node_ids: e.appears_on_node_ids,
    }));
  } catch {
    return [];
  }
}

async function loadAtlasGeoMap(
  sessionId: string,
): Promise<{ geoMap: { entities: WorldEntityGeo[] }; mapBounds: MapCrop | null }> {
  try {
    const map = await getWorldMap(sessionId);
    return { geoMap: { entities: map.entities }, mapBounds: map.bounds };
  } catch {
    return { geoMap: { entities: [] }, mapBounds: null };
  }
}

function toAtlasNodes(rows: NodeRow[], publicBase: string): AtlasNode[] {
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    title: row.page_title || row.query,
    query: row.query,
    imageUrl: `${publicBase}/${row.image_key}`,
    clickInParent: row.click_in_parent
      ? { xPct: row.click_in_parent.x_pct, yPct: row.click_in_parent.y_pct }
      : null,
    createdAt: row.created_at,
    imageModel: row.image_model,
    promptAuthorModel: row.prompt_author_model,
    relation: row.relation,
    scale: row.scale,
  }));
}

function AtlasTravelogueDrawer({
  mapBounds,
  entities,
  travelogue,
}: {
  mapBounds: MapCrop | null;
  entities: WorldEntityGeo[];
  travelogue: ReturnType<typeof buildTravelogue>;
}) {
  return (
    <details className="fixed bottom-4 left-4 z-40 w-80 max-w-[85vw] rounded-xl border border-black/20 bg-[var(--color-canvas,#faf7f1)] shadow-lg">
      <summary className="cursor-pointer select-none px-4 py-2 text-sm font-medium">
        📜 Travelogue
      </summary>
      <div className="max-h-[55vh] overflow-y-auto px-4 pb-4">
        {mapBounds && entities.length > 0 && (
          <FogMap
            entities={entities}
            bounds={mapBounds}
            className="mb-3 h-auto w-full rounded-lg border border-black/10"
          />
        )}
        <ol className="space-y-1.5 text-xs leading-snug">
          {travelogue.map((entry) => (
            <li key={entry.nodeId}>
              <a href={`/n/${encodeURIComponent(entry.nodeId)}`} className="hover:underline">
                <span className="opacity-45">{entry.ts.slice(0, 10)} </span>
                {entry.line}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

function hasAtlasEnv(env: ReturnType<typeof readServerEnv>): boolean {
  return Boolean(env.MONGODB_URI && env.MONGODB_DB && env.R2_PUBLIC_BASE_URL);
}

export default async function AtlasPage({ params }: AtlasPageProps) {
  const { sessionId } = await params;
  const env = readServerEnv();

  if (!hasAtlasEnv(env)) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Atlas needs persistence</h1>
        <p className="mt-4 opacity-70">
          Set <code>MONGODB_URI</code>, <code>MONGODB_DB</code> and{" "}
          <code>R2_*</code> in your environment to view session atlases.
        </p>
        <Link
          href="/play"
          className="mt-6 rounded-full border border-[var(--color-ink)]/40 px-4 py-2 text-sm"
        >
          Back to /play
        </Link>
      </main>
    );
  }

  const rows = await cachedSessionNodes(sessionId);
  if (!rows || rows.length === 0) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">No pages in this session yet</h1>
        <p className="mt-4 opacity-70">
          Either the session id is unknown, or nobody has generated a page for{" "}
          it.
        </p>
        <p className="mt-2 text-xs opacity-50">
          <code>{sessionId}</code>
        </p>
        <Link
          href="/play"
          className="mt-6 rounded-full border border-[var(--color-ink)]/40 px-4 py-2 text-sm"
        >
          Start a new session
        </Link>
      </main>
    );
  }

  const publicBase = env.R2_PUBLIC_BASE_URL!.replace(/\/$/, "");
  const nodes = toAtlasNodes(rows, publicBase);
  const [atlasEntities, { geoMap, mapBounds }] = await Promise.all([
    loadAtlasEntities(sessionId),
    loadAtlasGeoMap(sessionId),
  ]);

  const sceneViews: Record<string, SceneView | null> = {};
  for (const row of rows) sceneViews[row.id] = row.scene_view;

  const latest = nodes[nodes.length - 1];
  const root = nodes.find((n) => n.parentId == null) ?? nodes[0];
  const travelogue = buildTravelogue(
    rows.map((row) => ({
      id: row.id,
      parentId: row.parent_id,
      title: row.page_title || row.query,
      createdAt: row.created_at,
      relation: row.relation,
    })),
  );

  return (
    <>
      <AtlasView
        sessionId={sessionId}
        nodes={nodes}
        latestNodeId={latest?.id ?? null}
        rootTitle={root?.title ?? "session"}
        entities={atlasEntities}
        sceneViews={sceneViews}
        geoMap={geoMap}
      />
      <AtlasTravelogueDrawer
        mapBounds={mapBounds}
        entities={geoMap.entities}
        travelogue={travelogue}
      />
    </>
  );
}
