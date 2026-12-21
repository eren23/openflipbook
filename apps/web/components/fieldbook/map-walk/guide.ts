import { canvas, decode, download } from "../images";
import { focus, plan, region, type Camera, type Source } from "./route";

type Surface = CanvasRenderingContext2D;
type Box = ReturnType<typeof region>;
type Stop = ReturnType<typeof plan>["shots"][number];
const ink = "#10212a",
  gold = "#ffc96a",
  paper = "#fff3da";

function frame(ctx: Surface, map: HTMLImageElement, box: Box, x: number) {
  const scale = Math.min(780 / box.width, 620 / box.height);
  const width = box.width * scale,
    height = box.height * scale;
  const left = x + (780 - width) / 2,
    top = 178 + (620 - height) / 2;
  ctx.save();
  ctx.translate(left, top);
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.drawImage(map, box.left, box.top, box.width, box.height, 0, 0, width, height);
  return box.positions.map((p) => ({ x: p.x * width, y: p.y * height }));
}

function mark(ctx: Surface, x: number, y: number, label: string, selected: boolean) {
  ctx.beginPath();
  ctx.arc(x, y, selected ? 19 : 15, 0, Math.PI * 2);
  ctx.fillStyle = selected ? "#b73a13" : "#07575d";
  ctx.fill();
  ctx.strokeStyle = paper;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "white";
  ctx.font = "bold 19px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x, y);
}

function aim(ctx: Surface, shot: Stop, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(((shot.look_degrees - 90) * Math.PI) / 180);
  const half = (shot.angle * Math.PI) / 360;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 100, -half, half);
  ctx.closePath();
  ctx.fillStyle = "#ffb3208c";
  ctx.fill();
  ctx.moveTo(0, 0);
  ctx.lineTo(99, 0);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = gold;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function detail(ctx: Surface, points: Box["positions"], shot: Stop) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  ctx.lineWidth = 9;
  ctx.strokeStyle = paper;
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#07575d";
  ctx.stroke();
  points.forEach((p, i) => {
    if (i + 1 !== shot.position) mark(ctx, p.x, p.y, String(i + 1), false);
  });
  const at = points[shot.position - 1]!;
  aim(ctx, shot, at.x, at.y);
  mark(ctx, at.x, at.y, String(shot.position), true);
}

export async function saveGuide(source: Source, cameras: Camera[], index: number) {
  const { shots } = plan(source, cameras, []);
  const shot = shots[index]!;
  const map = await decode(source.image);
  const ctx = canvas(1680, 980);
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 1680, 980);
  ctx.fillStyle = paper;
  ctx.font = "48px Georgia, serif";
  ctx.fillText("Camera " + shot.position + " of " + shots.length, 44, 72);
  ctx.font = "26px sans-serif";
  ctx.fillStyle = gold;
  ctx.fillText("Original map", 44, 148);
  ctx.fillText("Route and viewing direction", 856, 148);
  const points = cameras.map((c) => c.point);
  const all = frame(ctx, map, region(source, points, 1, shot.point), 44);
  const at = all[index]!;
  mark(ctx, at.x, at.y, String(shot.position), true);
  ctx.restore();
  const fit = focus(source, points);
  detail(ctx, frame(ctx, map, region(source, points, fit.zoom, fit.center), 856), shot);
  ctx.restore();
  ctx.fillStyle = paper;
  const x = Math.round(source.width * shot.point.x),
    y = Math.round(source.height * shot.point.y);
  const heading = (Math.round(shot.look_degrees * 10) / 10) % 360;
  ctx.fillText(
    shot.height +
      " view   ·   " +
      shot.angle +
      "° frame   ·   Map point (" +
      x +
      ", " +
      y +
      ")   ·   Look " +
      heading +
      "° clockwise from the top of the map",
    44,
    864,
  );
  ctx.fillStyle = "#b5cbd6";
  const cue = index
    ? "Use the approved view from camera " + index + " as the previous picture."
    : "Check the starting view against the original map.";
  ctx.fillText(cue + " The map gives directions only. Omit the markers and labels.", 44, 926, 1592);
  const file = await new Promise<Blob | null>((done) => ctx.canvas.toBlob(done, "image/png"));
  if (!file) throw Error("Save the camera guide again.");
  download(file, "guide-" + source.sha256.slice(0, 10) + "-" + shot.position + ".png");
}
