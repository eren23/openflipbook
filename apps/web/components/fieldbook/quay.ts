import { makeBook } from "./book";
import { initialTrack } from "./camera/track";
import { canvas } from "./images";
import { localPage } from "./workflow";

type Brush = CanvasRenderingContext2D;
const tiles = ["#c5623f", "#47777e", "#d78048", "#a34934", "#505d78"];

function rect(c: Brush, color: string, x: number, y: number, w: number, h: number) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

function dot(c: Brush, color: string, x: number, y: number, r: number) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function face(c: Brush, color: string, ...points: number[]) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i]!, points[i + 1]!);
  c.closePath();
  c.fill();
}

function roof(c: Brush, x: number, y: number, w: number, h: number, index: number) {
  c.save();
  c.translate(x, y);
  rect(c, "#67401b44", 4, 6, w + 4, h + 4);
  rect(c, "#ffefcc", -2, -2, w + 4, h + 4);
  rect(c, "#664839", -1, -1, w + 2, h + 2);
  rect(c, tiles[index % tiles.length]!, 0, 0, w, h);
  const mid = h / 2,
    step = Math.min(w / 2, h * 0.38);
  face(c, "#ffe5a633", 0, 0, w, 0, w - step, mid, step, mid);
  face(c, "#401a2440", 0, h, w, h, w - step, mid, step, mid);
  face(c, "#401a2425", w, h, w, 0, w - step, mid);
  for (let a = 2; a < h; a += 3) rect(c, "#46211723", 1, a, w - 2, 0.65);
  rect(c, "#391c2766", step, mid, w - 2 * step, 1.3);
  rect(c, "#ffd69999", step, mid - 0.8, w - 2 * step, 0.8);
  rect(c, "#48282b66", w - 8, h - 8, 6, 6);
  rect(c, "#fff0c1", w - 10, h - 10, 5, 5);
  rect(c, "#7c422e", w - 9, h - 9, 3, 3);
  c.restore();
}

function town(c: Brush) {
  // Paint only the plan. The camera editor reads the same raster as it does for an upload.
  const roofs = [
    [23, 23, 85, 56],
    [122, 23, 53, 56],
    [213, 23, 99, 48],
    [325, 17, 70, 69],
    [410, 25, 55, 52],
    [23, 94, 58, 43],
    [94, 94, 81, 43],
    [209, 99, 53, 38],
    [278, 99, 44, 38],
    [398, 100, 66, 37],
    [23, 183, 68, 72],
    [106, 183, 69, 34],
    [106, 230, 69, 36],
    [210, 180, 51, 78],
    [275, 180, 49, 78],
    [397, 184, 68, 41],
    [398, 237, 67, 46],
    [23, 305, 89, 44],
    [129, 305, 52, 44],
    [221, 305, 107, 44],
    [397, 305, 68, 44],
    [570, 25, 55, 55],
    [640, 25, 56, 55],
    [572, 101, 123, 36],
    [571, 193, 52, 67],
    [640, 193, 55, 67],
    [571, 305, 123, 44],
  ] as const;
  roofs.forEach(([x, y, w, h], i) => roof(c, x, y, w, h, (i * 7 + Math.floor(i / 4)) % 5));
}

function water(c: Brush) {
  rect(c, "#77b9b8", 0, 0, 720, 480);
  for (let i = 0; i < 3800; i++) {
    const x = (i * 109) % 721,
      y = (i * 127 + Math.sin(i) * 17) % 480;
    rect(c, i % 3 ? "#ebffe733" : "#1d546529", x, y, 4 + (i % 13), 0.9);
  }
  for (const [x, w] of [
    [0, 490],
    [551, 169],
  ] as const) {
    rect(c, "#12506155", x - 3, 0, w + 9, 390);
    rect(c, "#af835f", x - 1, 0, w + 2, 384);
    rect(c, "#f6dfb4", x, 0, w, 380);
  }
  for (const x of [51, 182, 405, 645]) {
    rect(c, "#82563d", x, 381, 16, 63);
    for (let i = 0; i < 12; i++) rect(c, "#d1a26d", x + 1, 382 + i * 5, 14, 4);
    for (const dx of [-16, 31]) {
      const cy = dx < 0 ? 411 : 425;
      face(
        c,
        "#315064",
        x + dx - 9,
        cy - 15,
        x + dx + 9,
        cy - 15,
        x + dx + 8,
        cy + 9,
        x + dx,
        cy + 21,
        x + dx - 8,
        cy + 9,
      );
      face(
        c,
        "#fff4d2",
        x + dx - 7,
        cy - 14,
        x + dx + 7,
        cy - 14,
        x + dx + 6,
        cy + 9,
        x + dx,
        cy + 18,
        x + dx - 6,
        cy + 9,
      );
      rect(c, "#b45937", x + dx - 5, cy - 9, 10, 14);
    }
  }
}

function streets(c: Brush) {
  for (const x of [192, 360]) rect(c, "#dabd93", x - 15, 0, 30, 380);
  for (const y of [159, 286]) rect(c, "#dabd93", 0, y - 12, 720, 24);
  for (const y of [159, 286]) {
    rect(c, "#957451", 486, y - 13, 69, 26);
    rect(c, "#dec398", 486, y - 11, 69, 22);
    for (let i = 0; i < 13; i++) rect(c, "#85684969", 489 + i * 5, y - 10, 0.8, 21);
  }
  for (let i = 0; i < 4400; i++) {
    const x = (i * 151) % 720;
    if (x > 490 && x < 551) continue;
    rect(c, i % 2 ? "#fff6dd4d" : "#7f502421", x, (i * 107 + Math.sin(i) * 5) % 380, 2 + (i % 4), 1);
  }
}

function treesAndFountains(c: Brush) {
  for (let i = 0; i < 9; i++) {
    const y = 26 + i * 40;
    for (const x of [478, 562, 11, 708]) {
      dot(c, "#69482738", x + 3, y + 3, 8.5);
      dot(c, "#48634a", x, y, 8);
      dot(c, "#7e964f", x - 1, y - 1, 6.5);
      dot(c, "#afba61", x - 3, y - 3, 3);
    }
  }
  for (const x of [192, 360]) {
    dot(c, "#f6dfb4", x, 159, 21);
    dot(c, "#bb8e60", x, 159, 16);
    dot(c, "#fff5cd", x, 159, 14);
    dot(c, "#67abad", x, 159, 11);
    dot(c, "#ffedbf", x, 159, 4);
  }
}

export function quayBook() {
  const c = canvas(1440, 960);
  c.scale(2, 2);
  water(c);
  streets(c);
  treesAndFountains(c);
  town(c);
  c.fillStyle = "#154d55";
  c.font = "bold 14px Georgia, serif";
  c.textAlign = "center";
  c.fillText("S A F F R O N   Q U A Y", 302, 463);
  return makeBook({
    ...localPage(c.canvas.toDataURL(), "Saffron Quay"),
    tracks: { layout: initialTrack("layout") },
    note: "Open the 3D layout. Check the roof outlines, then add the buildings. Try Eye level to look along the main street.",
  });
}
