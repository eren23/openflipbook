import * as T from "three";

export const TAU = Math.PI * 2;

export function randomSeed(seed: number) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function paint(draw: (ctx: CanvasRenderingContext2D) => void, width = 512) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = 512;
  draw(canvas.getContext("2d")!);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function repeat(texture: T.Texture, n: number) {
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(n, n);
  return texture;
}

function border(c: CanvasRenderingContext2D, color: string, r: number, width: number) {
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function star(c: CanvasRenderingContext2D, count: number, r: number, inner: number, color: string) {
  c.beginPath();
  for (let i = 0; i < count * 2; i++) {
    const radius = i % 2 ? inner : r;
    c.lineTo(Math.cos(i * Math.PI / count) * radius, Math.sin(i * Math.PI / count) * radius);
  }
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

export function tiles() {
  return repeat(paint(c => {
    c.fillStyle = "#ba9464";
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4; i++) {
      c.save();
      c.translate(i % 2 * 256 + 128, Math.floor(i / 2) * 256 + 128);
      c.fillStyle = "#f4e3bf";
      c.fillRect(-125, -125, 250, 250);
      c.rotate(Math.PI / 4);
      star(c, 4, 176, 54, "#398781");
      star(c, 4, 136, 36, "#f5dfa4");
      star(c, 8, 84, 37, "#155561");
      star(c, 8, 58, 24, "#d8874b");
      border(c, "#fff5d5", 12, 12);
      c.restore();
    }
  }), 14);
}

export function compass() {
  return paint(c => {
    c.translate(256, 256);
    c.fillStyle = "#174455";
    c.fillRect(-256, -256, 512, 512);
    border(c, "#cc7944", 246, 18);
    border(c, "#fbd99d", 234, 5);
    border(c, "#caad79", 198, 3);
    for (let i = 0; i < 96; i++) {
      c.rotate(TAU / 96);
      c.fillStyle = i % 6 ? "#d5994c" : "#ffebb6";
      c.fillRect(-2, 205, 4, i % 6 ? 10 : 21);
    }
    star(c, 16, 197, 98, "#e1af65");
    star(c, 16, 176, 87, "#327876");
    star(c, 8, 188, 74, "#fbe1a5");
  });
}

export function dial() {
  return paint(c => {
    const gradient = c.createLinearGradient(0, 0, 0, 512);
    ["#a6511f", "#ffd379", "#bf7927", "#ffe29e", "#c27328"].forEach((color, i) => gradient.addColorStop(i / 4, color));
    c.fillStyle = gradient;
    c.fillRect(0, 0, 2048, 512);
    c.fillStyle = "#5b361c";
    c.font = "bold 84px Georgia, serif";
    c.textAlign = "center";
    for (let i = 0; i < 12; i++) {
      c.fillText(["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"][i]!, (i + 0.5) * 2048 / 12, 292);
    }
    for (let i = 0; i < 120; i++) {
      const h = i % 5 ? 43 : 85;
      c.fillRect(i * 2048 / 120, 33, 5, h);
      c.fillRect(i * 2048 / 120, 479 - h, 5, h);
    }
  }, 2048);
}

export function sky() {
  return paint(c => {
    const fill = c.createLinearGradient(0, 0, 0, 512);
    fill.addColorStop(0, "#367aab");
    fill.addColorStop(0.35, "#81cfdf");
    fill.addColorStop(0.51, "#fff1bd");
    fill.addColorStop(1, "#7caea1");
    c.fillStyle = fill;
    c.fillRect(0, 0, 512, 512);
  });
}

export function sea() {
  return repeat(paint(c => {
    const rand = randomSeed(77);
    c.fillStyle = "#258b9c";
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 1100; i++) {
      c.fillStyle = rand() > 0.8 ? "#faffea80" : "#7abfa46e";
      c.fillRect(rand() * 512, rand() * 512, 8 + rand() * 65, 1 + rand() * 6);
    }
  }), 32);
}
