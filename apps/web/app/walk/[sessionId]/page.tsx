import { notFound } from "next/navigation";
import WalkableCityView from "@/components/walkable-city/WalkableCityView";
import { isSafeId } from "@/lib/ids";
import { listPaintPlates, paintPlateStoreConfigured } from "@/lib/paint-plate-store";
import { worldReadResponse } from "@/lib/world-read-response";
import { verifyOwnerReadonly } from "@/lib/session-owner";
import { readWalkSpec } from "@/lib/walk-world-server";

export const dynamic = "force-dynamic";

export default async function WalkWorldPage({ params, searchParams }: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ focus?: string }>;
}) {
  const { sessionId } = await params;
  const { focus } = await searchParams;
  const demo = sessionId === "demo";
  if (!demo && (!isSafeId(sessionId) || !paintPlateStoreConfigured() || await worldReadResponse(sessionId))) notFound();
  const spec = await readWalkSpec(sessionId);
  if (!spec) notFound();
  const plates = demo ? [] : await listPaintPlates(sessionId, spec.revision);
  const canPaint = Boolean(process.env.LOCAL_PAINTER_TOKEN) && (demo || (await verifyOwnerReadonly(sessionId)).ok);
  return <WalkableCityView spec={spec} initialPlates={plates} focusLandmarkId={focus ?? null} canPaint={canPaint} />;
}
