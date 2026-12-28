"""The angle under which the painter sees each building, from the 3D models of the landmarks.

Each model is turned and tilted until it covers its cut-out: that gives the angle of the view at this place, and all together give the tilt
of the camera. The field of view comes later, when the models stand at their places (stand.py).
Writes camera.json.
"""

import json
import math
from collections.abc import Sequence
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd
from scipy.optimize import least_squares, minimize

from city.body import trim
from city.fit import load, workers

SERVICES = ("sam", "trellis", "tripo", "meshy")
USUAL = 19.0  # degrees: the field of view of such pictures, when nothing tells it


def points(path: str, most: int = 60000) -> tuple[np.ndarray, np.ndarray]:
    """Corners and middles of the triangles of a model with their colors, in the middle of its foot."""
    v, f, col = load(path)
    p, c = np.concatenate([v, v[f].mean(1)]), np.concatenate([col, col[f].mean(1)])
    if len(p) > most:
        pick = np.random.default_rng(1).choice(len(p), most, replace=False)
        p, c = p[pick], c[pick]
    lo, hi = p.min(0), p.max(0)
    return p - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], c


def target(cut: Image.Image, side: int) -> tuple[np.ndarray, np.ndarray]:
    """The cut-out in a small size: colors and outline."""
    k = side / max(cut.size)
    a = np.asarray(
        cut.resize(
            (max(8, round(cut.width * k)), max(8, round(cut.height * k))), Image.Resampling.LANCZOS
        )
    ).astype(float)
    return a[..., :3], a[..., 3] > 127


def view(p: np.ndarray, turn: float, tilt: float) -> tuple:
    """Parallel view of the points: right, up, and nearness."""
    c, s, ct, st = math.cos(turn), math.sin(turn), math.cos(tilt), math.sin(tilt)
    x, z = p[:, 0] * c + p[:, 2] * s, -p[:, 0] * s + p[:, 2] * c
    return x, p[:, 1] * ct - z * st, p[:, 1] * st + z * ct


def picture(p: np.ndarray, col: np.ndarray, q: Sequence[float], shape: tuple) -> tuple:
    """The model as a small picture. q: turn, tilt, size, column and row of its middle."""
    x, y, near = view(p, q[0], q[1])
    u = (x - (x.min() + x.max()) / 2) * q[2] + q[3]
    v = -(y - (y.min() + y.max()) / 2) * q[2] + q[4]
    i, j = v.astype(int), u.astype(int)
    ok = (u >= 0) & (v >= 0) & (i < shape[0]) & (j < shape[1])
    o = np.argsort(near[ok])
    at = (i[ok] * shape[1] + j[ok])[o]
    im = np.full((shape[0] * shape[1], 3), np.nan)
    im[at] = col[ok][o]
    im = im.reshape(*shape, 3)
    m = ~np.isnan(im[..., 0])
    full = nd.binary_closing(np.pad(m, 3), iterations=3)[3:-3, 3:-3]
    hole = full & ~m
    if hole.any():
        im = im[tuple(nd.distance_transform_edt(~m, return_distances=False, return_indices=True))]
    return im, full, 1 - ok.mean()


def compare(
    im: np.ndarray, m: np.ndarray, out: float, ref: np.ndarray, want: np.ndarray
) -> tuple[float, float, float]:
    """0 for the same outline and the same pattern of colors."""
    both, all_ = m & want, m | want
    if both.sum() < 30:
        return 3.0, 0.0, 0.0
    iou = both.sum() / all_.sum()

    def soft(a):
        return nd.gaussian_filter(a, (1.0, 1.0, 0))

    a, b = soft(np.nan_to_num(im))[both], soft(ref)[both]
    a, b = a - a.mean(0), b - b.mean(0)
    c = float((a * b).sum() / math.sqrt((a * a).sum() * (b * b).sum() + 1e-9))
    return (1 - iou) + 0.6 * (1 - c) + out, float(iou), c


