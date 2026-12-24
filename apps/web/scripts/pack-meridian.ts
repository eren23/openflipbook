// Rebuild the Meridian starter. The original map is in that archive as pages/001-Meridian.png.
// Run: pnpm exec tsx scripts/pack-meridian.ts <map.png>
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { archiveHash } from "../lib/world-import-archive";
import { packMap, type Landmark } from "./pack-map";

const [map] = process.argv.slice(2);
if (!map) throw new Error("Give the path of the original map.");
const source = await readFile(map);
if (archiveHash(source) !== "2293d2989e859354797788395da47ff5723d78db120e4547157049503109ecf8")
  throw new Error("Check the original Meridian map.");
const date = "2026-12-13T18:24:00.000Z",
  title = "Meridian";
const landmarks: Landmark[] = [
  [
    "observatory",
    "Meridian Observatory",
    663,
    119,
    330,
    431,
    "Single ribbed green dome with gold sphere, octagonal ochre walls with blue arched windows and cobalt arched double door. Wide marble stair between two cypress planters.",
  ],
  [
    "arcade",
    "Saffron market",
    394,
    395,
    315,
    171,
    "Low market arcade receding on the left under one yellow canopy, with awnings of yellow, tan and orange.",
  ],
  [
    "clock",
    "Blue Clock Tower",
    1039,
    209,
    82,
    334,
    "Narrow detached gold stone tower on right. Blue pyramid spire, twin bell openings, white dial, two slim openings, arched wooden door.",
  ],
  [
    "bridge",
    "Quay bridge",
    743,
    582,
    175,
    357,
    "Broad cream stone bridge with two low solid parapets, running toward the dome. Turquoise water on both sides.",
  ],
  ["aqueduct", "Cliff aqueduct", 0, 20, 311, 296, "A stone aqueduct crosses the falls at the west wall."],
  [
    "shipyard",
    "East shipyard",
    1342,
    108,
    233,
    165,
    "An unfinished wooden sailing ship beside a red tiled shed.",
  ],
  ["garden", "Orange gardens", 1176, 307, 292, 229, "A green garden pavilion above the canal terraces."],
  ["citadel", "High citadel", 658, 0, 699, 124, "A walled citadel along the upper ridge."],
  ["fishmarket", "Fish market", 141, 499, 236, 132, "Blue and cream awnings cover the quayside stalls."],
];
const bytes = await packMap({
  key: "meridian",
  title,
  date,
  source,
  width: 1672,
  height: 941,
  aspect: "16:9",
  landmarks,
});
await mkdir("starters", { recursive: true });
await writeFile("starters/meridian-v1.ofb", bytes);
process.stdout.write("Meridian " + bytes.length + " " + archiveHash(bytes) + "\n");
