import { area, type Addition, type Marker, type Leaf } from "./book";
import { canvas } from "./images";

type Example = NonNullable<Leaf["example"]>;
const point = (name: string, x: number, y: number, w: number, h: number, note: string): Marker => ({
  name,
  rect: area(x, y, w, h),
  note,
});
export const subjects: Record<Example, Marker[]> = {
  bellwater: [
    point(
      "Spice market",
      0.502,
      0.355,
      0.368,
      0.56,
      "Enter the teal-roofed market. Turn toward the canal, the hanging lanterns or the orange stalls. The panorama imagines the interior from this picture.",
    ),
    point(
      "Bell tower",
      0.867,
      0.273,
      0.086,
      0.539,
      "Enter the belfry across the canal. Look down at the market and turn to see the bronze bells.",
    ),
  ],
  harbor: [
    point(
      "Glasshouse",
      0.797,
      0.265,
      0.38,
      0.49,
      "Step inside a 3D interpretation of the glass dome. Walk between orange trees and frame the brass orrery.",
    ),
    point(
      "Waterwheel",
      0.255,
      0.73,
      0.215,
      0.4,
      "How can moving water turn a machine? Follow the wheel to its gears and on to a model of the solar system.",
    ),
    point(
      "Lighthouse",
      0.17,
      0.112,
      0.09,
      0.218,
      "Look closer at the tower or place a camera on the shoreline picture. The depth preview allows small movements.",
    ),
    point(
      "Stone bridge",
      0.51,
      0.635,
      0.34,
      0.23,
      "Trace the arches, then shift the camera a little to see how the stones overlap the water.",
    ),
    point(
      "Sailboat",
      0.3,
      0.365,
      0.09,
      0.155,
      "Zoom in on the sail, then sketch a different route through the harbor.",
    ),
  ],
  wheel: [
    point(
      "Axle",
      0.48,
      0.5,
      0.21,
      0.38,
      "The paddles turn a shaft. A pair of gears can carry this rotation to another shaft and change its speed.",
    ),
  ],
  gears: [
    point(
      "Small gear",
      0.64,
      0.52,
      0.245,
      0.44,
      "A turn of the 24-tooth wheel moves 24 teeth. Its 12-tooth neighbor must turn twice, in the opposite direction.",
    ),
    point(
      "Large gear",
      0.36,
      0.52,
      0.39,
      0.69,
      "The large wheel has twice as many teeth as its neighbor. Try a machine that uses several ratios to model planetary motion.",
    ),
  ],
  sketch: [
    point(
      "Orrery sketch",
      0.5,
      0.5,
      0.75,
      0.8,
      "This drawing has a matching brass model in the glasshouse. Open the scene to move around it and change its angle.",
    ),
  ],
  orrery: [
    point(
      "Orrery",
      0.5,
      0.5,
      0.75,
      0.8,
      "Different gear ratios let the arms move at different speeds. See the same idea in a tabletop model under the glass dome.",
    ),
  ],
};
const lessons: Partial<Record<Example, Example>> = {
  wheel: "gears",
  gears: "orrery",
  orrery: "sketch",
  sketch: "orrery",
};
export function lesson(page: Leaf) {
  if (page.example === "harbor") return page.marker === "Waterwheel" ? "wheel" : undefined;
  return page.example && lessons[page.example];
}
export function hasModel(p: Leaf) {
  return (
    p.example === "sketch" || p.example === "orrery" || (p.example === "harbor" && p.marker === "Glasshouse")
  );
}

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
function circle(ctx: Brush, r: number, fill: string, x = 0, y = 0) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
}
function wheel(ctx: Brush, x: number, y: number, r: number, n: number, paddle = false, offset = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(offset);
  const gold = ctx.createLinearGradient(-r, -r, r, r);
  gold.addColorStop(0, "#fff1c1");
  gold.addColorStop(0.4, "#ce8044");
  gold.addColorStop(0.76, "#f8cb7c");
  gold.addColorStop(1, "#9d532b");
  ctx.strokeStyle = "#513820";
  ctx.lineWidth = 2;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = gold;
    ctx.fillRect(-12, -r - 12, 24, 30);
    ctx.strokeRect(-12, -r - 12, 24, 30);
    ctx.rotate(tau / n);
  }
  ctx.beginPath();
  ctx.arc(0, 0, r - 7, 0, tau);
  ctx.lineWidth = 25;
  ctx.strokeStyle = gold;
  ctx.stroke();
  for (let i = 0; i < (paddle ? 12 : 6); i++) {
    ctx.fillRect(-8, 0, 16, r - 11);
    if (paddle) ctx.fillRect(-22, r - 43, 44, 55);
    ctx.rotate(tau / (paddle ? 12 : 6));
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#513820";
  circle(ctx, r * 0.27, "#eeb976");
  circle(ctx, r * 0.15, "#5e3a26");
  circle(ctx, r * 0.07, "#ffeab7");
  ctx.restore();
}
function instrument(ctx: Brush, sketch: boolean) {
  ctx.save();
  ctx.translate(640, 350);
  ctx.strokeStyle = sketch ? "#284f55" : "#dda661";
  ctx.lineWidth = sketch ? 3 : 2;
  ctx.beginPath();
  ctx.moveTo(-145, 243);
  ctx.lineTo(145, 243);
  ctx.lineTo(80, 214);
  ctx.lineTo(9, 203);
  ctx.lineTo(9, 0);
  ctx.lineTo(-9, 0);
  ctx.lineTo(-9, 203);
  ctx.lineTo(-80, 214);
  ctx.closePath();
  ctx.fillStyle = sketch ? "#f5f0e2" : "#b27b46";
  ctx.fill();
  ctx.stroke();
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath();
    ctx.ellipse(0, 0, i * 93, i * 38, -0.16, 0, tau);
    ctx.stroke();
    const a = 3.45 * i;
    ctx.save();
    ctx.rotate(-0.16);
    const x = i * 93 * Math.cos(a),
      y = i * 38 * Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(x, y);
    ctx.stroke();
    circle(ctx, 9 + 4 * i, sketch ? "#f4eedf" : i % 2 ? "#7ecfbd" : "#db7540", x, y);
    ctx.restore();
  }
  circle(ctx, 58, sketch ? "#fff7dd" : "#ffc55f");
  ctx.restore();
}
function illustrate(ctx: Brush, kind: Example, sketch: boolean) {
  if (kind === "gears") {
    wheel(ctx, 460, 375, 232, 24);
    wheel(ctx, 818, 375, 116, 12, false, Math.PI / 12);
  } else if (kind === "wheel") {
    wheel(ctx, 615, 360, 262, 24, true);
    ctx.strokeStyle = "#7acad1";
    ctx.lineWidth = 7;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      for (let x = 65; x < 1215; x++) ctx.lineTo(x, 566 + 21 * i + 9 * Math.sin(x / 24 + i));
      ctx.stroke();
    }
  } else instrument(ctx, sketch);
}
function diagram(kind: Exclude<Example, "harbor" | "bellwater">) {
  const ctx = canvas(1280, 720);
  const sketch = kind === "sketch";
  const bg = ctx.createRadialGradient(520, 305, 60, 650, 415, 800);
  bg.addColorStop(0, sketch ? "#fffae9" : "#1c5655");
  bg.addColorStop(1, sketch ? "#e1ddc8" : "#071e28");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = sketch ? "#47716e45" : "#f5eac765";
  for (let x = 0; x < 1280; x += 22) for (let y = 0; y < 720; y += 22) ctx.fillRect(x, y, 1.3, 1.3);
  ctx.strokeStyle = sketch ? "#546d6b" : "#d19e62";
  ctx.strokeRect(25, 25, 1230, 670);
  ctx.fillStyle = sketch ? "#284f55" : "#f7ddac";
  ctx.font = "20px monospace";
  ctx.fillText(
    {
      wheel: "I    WATER → ROTATION",
      gears: "II   24 : 12",
      orrery: "III  PLANETARY MOTION",
      sketch: "IV   STUDY IN INK",
    }[kind],
    53,
    71,
  );
  illustrate(ctx, kind, sketch);
  return ctx.canvas.toDataURL();
}
const titles = {
  bellwater: "Bellwater",
  harbor: "Port of Tides",
  wheel: "From water to motion",
  gears: "Why the small gear spins twice",
  orrery: "A solar system in brass",
  sketch: "Sketch for an orrery",
};
export function examplePage(example: Example, city: string): Addition {
  const item = subjects[example][0]!;
  return {
    image: example === "harbor" || example === "bellwater" ? city : diagram(example),
    example,
    title: titles[example],
    intent: "start",
    subject: item.name,
    marker: item.name,
    rect: item.rect,
    note: item.note,
  };
}
