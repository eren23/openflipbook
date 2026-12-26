/** Keep the live explorer reloadable; /n/ is the separate read-only share page. */
export function playNodeUrl(sessionId: string, nodeId: string): string {
  return `/play?${new URLSearchParams({ continue: sessionId, node: nodeId })}`;
}

/** Without a view, the city explorer opens the first map of the world. */
export function exploreUrl(sessionId: string, nodeId?: string | null): string {
  return `/explore/${encodeURIComponent(sessionId)}${nodeId ? `?node=${encodeURIComponent(nodeId)}` : ""}`;
}

/** The walk page of a built place. With `at`, the camera flies to that point of the picture (shares from 0 to 1). */
export function walkUrl(cityId: string, at?: { x_pct: number; y_pct: number }): `/walk/${string}` {
  const share = (v: number) => Number(Math.min(1, Math.max(0, v)).toFixed(4));
  return `/walk/${encodeURIComponent(cityId)}${at ? `?at=${share(at.x_pct)},${share(at.y_pct)}` : ""}`;
}
