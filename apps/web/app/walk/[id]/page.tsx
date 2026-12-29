import type { Metadata, Route } from "next";
import { WalkFrame, type PaintOffer } from "@/components/PlayPage/WalkFrame";
import { viewCity, type CityDoc } from "@/lib/city-build";
import { paintPrice, paintsOf } from "@/lib/city-views";
import { playNodeUrl } from "@/lib/play-url";
import { verifyOwnerReadonly } from "@/lib/session-owner";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ at?: string | string[] }>;
}

const POINT = /^(0|1|0\.\d{1,6}),(0|1|0\.\d{1,6})$/;

// A place that this browser may not see looks the same as a missing place.
const find = async (id: string) => viewCity(id).catch(() => null);

/** What the owner needs to paint views. Everybody else sees the walk without the button. */
async function paintOffer(doc: CityDoc): Promise<PaintOffer | undefined> {
  const price = (await verifyOwnerReadonly(doc.session_id)).ok && await paintPrice();
  if (!price) return;
  const url = `/api/sessions/${encodeURIComponent(doc.session_id)}/city/views?node=${encodeURIComponent(doc.node_id)}`;
  return { url, expected_usd: price.expected_usd, max_usd: price.max_usd, views: paintsOf(doc) };
}

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  return { title: (await find((await params).id))?.name || "Walk" };
}

export default async function WalkPage({ params, searchParams }: Props) {
  const doc = await find((await params).id);
  const { at } = await searchParams;
  if (doc?.state !== "ready") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p>{doc ? "This place is not ready yet." : "This place was not found."}</p>
        <a href={doc ? (playNodeUrl(doc.session_id, doc.node_id) as Route) : "/play"} className="underline">
          {doc ? "Back to the picture" : "Back to Play"}
        </a>
      </main>
    );
  }
  const target = typeof at === "string" && POINT.test(at) ? `&at=${at}` : "";
  return (
    <main className="fixed inset-0 bg-black">
      <WalkFrame src={`/city-engine/index.html?world=/api/city/${doc._id}&v=${doc.attempt}${target}`} title={doc.name || "Walk"}
        back={playNodeUrl(doc.session_id, doc.node_id)} paint={await paintOffer(doc)} />
    </main>
  );
}
