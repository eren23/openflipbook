import type { Metadata, Route } from "next";
import { WalkFrame } from "@/components/PlayPage/WalkFrame";
import { viewCity } from "@/lib/city-build";
import { playNodeUrl } from "@/lib/play-url";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ at?: string | string[] }>;
}

const POINT = /^(0|1|0\.\d{1,6}),(0|1|0\.\d{1,6})$/;

// A place that this browser may not see looks the same as a missing place.
const find = async (id: string) => viewCity(id).catch(() => null);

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
      <WalkFrame src={`/city-engine/index.html?world=/api/city/${doc._id}${target}`} title={doc.name || "Walk"} />
      <a href={playNodeUrl(doc.session_id, doc.node_id)} className="absolute left-2 top-2 rounded-full bg-black/70 px-3 py-1 text-xs text-white hover:bg-black">
        Back to the picture
      </a>
    </main>
  );
}
