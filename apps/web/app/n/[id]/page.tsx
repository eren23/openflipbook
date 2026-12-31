import { cache, type ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getNode, listNodesByParent, type NodeRow } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import ForkButton from "@/components/fork-button";
import TourButton from "@/components/tour-button";
import PermalinkImage from "@/components/permalink-image";
import { WordKey } from "@/components/PlayPage/PictureWords";
import { formatViewVerdict } from "@/lib/view-verdict";
import { requireWorldRead } from "@/lib/world-access";

export const dynamic = "force-dynamic";

interface PermalinkPageProps {
  params: Promise<{ id: string }>;
}

const cachedGetNode = cache(async (id: string): Promise<NodeRow | null> => {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_PUBLIC_BASE_URL) {
    return null;
  }
  try {
    const node = await getNode(id);
    if (node) await requireWorldRead(node.session_id);
    return node;
  } catch {
    return null;
  }
});

function publicImageUrl(node: NodeRow): string | null {
  const env = readServerEnv();
  if (!env.R2_PUBLIC_BASE_URL) return null;
  const base = env.R2_PUBLIC_BASE_URL.replace(/\/$/, "");
  return `${base}/${node.image_key}`;
}

export async function generateMetadata({
  params,
}: PermalinkPageProps): Promise<Metadata> {
  const { id } = await params;
  const node = await cachedGetNode(id);
  if (!node) {
    return {
      title: "Page not found",
      robots: { index: false, follow: false },
    };
  }
  const imageUrl = publicImageUrl(node);
  const title = node.page_title || node.query || "Generated page";
  const description = node.lesson?.text
    ?? `AI-generated page for "${node.query}" — explore openflipbook, an open-source click-to-explore image canvas.`;
  return {
    title,
    description,
    openGraph: {
      type: "article",
      title,
      description,
      url: `/n/${id}`,
      ...(imageUrl
        ? {
            images: [
              {
                url: imageUrl,
                alt: `Illustration for "${node.query}"`,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(imageUrl ? { images: [imageUrl] } : {}),
    },
    alternates: {
      canonical: `/n/${id}`,
      // oEmbed discovery: consumers that fetch this page find the provider
      // endpoint and swap the link for the interactive world embed
      // (publish-gated — /api/oembed 404s for unpublished sessions).
      types: {
        "application/json+oembed": `/api/oembed?url=${encodeURIComponent(`/n/${id}`)}`,
      },
    },
  };
}

/** What the render critics saw on the kept attempt: the coherence machinery made visible exactly where
 *  the page gets shared. A page without a judge, or from before the receipts, has none. */
function Receipt({ verdict }: { verdict: NodeRow["view_verdict"] }) {
  if (!verdict) return null;
  return (
    <p
      className={
        "self-start rounded-full border px-3 py-1 text-xs " +
        (verdict.accepted
          ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-900"
          : "border-[var(--color-ink)]/30 opacity-70")
      }
      title="Every judged render is scored by independent critics before it ships; this is the kept attempt's scorecard."
    >
      {verdict.accepted ? "✓ " : ""}
      {formatViewVerdict(verdict)}
    </p>
  );
}

async function nextPages(node: NodeRow): Promise<NodeRow[]> {
  if (!node.lesson) return [];
  return (await listNodesByParent(node.id)).filter((child) => child.lesson && child.session_id === node.session_id);
}

/** A page of the book, with links to the saved pages before and after it. */
function Sheet({ node, next, children }: { node: NodeRow; next: NodeRow[]; children: ReactNode }) {
  return (
    <article className="book-sheet px-4 pb-6 pt-6 sm:px-8 sm:pt-8">
      <h1 className="mb-4 text-balance text-center text-2xl font-semibold leading-tight sm:mb-6 sm:text-4xl">{node.page_title}</h1>
      {children}
      <p className={`mx-auto mt-5 max-w-2xl text-pretty text-lg leading-relaxed ${node.lesson?.loop ? "max-lg:mt-12" : ""}`}>{node.lesson?.text}</p>
      <WordKey spots={node.lesson?.spots} />
      <nav aria-label="Pages" className="mt-3 flex flex-wrap justify-center gap-x-5">
        {node.parent_id && <a href={`/n/${node.parent_id}`} className="book-word">← back</a>}
        {next.map((page) => <a key={page.id} href={`/n/${page.id}`} className="book-word">{page.page_title}</a>)}
      </nav>
    </article>
  );
}

/** A picture, a page of the book, or a film of a walk with the controls of the browser. */
function Content({ node, next, children }: { node: NodeRow; next: NodeRow[]; children: ReactNode }) {
  if (node.lesson) return <Sheet node={node} next={next}>{children}</Sheet>;
  if (!node.film) return children;
  return <video src={`/api/nodes/${encodeURIComponent(node.id)}/loop`} poster={publicImageUrl(node)!} controls loop playsInline aria-label={node.page_title} className="block h-auto w-full" />;
}

export default async function PermalinkPage({ params }: PermalinkPageProps) {
  const { id } = await params;
  const env = readServerEnv();

  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_PUBLIC_BASE_URL) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Persistence not configured</h1>
        <p className="mt-4 opacity-70">
          Set <code>MONGODB_URI</code>, <code>MONGODB_DB</code> and{" "}
          <code>R2_*</code> in your environment to enable permalinks. See{" "}
          <code>docs/BYO-KEYS.md</code>.
        </p>
        <p className="mt-6 text-xs opacity-60">Requested node: <code>{id}</code></p>
      </main>
    );
  }

  const node = await cachedGetNode(id);
  if (!node) notFound();

  const imageUrl = publicImageUrl(node)!;
  const next = await nextPages(node);
  const picture = <PermalinkImage nodeId={node.id} imageUrl={imageUrl} query={node.query} sessionId={node.session_id} lesson={node.lesson} />;

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-4 px-4 py-6">
      <header className="flex items-baseline justify-between">
        {node.lesson ? <span /> : <h1 className="text-xl font-bold">{node.page_title}</h1>}
        <span className="flex items-center gap-2">
          <TourButton
            sessionId={node.session_id}
            continueUrl={`/play?continue=${encodeURIComponent(node.session_id)}`}
          />
          <ForkButton sessionId={node.session_id} nodeId={node.id} book={!!node.lesson} />
          <a
            href={`/play?continue=${encodeURIComponent(node.session_id)}`}
            className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 text-xs"
          >
            Continue this session
          </a>
        </span>
      </header>
      {node.forked_from && (
        <p className="self-start text-xs opacity-60">
          forked from{" "}
          {node.forked_from.node_id ? (
            <a
              className="underline"
              href={`/n/${encodeURIComponent(node.forked_from.node_id)}`}
            >
              this world
            </a>
          ) : (
            "another world"
          )}
        </p>
      )}
      <Receipt verdict={node.view_verdict} />
      <Content node={node} next={next}>{picture}</Content>
      <footer className="text-center text-xs opacity-60">
        Query: <code>{node.query}</code> · Image: {node.image_model} · Prompt:{" "}
        {node.prompt_author_model}
      </footer>
    </main>
  );
}
