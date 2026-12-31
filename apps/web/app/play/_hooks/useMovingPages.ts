import { useState } from "react";

interface Options {
  onLoop: (nodeId: string, loop: string) => void;
  onError: (why: string) => void;
  /** What the session has cost with this clip. */
  onSpend: (usd: number) => void;
}

/** Make the drawing of a page move. The reader can go on: the clip comes to its page later. `again`: another
 *  clip takes the place of the one that the page has. */
export function useMovingPages({ onLoop, onError, onSpend }: Options) {
  const [making, setMaking] = useState<readonly string[]>([]);
  const move = async (nodeId: string, again = false) => {
    setMaking((prev) => [...prev, nodeId]);
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/loop${again ? "?again=1" : ""}`, { method: "POST" }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { loop?: string; error?: string; session_spend_estimate?: number } | null;
    setMaking((prev) => prev.filter((id) => id !== nodeId));
    if (typeof answer?.session_spend_estimate === "number") onSpend(answer.session_spend_estimate);
    if (answer?.loop) onLoop(nodeId, answer.loop);
    else onError(answer?.error ?? "The page cannot move now. Try again.");
  };
  return { move, isMaking: (nodeId: string | null) => nodeId !== null && making.includes(nodeId) };
}
