import { notFound } from "next/navigation";
import ExploreSession from "@/components/PlayPage/ExploreSession";
import { cityExplorerEnabled } from "@/lib/starters";

export default async function ExplorePage({ params }: { params: Promise<{ sessionId: string }> }) {
  if (!cityExplorerEnabled()) notFound();
  return <ExploreSession sessionId={(await params).sessionId} />;
}
