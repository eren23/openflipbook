"""Puts each 3D model where the painting shows its building, as large and turned as it is painted. Of two models the one that fits better stays.

camera.json, plan.json, things.json -> camera.json (with the distance), marks.json, marks.jpg
"""

import json
import math
from collections.abc import Callable, Sequence
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.optimize import minimize

from city.eye import USUAL, compare, models, tilt
from city.fit import Camera, draw, load, place, workers
from city.masks import K
from city.sizes import outlines

VIEWS = (4, 6, 8, 11, 14, 17, 20, 23, 26, 30, 34, 38, 44)  # degrees
HOUSE = 10.2  # metres: how wide a usual house of 9 x 7 m looks, when it is turned by chance


def distance(boxes: list, camera: dict, part: float = 0.12) -> float:
    """How far the painter stands away, so that the usual house has its usual size. boxes: houses in pixels of the painting.
    A box of a model often shows a group of houses, and none is much too small: the smallest tenth are the single houses. Of exact outlines the middle one counts (part = 0.5)."""
    cam = Camera(**camera, distance=1.0)
    size = [
        (x1 - x0) * cam.see(cam.ground(np.array([(x0 + x1) / 2]), np.array([y1])))[0, 2]
        for x0, _, x1, y1 in boxes
    ]
    return round(HOUSE * cam.f / float(np.quantile(size, part)), 1) if size else 900.0


def seen_houses(folder: Path, plan: dict, camera: dict) -> list:
    """All single houses that a model found: in the whole picture and in its dense pieces."""
    s = np.array([camera["width"], camera["height"]] * 2) / 1000
    more = folder / "houses-seen.json"
    return [(np.array(b) * s).tolist() for b in plan["houses"]] + (
        json.loads(more.read_text()) if more.exists() else []
    )


def raw(path: str, most: int = 70000) -> tuple[np.ndarray, np.ndarray]:
    v, f, col = load(path)
    p, c = np.concatenate([v, v[f].mean(1)]), np.concatenate([col, col[f].mean(1)])
    pick = np.random.default_rng(1).choice(len(p), min(most, len(p)), replace=False)
    return p[pick], c[pick]


def sides(m: np.ndarray) -> list:
    """The box around a shape, as parts of the picture. The outermost 2% on each side do not count: that is a sign on a pole or a flag."""
    y, x = np.nonzero(m)
    return (
        np.quantile(x, (0.02, 0.98)).tolist() + np.quantile(y, (0.02, 0.98)).tolist()
        if len(x)
        else [0, 0, 0, 0]
    )


def first(
    cam: Camera, p: np.ndarray, turn: float, wide: list, k: float, want: np.ndarray
) -> np.ndarray:
    """Place, size and height that give the same box as the cut-out, for a turn that is known."""
    u0, u1, v0, v1 = sides(want)

    def ground(x, y):
        return cam.ground(np.array([x / k + wide[0]]), np.array([y / k + wide[1]]))[0]

    g = ground((u0 + u1) / 2, v1 - 0.25 * (v1 - v0))
    q = np.array(
        [
            g[0],
            g[2],
            turn,
            (u1 - u0) / k / cam.f * np.linalg.norm(g - cam.at) / np.ptp(p[:, [0, 2]], 0).max(),
            1.0,
            0.0,
        ]
    )
    for _ in range(8):
        a, b, c, d = sides(draw(cam, place(p, q), p, wide, k)[1])
        if b <= a or d <= c:
            break
        q[3] *= (u1 - u0) / (b - a)
        move = ground((u0 + u1) / 2, v1) - ground((a + b) / 2, d)
        q[0], q[1] = q[0] + move[0], q[1] + move[2]
        high = (
            np.ptp(p[:, 1]) * q[3] * q[4] * cam.f / np.linalg.norm(g - cam.at) * cam.axes[1, 1] * k
        )  # how much of the painted height comes from the height of the model
        q[4] = float(np.clip(q[4] * (1 + ((v1 - v0) - (d - c)) / high), 0.7, 1.5))
    return q


