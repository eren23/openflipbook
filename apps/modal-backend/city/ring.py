"""The city wall: square towers, the line of the wall through them, its height, and gates.

A tower is a square prism. Its box in the painting gives place, width and height. Where houses or landmarks hide the foot,
the usual height of the free towers is used. The wall runs from tower to tower in the order around the city.
"""

import math
from collections.abc import Sequence
from typing import Any

import numpy as np
from scipy.optimize import least_squares, minimize_scalar

from city.fit import Camera


def prism(x: float, z: float, a: float, w: float, d: float, h: float) -> np.ndarray:
    """Eight corners. a: direction of the wall here, w along the wall, d through it."""
    c, s = math.cos(a), math.sin(a)
    f = [
        (x + c * i * w / 2 - s * j * d / 2, z + s * i * w / 2 + c * j * d / 2)
        for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))
    ]
    return np.array([(p, y, q) for y in (0.0, h) for p, q in f])


def box_of(cam: Camera, p: np.ndarray) -> np.ndarray:
    s = cam.see(p)
    return np.array([s[:, 0].min(), s[:, 1].min(), s[:, 0].max(), s[:, 1].max()])


def fit_tower(
    cam: Camera, box: Sequence[float], a: float, h: float | None = None, w: float | None = None
) -> tuple:
    """x, z, width, height so that the prism fills the box. With h the foot is hidden, with w also a side."""
    box = np.array(box)
    x, _, z = cam.ground(
        np.array([(box[0] + box[2]) / 2]), np.array([box[3] if h is None else box[1]]), h or 0.0
    )[0]

    def off(q):
        ww, hh = w or q[2], h or q[3]
        r = box_of(cam, prism(q[0], q[1], a, ww, ww, hh)) - box
        if w:
            return [r[0] + r[2], r[1], 0, 0]  # only the middle and the top count
        return [r[0], r[2], r[1], 0 if h else r[3]]

    s = least_squares(off, [x, z, w or 13.0, h or 28.0], x_scale=[5, 5, 2, 4])
    return s.x[0], s.x[1], w or s.x[2], h or s.x[3]


def order(points: Any) -> np.ndarray:
    """The points once around their middle, clockwise as seen from above."""
    p = np.array(points)
    m = (p.min(0) + p.max(0)) / 2
    return np.argsort(np.arctan2(p[:, 1] - m[1], p[:, 0] - m[0]))


def towers(cam: Camera, boxes: list) -> np.ndarray:
    """All towers around the city. Returns rows x, z, direction, width, height."""
    n = len(boxes)
    q = np.array(
        [
            [*cam.ground(np.array([(b[0] + b[2]) / 2]), np.array([b[3]]))[0][[0, 2]], 0, 13.0, 28.0]
            for b in boxes
        ]
    )
    for _ in range(4):
        o = order(q[:, :2])
        back = np.empty(n, int)
        back[o] = np.arange(n)
        for i in range(n):
            p, r = q[o[(back[i] - 1) % n], :2], q[o[(back[i] + 1) % n], :2]
            q[i, 2] = math.atan2(r[1] - p[1], r[0] - p[0])
        front = (
            q[:, 1] > (q[:, 1].min() + q[:, 1].max()) / 2
        )  # these show their outer side down to the grass
        for i in range(n):
            q[i, 0], q[i, 1], q[i, 3], q[i, 4] = fit_tower(cam, boxes[i], q[i, 2])
        tall, wide = np.median(q[front, 4]), np.median(q[front, 3])
        for i in np.flatnonzero(q[:, 4] < 0.75 * tall):  # something hides the foot
            f = fit_tower(cam, boxes[i], q[i, 2], h=tall)
            if f[2] < 0.72 * wide:  # and a side
                f = fit_tower(cam, boxes[i], q[i, 2], h=tall, w=wide)
            q[i, [0, 1, 3, 4]] = f
    return q[order(q[:, :2])]


def column(mask: np.ndarray, u: float, v: float, reach: float) -> tuple | None:
    """Upper and lower end of the run of the mask in this column that is nearest to the row v."""
    rows = np.flatnonzero(mask[:, int(u)])
    if not len(rows):
        return None
    runs = np.split(rows, np.flatnonzero(np.diff(rows) > 1) + 1)
    r = min(runs, key=lambda r: 0 if r[0] <= v <= r[-1] else min(abs(r[0] - v), abs(r[-1] - v)))
    gap = 0 if r[0] <= v <= r[-1] else min(abs(r[0] - v), abs(r[-1] - v))
    return (r[0], r[-1] + 1) if gap < reach else None


def far(d: np.ndarray) -> np.ndarray:
    """Across a wall with the direction d, away from the painter."""
    return np.array([d[1], -d[0]]) * (1 if d[0] > 0 else -1)


def height(
    cam: Camera, mask: np.ndarray, k: int, p: np.ndarray, d: np.ndarray, thick: float
) -> float | None:
    """Height of the wall that has its foot near p. The highest pixel of its column is its far upper edge, and the lowest one is its near foot."""
    u, v, _ = cam.see(np.array([p[0], 0, p[1]]))
    run = column(mask, u * k, v * k - 4, 12)
    if run is None:
        return None
    foot = cam.ground(np.array([u]), np.array([run[1] / k]))[0][[0, 2]] + far(d) * thick
    return float(
        minimize_scalar(
            lambda h: (cam.see(np.array([foot[0], h, foot[1]]))[1] * k - run[0]) ** 2,
            bounds=(3, 60),
            method="bounded",
        ).x
    )


def gates(cam: Camera, line: np.ndarray, boxes: list) -> list:
    """Place, outward direction, width and height of each gate in the wall."""
    out = []
    m = line.mean(0)
    tilt = math.asin(-cam.axes[1][2])
    for box in boxes:
        u, v = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        best = None
        for a, b in zip(line, np.roll(line, -1, 0), strict=True):
            t = np.linspace(0, 1, 60)[:, None]
            p = a + (b - a) * t
            c = (a + b) / 2 - m
            for h in (2.0, 4.0, 6.0, 8.0):
                s = cam.see(np.column_stack([p[:, 0], np.full(60, h), p[:, 1]]))
                e = np.hypot(s[:, 0] - u, s[:, 1] - v)
                i = int(e.argmin())
                if best is None or e[i] < best[0] - 0.05:
                    d = (b - a) / np.linalg.norm(b - a)
                    n = np.array([d[1], -d[0]])
                    n = n if n @ c > 0 else -n
                    best = (float(e[i]), p[i], n, d, float(s[i, 2]))
        _, p, n, d, far = best
        scale = cam.f / far
        wide = (box[2] - box[0]) / scale / max(0.35, abs(d[0]))
        high = (box[3] - box[1]) / scale / math.cos(tilt)
        out.append(
            {
                "at": p.tolist(),
                "out": n.tolist(),
                "wide": float(wide),
                "high": float(high),
                "off": best[0],
            }
        )
    return out
