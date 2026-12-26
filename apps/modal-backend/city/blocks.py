"""Lanes through a block of houses that the painting does not show."""

import random
from typing import Any

from shapely.geometry import LineString, Polygon


def pieces(shape: Any, kind: str = "Polygon") -> list:
    if shape.is_empty:
        return []
    if shape.geom_type == kind:
        return [shape]
    return [q for p in getattr(shape, "geoms", []) for q in pieces(p, kind)]


def cut(block: Polygon, rng: random.Random, deep: float = 30.0, lane: tuple = (3.0, 4.2)) -> list:
    """Lanes through a block until each piece is one or two houses deep. Returns the pieces."""
    done, todo = [], [block]
    deep *= rng.choice((1.0, 1.1, 1.25))
    while todo:
        p = todo.pop()
        if p.area < 90:
            done.append(p)
            continue
        c = list(p.minimum_rotated_rectangle.exterior.coords)
        a, b = LineString(c[:2]), LineString(c[1:3])
        long, short = (a, b) if a.length >= b.length else (b, a)
        if (short.length <= deep and long.length <= deep * 2.5) or p.area < deep * deep * 0.75:
            done.append(p)
            continue
        run, side = (
            (short, long)
            if short.length <= deep or long.length > 2.2 * short.length
            else (long, short)
        )
        (x0, y0), (x1, y1) = run.coords
        ux, uy = (x1 - x0) / run.length, (y1 - y0) / run.length
        m, off = p.minimum_rotated_rectangle.centroid, rng.uniform(-0.08, 0.08) * side.length
        n = max(2, int(run.length / 22))
        pts = []
        for i in range(n + 1):
            s = (i / n - 0.5) * (run.length + 30)
            t = off + (rng.uniform(-1.6, 1.6) if 0 < i < n else 0)
            pts.append((m.x + ux * s - uy * t, m.y + uy * s + ux * t))
        rest = pieces(
            p.difference(
                LineString(pts).buffer(rng.uniform(*lane) / 2, cap_style="flat", join_style="mitre")
            )
        )
        if len(rest) < 2:
            done.append(p)
            continue
        todo += rest
    return done