def local(job: dict) -> dict:
    """Turn and tilt of one model at the place of its cut-out, with the quality of the match."""
    p, col = points(job["model"])
    cut = Image.open(job["cut"])
    ref, want = target(cut, 90)
    ys, xs = np.nonzero(want)
    mid = ((xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2)

    def start(turn, tilt):
        x, y, _ = view(p, turn, tilt)
        return [
            turn,
            tilt,
            math.sqrt((np.ptp(xs) + 1) * (np.ptp(ys) + 1) / (np.ptp(x) * np.ptp(y))),
            *mid,
        ]

    few = np.random.default_rng(2).choice(len(p), min(len(p), 14000), replace=False)
    tries = []
    for tilt in np.radians((25, 35, 45, 55)):
        for turn in np.radians(np.arange(0, 360, 12)):
            q = start(turn, tilt)
            tries.append((compare(*picture(p[few], col[few], q, want.shape), ref, want)[0], q))
    tries.sort(key=lambda t: t[0])
    ref, want = target(cut, 150)
    k, best = 150 / 90, None
    for _, q in tries[:3]:
        q = np.array([q[0], q[1], q[2] * k, q[3] * k, q[4] * k])
        step = np.array([0.12, 0.1, q[2] * 0.05, 3, 3])
        s = minimize(
            lambda d, q=q, step=step: (
                compare(*picture(p, col, q + d * step, want.shape), ref, want)[0]
                if 0.2 < (q + d * step)[1] < 1.4
                else 3.0
            ),
            np.zeros(5),
            method="Nelder-Mead",
            options={"maxfev": 170, "initial_simplex": np.vstack([np.zeros(5), np.eye(5)])},
        )
        if best is None or s.fun < best[0]:
            best = (float(s.fun), q + s.x * step)
    _, iou, c = compare(*picture(p, col, best[1], want.shape), ref, want)
    return {
        "i": job["i"],
        "service": job["service"],
        "turn": math.degrees(best[1][0]) % 360,
        "tilt": math.degrees(best[1][1]),
        "loss": best[0],
        "same": iou,
        "colors": c,
    }


def tilt(size: tuple[int, int], looks: list, fov: float) -> float:
    """The tilt of the camera that gives each building the angle under which it is painted. looks: (row, angle there, trust)."""
    row, angle, trust = np.array(looks, float).T
    f = size[1] / 2 / math.tan(math.radians(fov) / 2)
    want = angle - np.degrees(np.arctan((row - size[1] / 2) / f))
    q = least_squares(lambda t: (t - want) / 4 * trust, np.median(want), loss="soft_l1")
    return float(np.clip(q.x[0], 12, 85))


def rock(i: int, plan: list, things: dict) -> bool:
    """Is this thing a hill, or does it stand on one that belongs to its body?"""
    return any(plan[k]["kind"] == "hill" for k in (i, *things[str(i)].get("with", ())))


def like(i: int, own: dict, plan: list, things: dict) -> int | None:
    """A thing of the same kind that has a model: an equal one, like four statues. For a rock in the sea the one with the most similar outline."""
    same = [
        k for k in own if (plan[k]["kind"], plan[k]["look"]) == (plan[i]["kind"], plan[i]["look"])
    ]

    def long(k):
        x0, y0, x1, y1 = things[str(k)]["box"]
        return math.log((x1 - x0) / (y1 - y0))

    hills = sorted(
        (k for k in own if plan[k]["kind"] == plan[i]["kind"] == "hill"),
        key=lambda k: abs(long(k) - long(i)),
    )
    return (same or hills or [None])[0]


def _cleaned(folder: Path, i: str, service: str, plan: list, things: dict) -> str | None:
    """The model that one service made for one thing, without its plate of ground. A rock keeps it."""
    got = sorted((folder / "orders" / f"3d-{service}-{i}").glob("*.glb"))
    if not got:
        return None
    clean = folder / "bodies" / f"{service}-{i}.glb"
    if not clean.exists():
        clean.parent.mkdir(exist_ok=True)
        if rock(int(i), plan, things):
            clean.write_bytes(got[0].read_bytes())
        else:
            print(
                clean.name,
                f"without its plate of ground: {trim(got[0].read_bytes(), clean):.0%} of the triangles",
            )
    return str(clean)


def models(folder: Path) -> list[dict]:
    """All 3D models that were made for things of the plan."""
    plan, things = (
        json.loads((folder / "plan.json").read_text())["things"],
        json.loads((folder / "things.json").read_text()),
    )
    own = {}
    for f in sorted((folder / "cut").glob("*.png")):
        for s in SERVICES:
            if m := _cleaned(folder, f.stem, s, plan, things):
                own.setdefault(int(f.stem), []).append((s, m))
    out = []
    for f in sorted((folder / "cut").glob("*.png"), key=lambda f: int(f.stem)):
        i = int(f.stem)
        out += [
            {"i": i, "service": s, "model": m, "cut": str(f)}
            for s, m in own.get(i) or own.get(like(i, own, plan, things), [])
        ]
    return out


def rounds(circles: list, size: tuple[int, int]) -> list[tuple]:
    """For a place without a large building: a round thing that lies flat looks like an ellipse, and its shape tells the angle of the view."""
    out = []
    for c in circles:
        x0, y0, x1, y1 = (v / 1000 * s for v, s in zip(c["box"], (*size, *size), strict=True))
        if x1 - x0 > 0.02 * size[0] and 0.25 < (y1 - y0) / (x1 - x0) < 0.95:
            out.append(((y0 + y1) / 2, math.degrees(math.asin((y1 - y0) / (x1 - x0))), 0.3))
    return out or [(size[1] / 2, 42.0, 0.3)]


def angles(size: tuple[int, int], got: list, plan: dict, things: dict) -> list[tuple]:
    """Row, angle of the view there, and trust for each building. A large picture of a building says more than a small one."""
    kinds = [t["kind"] for t in plan["things"]]
    good = [g for g in got if g["loss"] < 0.9]
    good = [g for g in good if kinds[g["i"]] != "hill"] or good  # a bare rock has no clear height
    box = {g["i"]: things[str(g["i"])]["box"] for g in good}
    usual = np.median([b[2] - b[0] for b in box.values()]) if good else 1
    return [
        (
            (box[g["i"]][1] + box[g["i"]][3]) / 4,
            g["tilt"],
            max(0.0, 1.4 - g["loss"]) ** 2 * math.sqrt((box[g["i"]][2] - box[g["i"]][0]) / usual),
        )
        for g in good
    ] or rounds(plan["circles"], size)


def camera(folder: Path) -> dict:
    plan, things = (json.loads((folder / f"{n}.json").read_text()) for n in ("plan", "things"))
    size = Image.open(folder / "city.png").size
    with workers() as pool:
        got = list(pool.map(local, models(folder)))
    for g in sorted(got, key=lambda g: (g["i"], g["loss"])):
        print(
            f"{g['i']:3d} {plan['things'][g['i']]['name'][:20]:20s} {g['service']:8s} turn {g['turn']:5.0f} tilt {g['tilt']:4.1f} "
            f"same outline {g['same']:.2f} colors {g['colors']:.2f} loss {g['loss']:.2f}"
        )
    looks = angles(size, got, plan, things)
    out = {
        "tilt": round(tilt(size, looks, USUAL), 2),
        "fov": USUAL,
        "width": size[0],
        "height": size[1],
    }
    data = {"camera": out, "angles": looks, "looks": got}
    (folder / "camera.json").write_text(json.dumps(data, indent=1))
    return out
