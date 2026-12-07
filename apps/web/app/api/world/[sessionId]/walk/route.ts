import { NextResponse } from "next/server";

import type { StoredWalk, WalkClipRow } from "@openflipbook/config";

/** One shot as the client posts it: `sees` is a pair per place, matching the
 *  backend's model, not the named shape a stored walk keeps. */
interface PostedShot {
  index: number;
  distance?: number;
  sees?: [string, number][];
}

import { getNode, setNodeWalk } from "@/lib/db";
import { verifyOwnerReadonly } from "@/lib/session-owner";

import { modalAuthHeaders, modalUrl as joinModalUrl } from "@/lib/modal";
import { download } from "@/lib/motion-execution";
import { legMotion, motionEnd } from "@/lib/motion-video";
import { inlineStoredImage } from "@/lib/r2";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mark where each clip stops moving (play_until, seconds), so playback cuts
 *  before the frozen tail. Best effort: a failed download, no ffmpeg or a clip
 *  that never moves leaves it unset, and the player waits for the clip's end.
 *  ponytail: bounded by the 20 s download and ffmpeg's own 90 s kill, not by
 *  one deadline; add a race if a slow decode ever shows up in the walk time. */
async function withPlayUntil(text: string): Promise<string> {
  try {
    const done = JSON.parse(text) as { clips?: WalkClipRow[] };
    if (!done.clips?.length) return text;
    await Promise.all(done.clips.map(async (clip) => {
      try {
        const { deltas, fps } = await legMotion(await download(clip.video_url, AbortSignal.timeout(20_000)));
        const end = motionEnd(deltas, fps);
        if (end > 0) clip.play_until = end;
      } catch {
        // leave it unset
      }
    }));
    return JSON.stringify(done);
  } catch {
    return text;
  }
}

function toStoredShots(rawShots: unknown): StoredWalk["shots"] {
  const shots = rawShots as PostedShot[] | undefined;
  if (!shots) return [];
  // The wire carries `sees` as [label, share] pairs, which is the
  // shape the backend's model takes. Stored rows are read back by
  // name, so name them here rather than keeping tuples in the world.
  return shots.map((s) => ({
    index: s.index,
    distance: s.distance ?? 0,
    sees: (s.sees ?? []).map(([label, share]) => ({ label, share })),
  }));
}

async function persistWalkIfAuthorized(
  sessionId: string,
  payload: Record<string, unknown>,
  text: string,
): Promise<void> {
  // A walk is paid for, so it outlives the tab that made it: keep the clips
  // and what each shot was OF on the page the route was drawn on. The
  // keyframes are left behind deliberately -- they return as data URIs, and a
  // node row is read on every visit.
  //
  // Painting is open, like /api/animate; KEEPING it on a node is the owner's,
  // like the clip save in PATCH /api/nodes/[id]. And the node id comes from
  // the body while the session comes from the url, so the node must actually
  // be in that session -- otherwise a caller names their own session and
  // somebody else's node. Readonly: a walk must not claim a session, and this
  // response is a plain Response that may not carry a Set-Cookie.
  const nodeId = typeof payload.node_id === "string" ? payload.node_id : null;
  if (!nodeId) return;
  const node = await getNode(nodeId).catch(() => null);
  if (!node || node.session_id !== sessionId) return;
  if (!(await verifyOwnerReadonly(sessionId)).ok) return;
  try {
    const done = JSON.parse(text) as { clips?: WalkClipRow[]; spent_usd?: number };
    if (!done.clips?.length) return;
    const walk: StoredWalk = {
      clips: done.clips,
      shots: toStoredShots(payload.shots),
      spent_usd: done.spent_usd ?? 0,
      created_at: new Date().toISOString(),
    };
    await setNodeWalk(nodeId, walk);
  } catch {
    // Keeping the walk is a convenience; never fail the response over it.
  }
}

async function inlineWalkStyleRef(payload: Record<string, unknown>): Promise<void> {
  // A ?continue=-hydrated page carries the R2 PUBLIC url, not a data URI, and
  // on the docker stack that is a localhost minio url fal refuses. Same
  // inline-before-forward the animate proxy already does.
  const style = payload.style_ref_url;
  if (typeof style === "string" && !style.startsWith("data:")) {
    payload.style_ref_url = (await inlineStoredImage(style)) ?? style;
  }
}

async function forwardWalkRequest(
  modalApi: string,
  payload: Record<string, unknown>,
  traceId: string,
  signal: AbortSignal,
): Promise<Response | null> {
  try {
    return await fetch(joinModalUrl(modalApi, "/walk"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [TRACE_HEADER]: traceId,
        ...modalAuthHeaders(),
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") return null;
    throw err;
  }
}

/** Paint a drawn route: a keyframe per shot, a clip between neighbours.
 *
 *  A proxy, like /api/animate — the work is the modal backend's /walk. The
 *  client owns the geometry (it renders each camera's block control and says
 *  what that camera sees), because the renderer is the web app's.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const modalApi = process.env.MODAL_API_URL;
  if (!modalApi) {
    return NextResponse.json({ error: "MODAL_API_URL not set." }, { status: 503 });
  }
  const { sessionId } = await params;
  const traceId = req.headers.get(TRACE_HEADER) || newTraceId();

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  await inlineWalkStyleRef(payload);
  payload.session_id = sessionId;

  const upstream = await forwardWalkRequest(modalApi, payload, traceId, req.signal);
  if (!upstream) return new Response(null, { status: 499 });

  let text = await upstream.text();
  if (upstream.ok) {
    text = await withPlayUntil(text);
    await persistWalkIfAuthorized(sessionId, payload, text);
  }
  return new Response(text, {
    status: upstream.status,
    headers: { "Content-Type": "application/json", "X-Trace-Id": traceId },
  });
}
