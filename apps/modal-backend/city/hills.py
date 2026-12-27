"""Painted mountains. The plan has a box around each one, from its foot to its top. The ray through its foot shows where it stands, and the ray through its top how high it is.

The result is one map of heights. The builder needs it to read the painting, and the page draws its ground from the same numbers. So the shape of a mountain is made only here.
"""

import math
from collections.abc import Sequence
from typing import Any, NamedTuple

import numpy as np
from scipy import ndimage as nd
from shapely.geometry import Point, Polygon

from city.fit import Camera

STEP = 4.0  # meters from one number of the map to the next one, as the page draws its ground there
ROOM = 640.0  # meters of the map behind the painted land
BANK = 1.2  # meters that the ground may rise on one meter beside a house, a way or water


class Peak(NamedTuple):
    x: float
    z: float
    wide: float  # half of its width and of its depth at the foot, seen by the painter
    deep: float
    high: float
    turn: float  # direction away from the painter


def ease(a: float, b: float, v: Any) -> np.ndarray:
    t = np.clip((np.asarray(v, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def peak(cam: Camera, box: Sequence[float]) -> Peak | None:
    """box: left, top, right, bottom in pixels. A painter shows the slope that looks to him. A wide mountain has the steepness at which its back is just hidden. A narrow one is as deep as it is wide."""
    x0, y0, x1, y1 = (float(v) for v in box)
    mid = (x0 + x1) / 2
    ray, foot = cam.ray(mid, y0), cam.ground(mid, y1)
    if cam.ray(mid, y1)[1] >= 0:  # its foot is above the horizon: this is a cloud
        return None
    flat = math.hypot(ray[0], ray[2])
    fall = -ray[1] / flat  # how much the ray to the top falls on each meter
    near = math.hypot(*(foot - cam.at)[[0, 2]])
    wide = (x1 - x0) / 2 * cam.see(foot)[2] / cam.f
    back = cam.at[1] / fall if fall > 0 else math.inf
    deep = min((back - near) / 2, 1.1 * wide, 400.0)
    high = min(cam.at[1] - (near + deep) * fall, 2.5 * wide, 300.0)
    if min(wide, deep) < 5 or high < 3:
        return None
    x, z = cam.at[[0, 2]] + ray[[0, 2]] / flat * (near + deep)
    return Peak(float(x), float(z), min(wide, 400.0), deep, high, math.atan2(ray[2], ray[0]))


def behind(land: Polygon, peaks: list[Peak], rng: np.random.Generator) -> list[Peak]:
    """Mountains at the edge of the painting go on behind it."""
    out: list[Peak] = []
    middle = np.array(land.centroid.coords[0])
    for p in peaks:
        at, r = np.array([p.x, p.z]), max(p.wide, p.deep)
        if land.exterior.distance(Point(at)) > 2 * r:
            continue
        way = math.atan2(*(at - middle)[::-1])
        for k in range(1, 4):
            a, size = way + rng.uniform(-0.7, 0.7), rng.uniform(0.8, 1.4)
            x, z = at + 1.5 * k * r * np.array([math.cos(a), math.sin(a)])
            one = Peak(float(x), float(z), size * r, size * r, size * p.high, a)
            others = [math.hypot(x - q.x, z - q.z) < 0.7 * (size * r + q.wide) for q in out]
            if land.distance(Point(x, z)) > 0.8 * size * r and not any(others):
                out.append(one)
    return out


def heights(
    zero: Sequence[float], shape: tuple[int, int], step: float, peaks: list[Peak], seed: int = 1
) -> np.ndarray:
    """Meters above the flat ground for each point of a grid. The first point lies at zero."""
    out = np.zeros(shape)
    for n, p in enumerate(peaks):
        reach = 1.3 * max(p.wide, p.deep)
        (i0, i1), (j0, j1) = (
            (max(0, int((c - reach - o) / step)), min(size, int((c + reach - o) / step) + 2))
            for c, o, size in ((p.z, zero[1], shape[0]), (p.x, zero[0], shape[1]))
        )
        if i0 >= i1 or j0 >= j1:
            continue
        x, z = np.meshgrid(
            np.arange(j0, j1) * step + zero[0] - p.x, np.arange(i0, i1) * step + zero[1] - p.z
        )
        c, s = math.cos(p.turn), math.sin(p.turn)
        u, v = (x * s - z * c) / p.wide, (x * c + z * s) / p.deep
        away, turn = np.hypot(u, v), np.arctan2(v, u)
        body = ((1 - away) + np.sqrt((1 - away) ** 2 + 0.005)) / 2 * ease(1.3, 1.0, away)
        out[i0:i1, j0:j1] = np.maximum(
            out[i0:i1, j0:j1], p.high * body * (1 - 0.24 * gullies(away, turn, p.wide, seed + n))
        )
    return out


def gullies(away: np.ndarray, turn: np.ndarray, wide: float, seed: int) -> np.ndarray:
    """0 on the ribs of a mountain and 1 in the gullies between them. Its top and its foot have none."""
    a, b = np.random.default_rng(seed).uniform(0, 6.28, 2)
    many = int(np.clip(round(wide / 10), 4, 8))
    ribs = 0.5 + 0.5 * np.cos(many * turn + a + 1.1 * np.sin(2 * turn + b) + 0.6 * np.sin(4 * away))
    return ribs * ease(0.1, 0.6, away) * ease(1.15, 0.7, away)


def seen(cam: Camera, rise: np.ndarray, zero: Sequence[float], step: float) -> np.ndarray:
    """Which points of the grid look to the painter. The picture shows something else at the back of a mountain."""
    dz, dx = np.gradient(rise, step)
    i, j = np.indices(rise.shape)
    way = cam.at - np.stack([j * step + zero[0], rise, i * step + zero[1]], -1)
    face = way[..., 1] - dx * way[..., 0] - dz * way[..., 2]
    return face > 0.2 * np.linalg.norm(way, axis=-1) * np.sqrt(1 + dx * dx + dz * dz)


def sure(shown: np.ndarray) -> np.ndarray:
    """Pixels well inside the mountains. The painted outline is a little beside the one that the builder believes, and there the picture shows the land behind it."""
    n, k = nd.label(shown)
    deep = nd.distance_transform_edt(shown)
    return deep > 0.25 * np.asarray(nd.maximum(deep, n, np.arange(k + 1)))[n]


def flat(rise: np.ndarray, keep: np.ndarray, step: float) -> np.ndarray:
    """The same heights with level ground on these squares, and a bank that begins 2 m beside them."""
    if not keep.any():
        return rise
    away = nd.distance_transform_edt(~keep) * step
    return np.minimum(rise, BANK * np.maximum(0, away - 2))
