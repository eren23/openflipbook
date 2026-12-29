"""The edge of a painted city: where a wall stands, where it has a gap, and how far the painted ground goes.

The wall is followed through its area in the painting, from tower to tower. A piece that the painting does not show is open: a river or a harbor.
Water that reaches the edge of the painting goes on behind it.
"""

from itertools import pairwise
from typing import Any

import numpy as np
from scipy import ndimage as nd
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import unary_union
from skimage.graph import route_through_array

from city import ring
from city.masks import K
from city.painted import City

NONE, HIDDEN, WALL = 0, 1, 2


def costs(w: City) -> tuple:
    """What each pixel of the painting says about the wall, and what a step through it costs."""

    def small(m):
        return m.reshape(w.h, K, w.w, K).any((1, 3))

    wall, front = small(w.area("wall")), small(w.area("houses", "large", "bridge") | w.bodies)
    kind = np.where(wall, WALL, np.where(front, HIDDEN, NONE))
    deep = nd.distance_transform_edt(wall)
    return kind, np.where(wall, 1 + 4 / (1 + deep), np.where(front, 4.0, 12.0))


def follow(
    w: City,
    kind: np.ndarray,
    cost: np.ndarray,
    a: np.ndarray,
    b: np.ndarray,
    up: float,
    skip: np.ndarray | None = None,
) -> tuple:
    """One piece of the wall between two places on the ground. Returns its points on the ground and the share that the painting does not show."""
    p, q = (w.cam.see(np.array([v[0], up, v[1]]))[:2] for v in (a, b))
    pad = 60
    x0, y0 = (int(max(0, min(p[i], q[i]) - pad)) for i in (0, 1))
    x1, y1 = (int(min(m, max(p[i], q[i]) + pad)) for i, m in ((0, w.w), (1, w.h)))

    def at(v):
        return int(np.clip(v[1] - y0, 0, y1 - y0 - 1)), int(np.clip(v[0] - x0, 0, x1 - x0 - 1))

    path, _ = route_through_array(
        cost[y0:y1, x0:x1], at(p), at(q), fully_connected=True, geometric=True
    )
    path = np.array(path)
    k = kind[y0:y1, x0:x1][path[:, 0], path[:, 1]]
    if skip is not None:  # the thing where the wall ends hides it
        k = np.where(skip[y0:y1, x0:x1][path[:, 0], path[:, 1]], HIDDEN, k)
    on = np.flatnonzero(k == WALL)
    g = (
        w.cam.ground(path[on, 1] + x0 + 0.5, path[on, 0] + y0 + 0.5, up)[:, [0, 2]]
        if len(on)
        else np.zeros((0, 2))
    )
    return g, float((k == NONE).mean()), float((k == WALL).mean())


def bends(
    a: np.ndarray,
    b: np.ndarray,
    g: np.ndarray,
    near: float = 9.0,
    step: float = 11.0,
    most: float = 0.32,
) -> list:
    """A calm line from tower to tower through the points that the painting shows."""
    d = (b - a) / np.linalg.norm(b - a)
    n = np.array([d[1], -d[0]])
    long = np.linalg.norm(b - a)
    s, t = (g - a) @ d, (g - a) @ n
    ok = (s > near) & (s < long - near) & (np.abs(t) < most * long)
    s, t = s[ok], t[ok]
    m = int((long - 2 * near) / step)
    if m < 1 or len(s) < 5:
        return []
    out = []
    for c in np.linspace(near, long - near, m + 2)[1:-1]:
        here = np.abs(s - c) < step
        if here.sum() > 3:
            out.append(a + d * c + n * float(np.median(t[here])))
    line = LineString([a, *out, b]).simplify(0.8)
    return [np.array(p) for p in line.coords[1:-1]]


