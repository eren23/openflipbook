import { buildBreadcrumb } from "./breadcrumb";
import { nodeToPage, type SessionNodeWire } from "./session-pages";

interface Trail { trail: string[]; trailIdx: number }

const noteOf = (sessionId: string) => `openflipbook.trail.${sessionId}`;

/** The pages in the order of the reader, for a reload of this tab. The server knows only which page came from which. */
export function saveTrail(sessionId: string, { trail, trailIdx }: Trail): void {
  if (!trail.length) return;
  try {
    sessionStorage.setItem(noteOf(sessionId), JSON.stringify({ trail, trailIdx }));
  } catch { /* A private window keeps no notes. */ }
}

function savedTrail(sessionId: string, open: string, known: ReadonlySet<string | null>): Trail | null {
  try {
    const { trail, trailIdx } = JSON.parse(sessionStorage.getItem(noteOf(sessionId)) ?? "{}") as Partial<Trail>;
    if (!trail || trailIdx === undefined) return null;
    return trail[trailIdx] === open && trail.every((id) => known.has(id)) ? { trail, trailIdx } : null;
  } catch {
    return null;
  }
}

export async function loadCreatorSession(sessionId: string, selected: string | null, signal: AbortSignal, request: typeof fetch = fetch) {
  const rows: SessionNodeWire[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const res = await request(`/api/sessions/${encodeURIComponent(sessionId)}${query}`, { signal });
    if (!res.ok) throw new Error("Could not load saved world");
    const data = await res.json() as { nodes: SessionNodeWire[]; next_cursor?: string | null };
    if (!Array.isArray(data.nodes) || data.nodes.some(n => n.session_id !== sessionId)) throw new Error("Invalid saved world response");
    rows.push(...data.nodes);
    cursor = data.next_cursor ?? null;
    if (cursor && cursors.has(cursor)) throw new Error("Saved world pagination did not advance");
    if (cursor) cursors.add(cursor);
  } while (cursor && !signal.aborted);
  signal.throwIfAborted();
  const items = [...new Map(rows.map(row => [row.id, row])).values()].map(nodeToPage);
  const page = items.find(p => p.nodeId === selected) ?? items[items.length - 1];
  if (!page?.nodeId || !page.imageDataUrl) throw new Error("No saved views found");
  const trail = buildBreadcrumb(page.nodeId, items).map(c => c.nodeId);
  const way = savedTrail(sessionId, page.nodeId, new Set(items.map(p => p.nodeId))) ?? { trail, trailIdx: trail.length - 1 };
  return { page, history: { items, ...way } };
}

/** The pages that the server calls outdated, after a change of the geometry. */
export async function loadOutdatedIds(sessionId: string, request: typeof fetch = fetch): Promise<ReadonlySet<string>> {
  const { history } = await loadCreatorSession(sessionId, null, new AbortController().signal, request);
  return new Set(history.items.flatMap((p) => (p.sceneOutdated && p.nodeId ? [p.nodeId] : [])));
}
