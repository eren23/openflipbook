import { useState } from "react";

interface Options {
  onLoop: (nodeId: string, loop: string) => void;
  onError: (why: string) => void;
}

/** Make the drawing of a page move. The reader can go on: the clip comes to its page later. */
export function useMovingPages({ onLoop, onError }: Options) {
  const [making, setMaking] = useState<readonly string[]>([]);
  const move = async (nodeId: string) => {
    setMaking((prev) => [...prev, nodeId]);
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/loop`, { method: "POST" }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { loop?: string; error?: string } | null;
    setMaking((prev) => prev.filter((id) => id !== nodeId));
    if (answer?.loop) onLoop(nodeId, answer.loop);
    else onError(answer?.error ?? "The page cannot move now. Try again.");
  };
  return { move, isMaking: (nodeId: string | null) => nodeId !== null && making.includes(nodeId) };
}
