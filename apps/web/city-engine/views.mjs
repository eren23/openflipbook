// Views for a painter, and painted views (plates) that come back to the walls. The app around the page asks for them. No drawing here.
export const SIZE = { w: 1344, h: 768 }; // one size for all plates: they lie in one texture

const NAME = /^view-[a-z0-9-]{1,35}$/; // it is a file name too, and no other file of a city begins like this
const real = (l, n) => Array.isArray(l) && l.length === n && l.every(Number.isFinite);

/** What the app around this page asks for, or null. Only the parent window counts, and only from this site. */
export function asked({ source, origin, data }, me = window) {
  const app = me.parent !== me && source === me.parent && origin === me.location.origin;
  return app && data?.type === "app" ? data : null;
}

/** The camera of a painted view, without anything else. */
export function plate(p) {
  const { id, at, yaw, pitch, fov, w, h } = p ?? {},
    good = NAME.test(id) && real(at, 3) && real([yaw, pitch, fov], 3) && fov > 5 && fov < 150 && w === SIZE.w && h === SIZE.h;
  if (!good) throw Error("This painted view cannot hang here.");
  return { id, at, yaw, pitch, fov, w, h };
}

/** What stands at a point. 255: wall or ground. 32: the same behind somebody who moves. 96: crystals that you can see through. 64: only sky or water. 0: somebody who moves before them */
const mark = (solid, moves) => (solid > 0.5 ? (moves ? 32 : 255) : moves ? 0 : solid > 0.1 ? 96 : 64);

/** The picture with numbers. Red and green: 1 / distance as a half float. Blue: what stands there. bare: walls and ground alone, all: with people and leaves (paint.see) */
export function pack(bare, all, half) {
  const out = new Uint8ClampedArray(half.length * 4),
    differs = (i) => Math.abs(all.coated[i] - bare.coated[i]) > 5;
  for (let i = 0; i < half.length; i++) {
    const k = i * 4;
    out[k] = half[i] >> 8;
    out[k + 1] = half[i] & 255;
    out[k + 2] = mark(bare.data[k + 3], differs(k) || differs(k + 1) || differs(k + 2));
    out[k + 3] = 255;
  }
  return out;
}

/** A painted picture and its picture with numbers -> the paint, where blue says how much of it counts, and the distances */
export function unpack(rgba, more) {
  const dist = new Uint16Array(rgba.length / 4);
  for (let i = 0; i < dist.length; i++) {
    rgba[i * 4 + 3] = more[i * 4 + 2];
    dist[i] = more[i * 4] * 256 + more[i * 4 + 1];
  }
  return { rgba, dist };
}

/** All that a painter needs of a view. png: makes a picture out of points */
export const view = (camera, { bare, all, half, shows }, png) => ({
  ...camera,
  shows,
  full: png(all.coated),
  bare: png(bare.coated),
  depth: png(pack(bare, all, half)),
});

/** How much of a picture of this width shows a thing, and the box around it (left, top, right, bottom), as shares */
export function part(on, w) {
  const h = on.length / w,
    box = [w, h, 0, 0];
  let n = 0;
  on.forEach((o, i) => {
    if (!o) return;
    const x = i % w,
      y = Math.floor(i / w);
    n++;
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  });
  const share = (v, of) => +(v / of).toFixed(4);
  return { share: share(n, on.length), box: n ? box.map((v, i) => share(v, i % 2 ? h : w)) : [0, 0, 0, 0] };
}
