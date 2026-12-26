"""Fills a block of any outline with houses, as dense as an old town: a row along each side of the block, then rows behind them with a lane between.

pack(block, rng) -> rows x, z, direction out of the door, front, depth. Each door has 1.8 m of free ground before it.
"""

import math
import random
from collections.abc import Sequence
from typing import Any

import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union

FRONT, DEEP, DOOR = (4.8, 7.6), (5.2, 6.8), 1.8


def house(p: np.ndarray, d: Sequence[float], front: float, deep: float) -> Polygon:
    """A box whose front has its middle at p and looks along the unit vector d."""
    s = np.array([-d[1], d[0]])
    a, b = np.array(p) + s * front / 2, np.array(p) - s * front / 2
    return Polygon([a, b, b - np.array(d) * deep, a - np.array(d) * deep])


class Taken:
    """Houses and door places that stand already."""

    def __init__(self):
        self.all = []

    def hits(self, shape: Any, most: float = 0.3) -> bool:
        return any(shape.intersection(s).area > most for s in self.all if s.intersects(shape))

    def add(self, *shapes) -> None:
        self.all += shapes


def side(
    ring: Any, out: int, block: Polygon, yard: list, taken: Taken, rng: random.Random, rows: list
) -> None:
    """Houses side by side along a closed line, with their fronts on it. out: +1 when the free ground lies to the right of the walk around it."""
    c = np.array(ring.coords)
    long = np.linalg.norm(np.diff(c, axis=0), axis=1)
    for i in np.argsort(-long):  # long sides first: the corner belongs to the longer street
        a, b, n = c[i], c[i + 1], long[i]
        if n < FRONT[0]:
            continue
        t = (b - a) / n
        d = np.array([t[1], -t[0]]) * out
        at = 0.0
        while at < n - FRONT[0] + 0.3:
            f = min(rng.uniform(*FRONT), n - at)
            if n - at - f < FRONT[0]:
                f = n - at if n - at < FRONT[1] * 1.25 else (n - at) / 2
            for deep in (rng.uniform(*DEEP), DEEP[0], 4.4, 3.5):
                h = house(a + t * (at + f / 2), d, f - 0.06, deep)
                if h.difference(block).area < 0.05 * h.area and not taken.hits(h):
                    door = house(a + t * (at + f / 2) + d * DOOR, d, 1.6, DOOR)
                    if taken.hits(door, 0.6):
                        continue
                    taken.add(h.buffer(-0.02))
                    yard.append(door)
                    m = np.array(h.centroid.coords[0])
                    rows.append((float(m[0]), float(m[1]), math.atan2(d[1], d[0]), f - 0.06, deep))
                    break
            else:
                at += 0.7
                continue
            at += f


def widen(
    rows: list, doors: list, block: Polygon, most: tuple = (10.4, 9.6), step: float = 0.6
) -> list:
    """Houses grow back and to both sides into free ground, so that no useless gap stays inside a block. Their fronts stay in line."""
    rows, shapes = list(rows), [shape(r) for r in rows]
    room, todo = (
        block.buffer(0.35),
        {(i, k) for i in range(len(rows)) for k in (0, -1, 1)},
    )  # 0: back, -1 and 1: the sides
    while todo:
        for i, k in sorted(todo, key=lambda q: (abs(q[1]), q)):
            x, z, a, front, deep = rows[i]
            dx, dz = (-math.cos(a), -math.sin(a)) if k == 0 else (-math.sin(a) * k, math.cos(a) * k)
            new = (
                x + dx * step / 2,
                z + dz * step / 2,
                a,
                front + step * abs(k),
                deep + step * (k == 0),
            )
            s = shape(new)
            back = s.difference(shapes[i].buffer(0.02))
            if (
                new[3] > most[0]
                or new[4] > min(most[1], new[3] * 1.8)
                or not room.contains(s)
                or any(s.intersection(o).area > 0.3 for j, o in enumerate(shapes) if j != i)
                or any(back.intersection(d).area > 0.05 for d in doors)
            ):
                todo.discard((i, k))
            else:
                rows[i], shapes[i] = new, s
    return rows


def pack(block: Polygon, rng: random.Random, lane: float = 2.4) -> list:
    """Rows of houses for one block (Polygon). The outline is made calm first, or its small bends leave no straight side for a house."""
    rows, taken, all_doors = [], Taken(), []
    block = block.buffer(0)
    ground = block
    for depth in range(
        6
    ):  # each round: one closed line of fronts, then the ground behind these houses and a lane
        got = [
            g
            for g in getattr(ground, "geoms", [ground])
            if g.geom_type == "Polygon" and g.area > 24
        ]
        if not got:
            break
        doors = []
        for g in got:
            calm = g.simplify(1.6 if depth == 0 else 0.9).buffer(0)
            for p in getattr(calm, "geoms", [calm]):
                if p.geom_type == "Polygon" and not p.is_empty:
                    side(
                        p.exterior,
                        1 if p.exterior.is_ccw else -1,
                        block.buffer(0.4),
                        doors,
                        taken,
                        rng,
                        rows,
                    )
        all_doors += doors
        built = unary_union([*taken.all, *doors])
        ground = (
            block.difference(built.buffer(lane if depth == 0 else 1.9, join_style="mitre"))
            .buffer(-1.2)
            .buffer(1.2)
        )
    return widen(rows, all_doors, block)


def shape(r: Sequence[float]) -> Polygon:
    return house(
        (r[0] + math.cos(r[2]) * r[4] / 2, r[1] + math.sin(r[2]) * r[4] / 2),
        (math.cos(r[2]), math.sin(r[2])),
        r[3],
        r[4],
    )
