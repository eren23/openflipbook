import WalkableCityView from "@/components/walkable-city/WalkableCityView";
import { getSessionRootNode } from "@/lib/db";
import { isSafeId } from "@/lib/ids";
import { listPaintPlates, paintPlateStoreConfigured } from "@/lib/paint-plate-store";
import { buildDemoCityInput, compileUnifiedWorld } from "@/lib/unified-world";
import { getWorldState } from "@/lib/world";
import { getWorldMap } from "@/lib/world-map";

export const dynamic = "force-dynamic";

async function loadWorldSpecAndPlates(sessionId: string) {
  const [map, state, rootNode, plates] = await Promise.all([
    getWorldMap(sessionId).catch(() => null),
    getWorldState(sessionId).catch(() => null),
    getSessionRootNode(sessionId).catch(() => null),
    listPaintPlates(sessionId).catch(() => []),
  ]);
  const title = rootNode?.page_title ?? "Meridian Harbor";
  if (map?.entities?.length) {
    return {
      plates,
      spec: compileUnifiedWorld({
        sessionId,
        title,
        bounds: map.bounds ?? null,
        geoEntities: map.entities,
        codexEntities: state?.entities ?? [],
        rootImageUrl: rootNode ? `/api/image/${encodeURIComponent(rootNode.id)}` : null,
      }),
    };
  }
  return {
    plates,
    spec: compileUnifiedWorld({ ...buildDemoCityInput(), sessionId, title }),
  };
}

export default async function WalkWorldPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ focus?: string }>;
}) {
  const { sessionId } = await params;
  const { focus } = await searchParams;
  if (sessionId === "demo" || !paintPlateStoreConfigured() || !isSafeId(sessionId)) {
    return (
      <WalkableCityView
        spec={compileUnifiedWorld(buildDemoCityInput())}
        initialPlates={[]}
        focusLandmarkId={focus ?? null}
      />
    );
  }
  const { spec, plates } = await loadWorldSpecAndPlates(sessionId);
  return <WalkableCityView spec={spec} initialPlates={plates} focusLandmarkId={focus ?? null} />;
}