def ends(w: City, line: list, kind: np.ndarray, cost: np.ndarray, up: float) -> list:
    """Puts a landmark into the ring when the wall runs into it: a fort at the river, a gatehouse."""
    out = list(line)
    marks = [m for m in w.data["landmarks"] if m["kind"] == "landmark"]
    for m in marks:
        c, body = np.array(m["q"][:2]), w.outline(m["i"]).reshape(w.h, K, w.w, K).any((1, 3))
        best = None
        for i, a in enumerate(out):
            b = out[(i + 1) % len(out)]
            if (
                np.linalg.norm(c - a) + np.linalg.norm(b - c) > 1.35 * np.linalg.norm(b - a)
                or follow(w, kind, cost, a, b, up)[1] < 0.3
            ):
                continue
            got = [follow(w, kind, cost, p, q, up, body) for p, q in ((a, c), (c, b))]
            shown = max(g[2] for g in got if g[1] < 0.2) if any(g[1] < 0.2 for g in got) else 0
            if shown > 0.4 and (best is None or shown > best[0]):
                best = (shown, i)
        if best:
            out.insert(best[1] + 1, c)
    return out


def reach(a: np.ndarray, b: np.ndarray, points: Any, room: float = 11.0) -> list:
    """An open side goes out far enough to hold the ships and piers in front of it: points from a to b, without both ends."""
    d = (b - a) / np.linalg.norm(b - a)
    n = np.array([d[1], -d[0]])
    long = np.linalg.norm(b - a)
    p = np.asarray(points, float).reshape(-1, 2)
    s, t = (p - a) @ d, (p - a) @ n
    ok = (s > -0.25 * long) & (s < 1.25 * long) & (t > 0)
    if ok.sum() < 3:
        return []
    s, t = np.clip(s[ok], room, long - room), t[ok] + room
    hull = MultiPoint([(0, 0), (long, 0), *zip(s, t, strict=True)]).convex_hull.simplify(1.0)
    c = [q for q in np.array(hull.exterior.coords[:-1]) if q[1] > 1]
    return [a + d * q[0] + n * q[1] for q in sorted(c, key=lambda q: q[0])]


