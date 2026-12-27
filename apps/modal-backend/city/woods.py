"""A painted forest. The painting shows where it stands and how large its trees are, but hardly one single tree of it. So the builder looks for the place of the forest and plants it."""

import json
import math

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiPoint

from city.masks import K
from city.materials import bright, linear
from city.painted import CELL, City

MOST = 4000  # trees of all forests
ROUND, SLIM, PALM, FIR = 0, 1, 3, 4  # as the page draws them (tree in mesh.mjs)
HIGH = {ROUND: 6.3, SLIM: 7.3, PALM: 6.8, FIR: 7.8}  # meters of a tree of size 1 there
SHAPES = {"round": (ROUND,), "pointed": (FIR,), "palms": (PALM,), "mixed": (ROUND, FIR)}


def kinds(w: City, shape: str) -> tuple[int, ...] | None:
    """What the page draws for the trees of this name in the plan. Nothing: a mixture of its own."""
    words = " ".join(t["look"] for t in w.plan["things"]).lower()
    if w.place.get(shape) == "pointed" and "cypress" in words:
        return (SLIM,)
    if w.place.get(shape) in SHAPES:
        return SHAPES[w.place[shape]]
    named = {"palm": PALM, "cypress": SLIM, "pine": FIR, "fir ": FIR}
    return next(((k,) for n, k in named.items() if n in words), None)


def dense(w: City) -> tuple[int, ...]:
    """The trees of the forest."""
    return kinds(w, "forest_shape") or SHAPES["mixed"]


def usual(w: City) -> tuple[float, float]:
    """Width and height of the usual tree in meters: from the trees that the plan points at, else from those that the finder saw."""
    s = np.array([w.w, w.h, w.w, w.h]) / 1000
    boxes = [np.array(b) * s for b in w.plan.get("trees", [])]
    file = w.dir / "trees.json"
    if not boxes and file.exists():
        found = [t for t in json.loads(file.read_text()) if t[4] > 0.4]
        boxes = [np.array([u - a / 2, v - b, u + a / 2, v]) for u, v, a, b, _ in found]
    got = []
    t = math.radians(w.data["camera"]["tilt"])
    for x0, y0, x1, y1 in boxes:
        meter = w.cam.see(w.cam.ground((x0 + x1) / 2, y1))[2] / w.cam.f
        wide, long = (x1 - x0) * meter, (y1 - y0) * meter
        got.append((wide, (long - wide / 2 * (1 - math.cos(t))) / math.cos(t)))
    wide, tall = np.median(got, 0) if got else (5.0, 8.0)
    return float(np.clip(wide, 2.5, 14)), float(np.clip(tall, 4, 24))


def ground(w: City, tall: float) -> np.ndarray:
    """Squares where a tree of this height stands completely in the painted forest, from its foot to its top."""
    m = w.area("woods")
    cut = ~w.pixels(0.7 * tall)[2]  # the painting ends below the top of these trees
    return w.top(m) & (w.top(m, 0.7 * tall) | cut)


def spots(grid: np.ndarray, apart: float, rng: np.random.Generator) -> np.ndarray:
    """Places on these squares with about the same distance to each other, in meters from the corner of the grid."""
    long, wide = np.array(grid.shape) * CELL
    x, z = np.meshgrid(
        np.arange(apart / 2, wide, apart), np.arange(apart / 2, long, apart * math.sqrt(0.75))
    )
    x[1::2] += apart / 2
    p = np.stack([x.ravel(), z.ravel()], 1)
    p += rng.uniform(-0.25, 0.25, p.shape) * apart
    j, i = (
        np.clip(p[:, k] / CELL, 0, n - 1).astype(int)
        for k, n in ((0, grid.shape[1]), (1, grid.shape[0]))
    )
    return p[grid[i, j]]


def between(grid: np.ndarray, wide: float) -> float:
    """Meters from one tree of the forest to the next one."""
    return max(0.85 * wide, math.sqrt(grid.sum() * CELL**2 / MOST / math.sqrt(0.75)))


