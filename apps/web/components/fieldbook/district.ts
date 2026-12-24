import { branch, makeBook } from "./book";
import { cropImage, importArt } from "./images";
import { initialTrack } from "./camera/track";
import type { Building } from "./camera/plan";
import { localPage } from "./workflow";

const district = { x: 1057, y: 148, w: 336, h: 288 };
const rect = { x: district.x / 1672, y: district.y / 941, w: district.w / 1672, h: district.h / 941 };
const span = (n: number, total: number) => Math.round((n * 1000) / total);
function site(
  x: number,
  y: number,
  w: number,
  h: number,
  height: number,
  roof: string,
  shape: Building["shape"] = "hip",
): Building {
  return {
    x: span(x - district.x, district.w),
    y: span(y - district.y, district.h),
    w: span(w, district.w),
    h: span(h, district.h),
    height,
    roof,
    wall: "#e6cc99",
    shape,
  };
}

// Footprints follow the illustration. The sizes and roof forms are design choices.
export function guildTrack() {
  const buildings = [
    site(1140, 198, 70, 44, 5, "#54413d"),
    site(1228, 203, 68, 43, 5.75, "#665a4d"),
    site(1125, 294, 19, 66, 4, "#5e5251", "gable"),
    site(1144, 294, 61, 23, 5, "#524c43", "gable"),
    site(1205, 294, 20, 66, 4.5, "#604a40", "gable"),
    site(1240, 296, 77, 16, 5.5, "#6b5444"),
    site(1241, 312, 17, 31, 3, "#614c44"),
    site(1301, 312, 17, 31, 3.75, "#57453b"),
    site(1143, 165, 23, 17, 3.75, "#934931", "gable"),
    site(1168, 166, 28, 18, 3, "#704130"),
    site(1198, 167, 18, 17, 3.5, "#853d26"),
    site(1217, 171, 24, 16, 3.25, "#b06a42", "gable"),
    site(1346, 222, 21, 25, 3.5, "#a1583d"),
    site(1347, 250, 27, 17, 3, "#643d2a"),
    site(1347, 270, 24, 22, 4, "#a45b40"),
    site(1347, 297, 21, 24, 2.5, "#855741"),
    site(1348, 324, 26, 26, 3, "#8d4a2e"),
    site(1348, 353, 20, 19, 3.25, "#5f4337"),
  ];
  const track = initialTrack("layout");
  if (track.scene !== "layout") throw new Error("Cannot open the layout.");
  track.edits.buildings = buildings;
  track.cameras[1] = {
    name: "Guild lane",
    pose: { x: 0.08, z: 14.5, yaw: 0, height: 1.55, tilt: 5, fov: 66 },
  };
  return track;
}

async function sourceMap() {
  const bits = document.getElementById("fb-map")?.textContent;
  if (bits) return "data:image/png;base64," + bits;
  return importArt(await (await fetch("/demos/ankh-morpork/map.png")).blob());
}
export async function districtBook() {
  const image = await sourceMap();
  const map = makeBook({
    ...localPage(image, "Ankh-Morpork"),
    rect,
    subject: "Guild Quarter",
    note: "This original city map is your reference. Return to the Guild Quarter page to edit its buildings, or drag a box around another district.",
  });
  return branch(map, {
    image: await cropImage(image, rect),
    title: "Guild Quarter",
    intent: "closer",
    tracks: { layout: guildTrack() },
    note: "Open the 3D layout to edit 18 hand-traced buildings. Select Guild lane to see the street. The camera and heights are illustrative.",
  });
}