def height(
    w: City, towers: np.ndarray, line: list, kind: np.ndarray, cost: np.ndarray, thick: float
) -> float:
    """Height of the wall, from the places where the painting shows it down to its foot. Else the usual share of its towers."""
    tower = float(np.median(towers[:, 4]))
    guess, high = 0.55 * tower, []
    front = (
        min(p[1] for p in line) * 0.33 + max(p[1] for p in line) * 0.67
    )  # only there the wall shows its foot
    for a, b in zip(line, [*line[1:], line[0]], strict=True):
        if (a + b)[1] / 2 > front:
            g = follow(w, kind, cost, a, b, guess / 2)[0]
            d = (b - a) / np.linalg.norm(b - a)
            high += [
                h
                for p in g[:: max(1, len(g) // 16)]
                if (h := ring.height(w.cam, w.mask("wall"), K, p, d, thick)) and h < 0.8 * tower
            ]  # a higher one is a tower
    return float(np.median(high)) if len(high) > 2 else guess


def edge(w: City) -> tuple:
    """The ring around the painted city. Returns line, open pieces, height and thickness of the wall, towers."""
    towers = ring.towers(w.cam, [t["box"] for t in w.things("wall tower")])
    thick = float(np.clip(np.median(towers[:, 3]) * 0.45, 2.4, 5.0))
    kind, cost = costs(w)
    line = [t[:2] for t in towers]
    tall = height(w, towers, line, kind, cost, thick)
    line = ends(w, line, kind, cost, tall / 2)
    usual = np.median(
        [np.linalg.norm(b - a) for a, b in zip(line, [*line[1:], line[0]], strict=True)]
    )
    turn = Polygon(line).exterior.is_ccw
    ships = np.argwhere(w.top(w.ships))[:, ::-1] * 0.5 + w.zero
    out, open_ = [], []
    for i, a in enumerate(line):
        b = line[(i + 1) % len(line)]
        g, none, _ = follow(w, kind, cost, a, b, tall / 2)
        out.append(a)
        if (
            none > 0.28 or np.linalg.norm(b - a) > 5 * usual
        ):  # towers that far apart have no wall between them
            more = reach(a, b, ships if turn else ships[:0])
            open_ += range(len(out) - 1, len(out) + len(more))
            out += more
        else:
            out += bends(a, b, g)
    return np.array(out), open_, float(tall), thick, towers


def frame(w: City, inset: float) -> Polygon:
    """The painted land, without a strip at its edge, on the ground."""
    x0, y0, x1, y1 = w.inner
    x, y = (x1 - x0) * inset, (y1 - y0) * inset
    c = np.array([(x0 + x, y0 + y), (x1 - x, y0 + y), (x1 - x, y1 - y), (x0 + x, y1 - y)])
    return Polygon(w.cam.ground(c[:, 0], c[:, 1])[:, [0, 2]])


def sway(s: np.ndarray, seed: float = 1.0) -> np.ndarray:
    """How far a river or a coast swings to the side, s metres behind the edge of the painting."""
    return 60 * np.sin(np.maximum(s, 0) / 330 * seed) * np.clip(s / 400, 0, 1)


def flow(
    water: Any, a: Polygon, b: Polygon, usual: float, far: float = 3200.0, seed: float = 1.0
) -> list:
    """The river behind the edge of the painting. a, b: rings of the painting (b is the outer one)."""
    out = []

    def cut(ring_):
        met = water.intersection(ring_.exterior)
        return sorted(
            (g for g in getattr(met, "geoms", [met]) if g.length > usual * 0.4),
            key=lambda g: -g.length,
        )

    inner = cut(a)
    for piece in cut(b):
        c = np.array(piece.interpolate(0.5, normalized=True).coords[0])
        if not inner:
            continue
        before = np.array(
            min(inner, key=lambda g: g.distance(piece)).interpolate(0.5, normalized=True).coords[0]
        )
        d = (c - before) / np.linalg.norm(c - before)
        n = np.array([-d[1], d[0]])
        e = np.array(piece.coords)
        wide = float(np.ptp((e - c) @ n))
        s = np.concatenate([np.arange(-6, 240, 12), np.arange(240, far, 45)])
        mid = c + s[:, None] * d + n * sway(s, seed)[:, None]
        half = usual * 0.55 + (wide / 2 - usual * 0.55) * np.clip(1 - s / 170, 0, 1)
        out.append(
            Polygon([*(mid + n * half[:, None]), *(mid - n * half[:, None])[::-1]]).buffer(0)
        )
    return out


def beyond(w: City, water: Any, usual: float, kind: str, sheet: Any = None) -> Any:
    """The water of the painting and what follows behind its edge: a river goes on as a river, a sea fills everything outside. sheet: the land that a plan shows. It is more than the painting."""
    a, b = (sheet.buffer(-60), sheet.buffer(-2)) if sheet else (frame(w, 0.13), frame(w, 0.045))
    if kind == "river":
        return unary_union([water, *flow(water, a, b, usual)])
    side = unary_union(
        [
            g.buffer(2.0, cap_style="flat")
            for g in getattr(
                water.intersection(b.exterior), "geoms", [water.intersection(b.exterior)]
            )
            if g.length > usual
        ]
    )
    m, out = np.array(b.centroid.coords[0]), [water]
    s = np.array([*range(0, 1000, 20), *range(1000, 2000, 80), 5200.0])
    bays = sway(s) + (26 * np.sin(s / 75) + 9 * np.sin(s / 27)) * np.clip(s / 200, 0, 1)

    def shore(p: np.ndarray) -> np.ndarray:
        """From the edge of the painting outwards, in bays."""
        u = (p - m) / np.linalg.norm(p - m)
        return p + s[:, None] * u + bays[:, None] * np.array([-u[1], u[0]])

    c = np.array(b.exterior.segmentize(6).coords)
    for p, q in pairwise(
        c
    ):  # each short piece of the edge that is water gets a wedge of sea behind it
        if side.contains(Point((p + q) / 2)):
            wedge = [m + (p - m) * 0.97, m + (q - m) * 0.97, *shore(q), *shore(p)[::-1]]
            out.append(Polygon(wedge).buffer(0.05, join_style="mitre"))
    return unary_union(out)
