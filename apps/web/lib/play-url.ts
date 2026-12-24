/** Keep the live explorer reloadable; /n/ is the separate read-only share page. */
export function playNodeUrl(sessionId: string, nodeId: string): string {
  return `/play?${new URLSearchParams({ continue: sessionId, node: nodeId })}`;
}

/** Without a view, the city explorer opens the first map of the world. */
export function exploreUrl(sessionId: string, nodeId?: string | null): string {
  return `/explore/${encodeURIComponent(sessionId)}${nodeId ? `?node=${encodeURIComponent(nodeId)}` : ""}`;
}
