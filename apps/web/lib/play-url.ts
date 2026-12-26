import type { WorldEntityGeo } from "@openflipbook/config";

export function hasWalkableMap(places: Pick<WorldEntityGeo, "kind" | "parent_id">[]) {
  return places.some(place => place.kind === "place" && !place.parent_id);
}

/** Keep the live explorer reloadable; /n/ is the separate read-only share page. */
export function playNodeUrl(sessionId: string, nodeId?: string | null): string {
  const params = new URLSearchParams({ continue: sessionId });
  if (nodeId) params.set("node", nodeId);
  return `/play?${params}`;
}

/** Without a view, the city explorer opens the first map of the world. */
export function exploreUrl(sessionId: string, nodeId?: string | null): string {
  return `/explore/${encodeURIComponent(sessionId)}${nodeId ? `?node=${encodeURIComponent(nodeId)}` : ""}`;
}

/** Open the unified walkable 3D city for a world, optionally focused on one landmark. */
export function walkUrl(sessionId: string, focusId?: string | null): string {
  return `/walk/${encodeURIComponent(sessionId)}${focusId ? `?focus=${encodeURIComponent(focusId)}` : ""}`;
}