class Look:
    """One model and its cut-out, as the painter's camera sees them. side: pixels of the small pictures that are compared."""

    def __init__(self, job: dict, side: int = 170, most: int = 70000):
        self.cam = Camera(**job["camera"])
        self.p, self.col = job["points"] if "points" in job else raw(job["model"], most)
        box = [v / K for v in job["box"]]
        pad = 0.12 * max(box[2] - box[0], box[3] - box[1])
        self.wide = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad]
        w, h = self.wide[2] - self.wide[0], self.wide[3] - self.wide[1]
        self.k = k = side / max(w, h)
        whole = Image.new("RGBA", (int(w * k), int(h * k)))
        cut = Image.open(job["cut"]).resize(
            (max(1, round((box[2] - box[0]) * k)), max(1, round((box[3] - box[1]) * k))),
            Image.Resampling.LANCZOS,
        )
        whole.paste(cut, (round(pad * k), round(pad * k)))
        a = np.asarray(whole).astype(float)
        self.ref, self.want = a[..., :3], a[..., 3] > 127
        self.box = sides(self.want)

    def drawn(self, q: Sequence[float]) -> tuple:
        return draw(self.cam, place(self.p, q), self.col, self.wide, self.k)

    def loss(self, q: Sequence[float]) -> float:
        if q[3] <= 0 or not 0.55 < q[4] < 1.8:
            return 9.0
        im, m, out = self.drawn(q)
        return (
            compare(im, m, out, self.ref, self.want)[0]
            + 0.5 * math.log(q[4]) ** 2
            + 1.5 * float(np.abs(np.subtract(sides(m), self.box)).sum()) / max(m.shape)
        )  # a thin tower hardly counts in the outline, but its top must be where it is painted

    def first(self, turn: float) -> np.ndarray:
        return first(self.cam, self.p, turn, self.wide, self.k, self.want)


def quick(job: dict) -> float:
    """How badly the model covers its cut-out through this camera, without a search for the best place."""
    look = Look(job, 110, 20000)
    return min(look.loss(look.first(job["turn"] + d)) for d in (-8, 0, 8))


def search(look: Look, q: np.ndarray, evals: int) -> tuple[float, np.ndarray]:
    """The best place, turn, size and height near a first guess, with its loss."""
    step = np.array([3, 3, 7, q[3] * 0.05, 0.08])
    s = minimize(
        lambda d: look.loss(np.append(q[:5] + d * step, 0)),
        np.zeros(5),
        method="Nelder-Mead",
        options={"maxfev": evals, "initial_simplex": np.vstack([np.zeros(5), np.eye(5)])},
    )
    return float(s.fun), np.append(q[:5] + s.x * step, 0)


def closer(job: dict) -> float:
    """The same after a short search. A quick look alone has so much noise that a few changed pixels move the lens by three degrees."""
    look = Look(job, 110, 20000)
    return search(look, min((look.first(job["turn"] + d) for d in (-8, 0, 8)), key=look.loss), 60)[
        0
    ]


def lowest(x: Sequence[float], y: Sequence[float]) -> float:
    """The bottom of the curve through noisy values. The lowest value alone jumps from one try to the next one when a few pixels change."""
    u = np.log(x)
    a, b, _ = np.polyfit(u - u.mean(), y, 2)
    best = u.mean() - b / (2 * a) if a > 0 else u[int(np.argmin(y))]
    return float(np.exp(np.clip(best, u.min(), u.max())))


def lens(data: dict, jobs: list) -> dict:
    """The field of view with which all models together cover their outlines best: with a wrong one the towers at the sides lean too much or too little."""
    size = data["camera"]["width"], data["camera"]["height"]
    n = int(np.argmin(misfits(data, jobs, VIEWS, quick)))
    near = np.geomspace(VIEWS[max(n - 1, 0)], VIEWS[min(n + 1, len(VIEWS) - 1)], 9).tolist()
    fov = round(lowest(near, misfits(data, jobs, near, closer)), 1)
    return {**data["camera"], "fov": fov, "tilt": round(tilt(size, data["angles"], fov), 2)}


