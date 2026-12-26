"""Fitted boxes of the painted houses -> houses that do not overlap."""

import math
from collections.abc import Sequence

import numpy as np
from shapely.geometry import Polygon


def corners(h: Sequence[float], grow: float = 0.0) -> list:
    x, z, a, long, deep = h[:5]
    c, s = math.cos(a), math.sin(a)
    f = ((-1, -1), (1, -1), (1, 1), (-1, 1))
    return [
        (
            x + c * i * (long / 2 + grow) - s * j * (deep / 2 + grow),
            z + s * i * (long / 2 + grow) + c * j * (deep / 2 + grow),
        )
        for i, j in f
    ]


def overlap(a: Sequence[float], b: Sequence[float]) -> tuple | None:
    """The smallest way out of a common area: (metres, 0 or 1 for the box that owns the axis, its axis 0 or 1, side), or None."""
    p, best = [np.array(corners(a)), np.array(corners(b))], None
    for own, h in enumerate((a, b)):
        for axis in (0, 1):
            t = h[2] + axis * math.pi / 2
            d = np.array([math.cos(t), math.sin(t)])
            mine, other = p[own] @ d, p[1 - own] @ d
            for side in (1, -1):
                deep = (mine.max() - other.min()) if side > 0 else (other.max() - mine.min())
                if deep <= 0:
                    return None
                if best is None or deep < best[0]:
                    best = (deep, own, axis, side)
    return best


def shorten(h: list, axis: int, side: int, by: float) -> None:
    """Takes metres away from one side of a box."""
    t = h[2] + axis * math.pi / 2
    h[0] -= math.cos(t) * side * by / 2
    h[1] -= math.sin(t) * side * by / 2
    h[3 + axis] -= by


def tidy(houses: list, gap: float = 0.12, least: float = 3.2) -> list:
    """No two houses share ground. Doubles go away, others give way at the side where they overlap least."""
    keep = []
    order = {"walls": 0, "roof": 1, "color": 2}
    for h in sorted(houses, key=lambda h: (order[h["kind"]], h["loss"])):
        p = Polygon(corners(h["q"]))
        if h["loss"] > 0.95 or any(
            p.intersection(o["poly"]).area > 0.42 * min(p.area, o["poly"].area)
            for o in keep
            if p.distance(o["poly"]) == 0
        ):
            continue
        keep.append({**h, "q": list(h["q"]), "poly": p})
    for _ in range(12):
        moved = 0
        for i, a in enumerate(keep):
            for b in keep[i + 1 :]:
                if (
                    math.dist(a["q"][:2], b["q"][:2])
                    > (math.hypot(*a["q"][3:5]) + math.hypot(*b["q"][3:5])) / 2
                ):
                    continue
                hit = overlap(a["q"], b["q"])
                if hit:
                    deep, own, axis, side = hit
                    shorten((a, b)[own]["q"], axis, side, deep + gap)
                    moved += 1
        keep = [h for h in keep if min(h["q"][3:5]) > least]
        if not moved:
            break
    for h in keep:
        h.pop("poly")
    return keep
