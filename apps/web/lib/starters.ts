/**
 * Cities that ship with the app. To add a city, put its archive in `starters/<id>-v1.ofb`
 * and add an entry here. See docs/CITY_EXPLORER.md.
 */
export const STARTERS = {
  meridian: {
    title: "Meridian",
    text: "Explore an illustrated port with a copper dome, canals and shipyards.",
    art: "/demos/meridian/map.webp",
    digest: "82732b4d4532ec5a58b551189fc6ffc5ec5f95dc8a97a0e62d0ed576b156553f",
  },
} as const;

export type Starter = keyof typeof STARTERS;
export const starterIds = Object.keys(STARTERS) as Starter[];

/** Off by default. Next.js writes the value into the bundle when it builds the app. */
export function cityExplorerEnabled() {
  return process.env.NEXT_PUBLIC_CITY_EXPLORER === "1";
}

/** The starter city that an imported world came from. */
export function starterFields(archive: string | null | undefined): { starter?: Starter } {
  const starter = starterIds.find(id => STARTERS[id].digest === archive);
  return starter && cityExplorerEnabled() ? { starter } : {};
}