def misfits(data: dict, jobs: list, views: Sequence[float], look: Callable) -> list[float]:
    """For each field of view the sum over the landmarks. The better model of a landmark counts."""
    size = data["camera"]["width"], data["camera"]["height"]
    tries = [{**data["camera"], "fov": v, "tilt": tilt(size, data["angles"], v)} for v in views]
    with workers() as pool:
        got = pool.map(look, [{**j, "camera": c} for c in tries for j in jobs], chunksize=2)
    sums = []
    for c in tries:
        best: dict[int, float] = {}
        for j in jobs:
            best[j["i"]] = min(best.get(j["i"], 1.2), next(got))
        sums.append(sum(best.values()) + 0.05 * math.log(c["fov"] / USUAL) ** 2)
    print(
        "misfit by field of view:",
        ", ".join(f"{c['fov']:.3g} {s:.2f}" for c, s in zip(tries, sums, strict=True)),
    )
    return sums


def settle(job: dict) -> dict:
    """One model against its cut-out through the painter's camera."""
    look = Look(job)
    best, tries = None, [look.first(job["turn"] + d) for d in range(-24, 25, 8)]
    for q in sorted(tries, key=look.loss)[:3]:
        got = search(look, q, 170)
        if best is None or got[0] < best[0]:
            best = got
    q = best[1]
    im, m, out = look.drawn(q)
    _, same, colors = compare(im, m, out, look.ref, look.want)
    both = np.concatenate(
        [
            np.where(look.want[..., None], look.ref, 200),
            np.where(m[..., None], np.nan_to_num(im), 200),
        ],
        1,
    ).astype(np.uint8)
    return {
        "i": job["i"],
        "service": job["service"],
        "model": job["model"],
        "q": [float(f"{v:.6g}") for v in q],  # a size can be a very small number
        "loss": round(best[0], 3),
        "same": round(same, 3),
        "colors": round(colors, 3),
        "metres": [round(float(v), 1) for v in np.ptp(place(look.p, q), 0)],
        "look": both,
    }


def _rank(g: dict) -> int:
    """The better service first. The bodies of sam are closed and clean on all sides, those of trellis have loose pieces around them."""
    if g["service"] in ("tripo", "meshy"):
        return 0
    return 1 if g["service"] == "sam" and g["same"] > 0.7 else 2


def _sheet(folder: Path, looks: list) -> None:
    sheet = Image.new("RGB", (4 * 360, 190 * max(1, -(-len(looks) // 4))), (120, 120, 120))
    for n, im in enumerate(looks):
        sheet.paste(im, (n % 4 * 360, n // 4 * 190))
    sheet.save(folder / "marks.jpg", quality=88)


def stand(folder: Path) -> tuple[dict, list]:
    data, plan, things = (
        json.loads((folder / f"{n}.json").read_text()) for n in ("camera", "plan", "things")
    )
    turn = {(g["i"], g["service"]): g["turn"] for g in data["looks"]}
    jobs = [
        {**m, "box": things[str(m["i"])]["box"], "turn": turn[m["i"], m["service"]]}
        for m in models(folder)
    ]
    camera = {
        **data["camera"],
        "distance": 900.0,
    }  # no matter for the first look: nothing tells the size yet
    clear = [j for j in jobs if plan["things"][j["i"]]["kind"] != "hill"] or jobs
    if clear:  # a bare rock has no clear height, and it would only add noise
        camera = lens({**data, "camera": camera}, clear)
    del camera["distance"]
    exact = outlines(folder)
    camera["distance"] = (
        distance(exact, camera, 0.5)
        if exact
        else distance(seen_houses(folder, plan, camera), camera)
    )
    data["camera"] = camera
    jobs = [{**j, "camera": camera} for j in jobs]
    with workers() as pool:
        got = list(pool.map(settle, jobs))
    best = {}
    for g in sorted(got, key=lambda g: (g["i"], _rank(g), g["loss"])):
        first_ = g["i"] not in best
        if first_:
            best[g["i"]] = g
        print(
            "*" if first_ else " ",
            f"{g['i']:3d} {plan['things'][g['i']]['name'][:20]:20s} {g['service']:8s} same outline {g['same']:.2f} "
            f"colors {g['colors']:.2f} loss {g['loss']:.2f} height factor {g['q'][4]:.2f} metres {g['metres']}",
        )
    (folder / "camera.json").write_text(json.dumps(data, indent=1))
    _sheet(folder, [Image.fromarray(g["look"]) for g in best.values()])
    marks = [{k: v for k, v in g.items() if k != "look"} for g in best.values()]
    (folder / "marks.json").write_text(json.dumps(marks, indent=1))
    return data["camera"], marks
