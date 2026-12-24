import { center, selectMarker, type Leaf, type Pin } from "./book";
import { subjects } from "./examples";

export const angles = {
  street: "Street level",
  along: "Down a street or corridor",
  room: "Inside",
  detail: "Close-up",
  aerial: "From above",
  panorama: "360° panorama",
  frame: "Keep camera angle",
};
export type ViewRequest = {
  intent: "view";
  source: Leaf;
  prompt: string;
  title: string;
  angle: keyof typeof angles;
  instructions: string;
  frame?: string;
  cameraPin?: Pin;
};

const cues: Record<keyof typeof angles, string> = {
  street: "Stand at eye level outside the subject. Show the approach and the surrounding streetscape.",
  along:
    "Look along the street, passage or corridor from standing height. Follow its bends. Keep the left and right boundaries distinct and respect walls that obscure the distance.",
  room: "Imagine the interior. Carry the visible materials, proportions, openings and light inside.",
  detail:
    "Fill the frame with a detailed close view. Preserve the subject and show its immediate surroundings.",
  aerial:
    "Look down from above. Keep the street pattern, buildings, water and open spaces in their relative positions.",
  panorama:
    "Render a single 2:1 equirectangular panorama covering 360° by 180° from one spot at eye height. Center the horizon, join the left and right edges, and stretch the zenith and nadir. Show all directions in one continuous image.",
  frame:
    "Preserve this camera angle, perspective, framing and relative object positions. Resolve the visible shapes into finished architecture and surfaces.",
};

export function aimAt(page: Leaf, target: Pin) {
  const marker = selectMarker(page.example ? subjects[page.example] : [], target.x, target.y);
  return { ...page, rect: marker.rect, subject: marker.name, marker: null };
}

function at({ x, y }: Pin) {
  return Math.round(x * 1000) / 10 + "% across and " + Math.round(y * 1000) / 10 + "% down";
}

function framing(source: Leaf, pin: Pin | undefined, frame: string | undefined) {
  if (frame)
    return "The first picture gives the camera composition. Use the original artwork for identity and materials.";
  const focus = source.rect ? center(source.rect) : { x: 0.5, y: 0.5 };
  const subject = source.rect
    ? "Focus on the detail at " + at(focus) + " in the first image. Use its crop for identity."
    : "Use the entire picture as the reference.";
  if (!pin) return subject;
  return (
    subject + " Imagine the camera at " + at(pin) + ", facing the focus. Positions refer to the image plane."
  );
}

export function viewRequest(
  source: Leaf,
  angle: keyof typeof angles,
  text: string,
  pin?: Pin,
  frame?: string,
): ViewRequest {
  const subject = (source.subject?.trim() || source.title).slice(0, 100);
  const title = (angles[angle] + " · " + subject).slice(0, 150);
  const prompt = [
    "Create a new full-frame view of " + subject + ".",
    framing(source, pin, frame),
    cues[angle],
    angle !== "panorama" && angle !== "frame"
      ? "Use the entire frame for one natural perspective with straight verticals. No spherical projection, fisheye or circular framing."
      : "",
    "Preserve the distinctive architecture, colors, fixtures and neighboring landmarks. Omit text, grids, borders, inset pictures and camera symbols.",
    text.trim(),
  ]
    .join(" ")
    .trim();
  return {
    intent: "view",
    source,
    title,
    prompt,
    angle,
    instructions: text,
    ...(frame ? { frame } : {}),
    ...(!frame && pin ? { cameraPin: pin } : {}),
  };
}