def plant(w: City, grid: np.ndarray, size: tuple[float, float], taken: list, seed: int) -> list:
    """The trees of the forest: x, z, size, kind. taken: trees that stand there already."""
    rng, (wide, tall) = np.random.default_rng(seed), size
    apart = between(grid, wide)
    at = spots(grid, apart, rng) + w.zero
    if taken and len(at):
        at = at[cKDTree([t[:2] for t in taken]).query(at)[0] > 0.7 * apart]
    which = dense(w)
    out = []
    for x, z in at:
        kind = int(rng.choice(which))
        high = tall * rng.uniform(0.8, 1.2) * min(1.5, apart / (0.85 * wide))
        out.append(
            [round(float(x), 1), round(float(z), 1), round(min(4.0, high / HIGH[kind]), 2), kind]
        )
    return out


CROWN = {  # height of a ring around the crown and how wide it is there, as shares of the height of the tree
    ROUND: ((0.35, 0.3), (0.65, 0.45), (0.95, 0.2)),
    SLIM: ((0.15, 0.1), (0.5, 0.18), (0.95, 0.05)),
    PALM: ((0.75, 0.4), (0.95, 0.2)),
    FIR: ((0.15, 0.28), (0.6, 0.15), (1.0, 0.01)),
}


def crown(w: City, tree: list) -> np.ndarray:
    """Points around the crown of a tree, in pixels of the painting."""
    x, z, size, kind = tree
    high, foot = HIGH[kind or ROUND] * size, w.height(np.array([x, 0, z]))
    a = np.arange(8) / 8 * 2 * np.pi
    rings = [
        np.stack(
            [x + r * high * np.cos(a), np.full(8, foot + y * high), z + r * high * np.sin(a)], 1
        )
        for y, r in CROWN[kind or ROUND]
    ]
    return w.cam.see(np.concatenate(rings))[:, :2]


def seen(w: City, trees: list) -> np.ndarray:
    """Work pixels of the painting that show the crowns of these trees."""
    im = Image.new("1", w.size)
    for t in trees:
        ImageDraw.Draw(im).polygon(outline(w, t), fill=1)
    return np.asarray(im)


def outline(w: City, tree: list) -> list:
    """The outline of the crown of a tree, in work pixels."""
    return list(MultiPoint(crown(w, tree) * K).convex_hull.exterior.coords)


def single(w: City, trees: list) -> list[float]:
    """The painted color of the trees that stand alone against the color of the forest, as light. trees: those that the painting shows one by one."""
    art = np.repeat(np.repeat(w.art, K, 0), K, 1)
    alone, all_ = art[seen(w, trees) & ~w.area("woods")], art[w.area("woods")]
    if min(len(alone), len(all_)) < 400:
        return [1.0, 1.0, 1.0]
    a, b = (linear(bright(c, 0.4)) for c in (alone, all_))
    return np.clip(a / b, 0.2, 5).round(3).tolist()


def beyond(w: City, line: LineString, grid: np.ndarray, size: tuple, trees: list) -> dict:
    """What the page needs to continue the forest behind the painting."""
    wide, tall = size
    kind = dense(w)
    return {
        "kinds": list(kind),
        "apart": round(between(grid, wide), 1),
        "size": round(tall / HIGH[kind[0]], 2),
        "edge": edge(w, line, grid),
        "single": single(w, trees),
    }


def edge(w: City, line: LineString, grid: np.ndarray, step: float = 20.0) -> list:
    """Places along the edge of the painted land, each with 1 where the forest reaches it: there it goes on behind the painting."""
    near = nd.binary_dilation(grid, iterations=round(18 / CELL))
    out = []
    for s in np.arange(0, line.length, step):
        x, z = line.interpolate(s).coords[0]
        i, j = (min(max(v, 0), n - 1) for v, n in zip(w.cell(x, z), grid.shape, strict=True))
        out.append([round(x), round(z), int(near[i, j])])
    return out if any(v[2] for v in out) else []
