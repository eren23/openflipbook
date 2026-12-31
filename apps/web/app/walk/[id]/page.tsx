import type { Metadata, Route } from "next";
import { WalkFrame, type FilmOffer, type PaintOffer } from "@/components/PlayPage/WalkFrame";
import { viewCity, type CityDoc } from "@/lib/city-build";
import { filmPrice, filmsOf } from "@/lib/city-films";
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

/** What the owner needs to paint views and to make films. Everybody else sees the walk and its finished films. */
async function offers(doc: CityDoc): Promise<{ paint: PaintOffer | null; film: FilmOffer }> {
  const own = (await verifyOwnerReadonly(doc.session_id)).ok;
  const [view, price] = own ? await Promise.all([paintPrice(), filmPrice()]) : [null, null];
  const url = (list: string) => `/api/sessions/${encodeURIComponent(doc.session_id)}/city/${list}?node=${encodeURIComponent(doc.node_id)}`;
  return {
    paint: view && { url: url("views"), expected_usd: view.expected_usd, max_usd: view.max_usd, views: paintsOf(doc) },
    film: { url: url("films"), session: doc.session_id, price, films: filmsOf(doc).filter(film => own || film.state === "painted") },
  };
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
        back={playNodeUrl(doc.session_id, doc.node_id)} {...await offers(doc)} />
    </main>
  );
}
