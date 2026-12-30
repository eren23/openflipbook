"""The forms of a landmark that no mason builds: leaves, stones, ice, flags, lamps. Each one is closed, fills its width, depth and height, and stands at height 0."""

import math
from collections.abc import Callable, Sequence
from itertools import pairwise

import numpy as np
from scipy.spatial import ConvexHull

from city.small import Faces, box, faces, join, turned

POLE = (112, 88, 66)
# what a part looks like up close (MODEL_F in glsl.mjs). 0: the walls and the roof of its landmark
LEAVES, STONE, LIGHT, PLAIN, WOOD, TWIG, GLASS, FRAME = 1, 2, 3, 4, 5, 6, 7, 8
SURFACE = {"crown": LEAVES, "rock": STONE, "lamp": LIGHT}
SURFACE |= dict.fromkeys(("door", "trunk", "wheel", "sails"), WOOD)


def _dice(*seed: float) -> np.random.Generator:
    """The same numbers each time: the painter's drawing and the walk show the same stone."""
    return np.random.default_rng([round(abs(v) * 100) for v in seed])


def _filled(part: Faces, w: float, d: float, h: float) -> Faces:
    q, color = part
    low, high = q.min((0, 1)), q.max((0, 1))
    return (q - low) / (high - low) * (w, h, d) - (w / 2, 0, d / 2), color


def _turned(line: Sequence, n: int, color: tuple) -> Faces:
    """A closed round body. line: its radius and height, from the middle of its foot to the middle of its top."""
    a = np.arange(n + 1) / n * 2 * np.pi
    way = np.stack([np.sin(a), 0 * a, np.cos(a)], 1)
    rows = [way * r + (0, y, 0) for r, y in line]
    q = np.concatenate([np.stack([a[:-1], a[1:], b[1:], b[:-1]], 1) for a, b in pairwise(rows)])
    return q, np.tile(np.array(color, float), (len(q), 1))


def _ball(n: int, rows: int, color: tuple) -> Faces:
    a = np.linspace(-np.pi / 2, np.pi / 2, rows + 1)
    return _turned(list(zip(np.cos(a), np.sin(a), strict=True)), n, color)


def ball(w: float, d: float, h: float, color: tuple) -> Faces:
    return _filled(_ball(18, 10, color), w, d, h)


def crown(w: float, d: float, h: float, color: tuple) -> Faces:
    """A cloud of leaves: a ball with lumps."""
    lumps = _dice(w, d, h, *color).normal(size=(18, 3))
    lumps /= np.linalg.norm(lumps, axis=1)[:, None]
    q, c = _ball(24, 12, color)
    return _filled((q * (0.6 + 0.4 * np.exp(8 * (q @ lumps.T - 1)).max(-1))[..., None], c), w, d, h)


def trunk(w: float, d: float, h: float, color: tuple) -> Faces:
    """An old tree below its leaves: roots, a waist that turns, and limbs that spread."""
    line = [(0, 0), (0.42, 0), (0.35, 0.06), (0.3, 0.18), (0.28, 0.42), (0.31, 0.64), (0, 0.7)]
    q, c = _turned(line, 25, color)
    a, y = np.arctan2(q[..., 0], q[..., 2]), q[..., 1]
    knots = 1 + (0.05 + 0.2 * np.exp(-9 * y)) * np.cos(5 * a + 4 * y)
    limbs = [
        _limb((0, 0.48, 0), (0.44 * math.sin(t), 1, 0.44 * math.cos(t)), 0.19, 0.08, color)
        for t in (0.4, 1.7, 3.2, 4.8)
    ]
    return _filled(join((q * np.stack([knots, y**0, knots], -1), c), *limbs), w, d, h)


def twigs(q: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Cards with bunches of leaves on the faces of a crown, else its outline looks cut out of paper. Returns their corners, the face of each one, and its place there as shares of the four corners."""
    area = np.linalg.norm(np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1]), axis=1) / 2
    wide = float(np.clip(0.15 * math.sqrt(area.sum() / math.pi), 0.6, 2.4))
    n, dice = int(min(900, 2.4 * area.sum() / wide**2)), _dice(area.sum(), len(q))
    face, (s, t) = dice.choice(len(q), n, p=area / area.sum()), dice.uniform(size=(2, n))
    share = np.stack([(1 - s) * (1 - t), s * (1 - t), s * t, (1 - s) * t], 1)
    turn, lean = dice.uniform(0, 2 * np.pi, n), dice.uniform(-0.7, 0.7, n)
    x = np.stack([np.cos(turn), 0 * turn, np.sin(turn)], 1) * wide / 2
    up = np.sin(lean)[:, None] * np.stack([-np.sin(turn), 0 * turn, np.cos(turn)], 1)
    y = (up + np.cos(lean)[:, None] * (0, 1, 0)) * wide / 2
    at = np.einsum("nk,nkd->nd", share, q[face])
    cards = np.stack([at - x - y, at + x - y, at + x + y, at - x + y], 1)
    cards[..., 1] = np.maximum(cards[..., 1], q[..., 1].min())
    return cards, face, share


def rock(w: float, d: float, h: float, color: tuple) -> Faces:
    """A stone between a ball and a block, with a flat foot and a round top. A high one gets narrower to its top."""
    dice, n = _dice(w, d, h, *color), round(float(np.clip(5 * max(w, d, h), 30, 80)))
    k = (
        np.arange(n) + 0.5
    )  # corners in even directions: by chance alone, one stone gets a needle and one a flat cut
    y, a = 1 - 2 * k / n, 2.4 * k + dice.uniform(0, 2 * np.pi)
    p = np.stack([np.sin(a) * np.sqrt(1 - y * y), y, np.cos(a) * np.sqrt(1 - y * y)], 1)
    p += dice.normal(0, 0.09, (n, 3))
    p *= dice.uniform(0.9, 1, (n, 1)) / (np.abs(p) ** 3).sum(1, keepdims=True) ** (1 / 3)
    p[:, 1] = np.maximum(p[:, 1], -0.6)
    p[:, [0, 2]] *= 1 - 0.13 * min(1.6, h / max(w, d)) * (p[:, 1:2] + 1)
    return _filled(faces(p[ConvexHull(p).simplices][:, [0, 1, 2, 2]], color), w, d, h)


def needles(w: float, d: float, h: float, color: tuple) -> Faces:
    """Sharp points of different heights that lean a little to the outside. The highest one stands in the middle."""
    dice, out = _dice(w, d, h, *color), []
    for i in range(12):
        far = float(dice.uniform(0.3, 0.8)) if i else 0.0
        tall = float(dice.uniform(0.45, 0.9)) * (1.1 - 0.7 * far) if i else 1.0
        q, c = _turned([(0, 0), (0.2 if i else 0.26, 0), (0, tall)], 6, color)
        way = np.array([math.sin(2.4 * i), 0, math.cos(2.4 * i)]) * far
        out.append((q + way * (1 + 0.3 * q[..., 1:2]), c))
    return _filled(join(*out), w, d, h)


def rings(w: float, d: float, h: float, color: tuple) -> Faces:
    """Round steps that get narrower to the top."""
    n = int(np.clip(round(h / 2.2), 3, 12))
    r, line = 1 - 0.72 * (np.arange(n) / n) ** 1.2, [(0.0, 0.0)]
    for i in range(n):
        line += [(r[i], i), (r[i], i + 1)]
    return _filled(_turned([*line, (0, n)], 24, color), w, d, h)


def lamp(w: float, d: float, h: float, color: tuple) -> Faces:
    return _filled(_turned([(0, 0), (0.42, 0), (0.5, 1), (0, 1)], 8, color), w, d, h)


def _beam(turn: float, wide: float, far: Sequence, low: float, high: float, color: tuple) -> Faces:
    """A closed box that points away from the axle of a wheel. far: where it begins and ends."""
    q, c = box(wide, far[1] - far[0], low, high, color)
    q = np.concatenate([q, q[-1:, ::-1] * (1, 0, 1) + (0, low, 0)])
    return turned((np.add(q, (0, 0, sum(far) / 2)), np.concatenate([c, c[-1:]])), turn)


def _upright(got: Faces, w: float, d: float, h: float) -> Faces:
    """A flat round thing that looks to the front."""
    q, c = got
    return _filled((np.stack([q[..., 0], -q[..., 2], q[..., 1]], -1), c), w, d, h)


def disk(w: float, d: float, h: float, color: tuple) -> Faces:
    return _upright(_turned([(0, 0), (1, 0), (1, 1), (0, 1)], 20, color), w, d, h)


def sails(w: float, d: float, h: float, color: tuple) -> Faces:
    """Four arms around an axle, each with a cloth. None hangs before the door of the mill."""
    arms = [_beam(45 + 90 * i, 0.06, (0, 1), 0.2, 0.7, color) for i in range(4)]
    cloths = [_beam(45 + 90 * i, 0.26, (0.28, 0.98), 0.35, 0.55, color) for i in range(4)]
    axle = _turned([(0, 0), (0.1, 0), (0.1, 1), (0, 1)], 10, color)
    return _upright(join(*arms, *cloths, axle), w, d, h)


def wheel(w: float, d: float, h: float, color: tuple) -> Faces:
    """Two rims with eight spokes each, boards between them for the water, and an axle."""
    rims = [
        _turned([(0.84, a), (1, a), (1, b), (0.84, b), (0.84, a)], 24, color)
        for a, b in ((0, 0.16), (0.84, 1))
    ]
    spokes = [
        _beam(45 * i, 0.09, (0.05, 0.86), a, a + 0.1, color) for i in range(8) for a in (0.03, 0.87)
    ]
    boards = [_beam(22.5 * i + 11, 0.03, (0.8, 0.99), 0.02, 0.98, color) for i in range(16)]
    axle = _turned([(0, -0.1), (0.13, -0.1), (0.13, 1.1), (0, 1.1)], 10, color)
    return _upright(join(*rims, *spokes, *boards, axle), w, d, h)


def _blob(at: Sequence, size: Sequence, color: tuple) -> Faces:
    """A ball at its place: its middle, and its width, height and depth."""
    q, c = _ball(12, 8, color)
    return q * np.divide(size, 2) + at, c


def _limb(low: Sequence, high: Sequence, thin: float, thick: float, color: tuple) -> Faces:
    """A leg, an arm or a tail between two places, thin at its low end."""
    q, c = _turned([(0, 0), (thin, 0), (thick, 1), (0, 1)], 8, color)
    return q * (1, 0, 1) + low + q[..., 1:2] * np.subtract(high, low), c


def _tube(line: Sequence, n: int, color: tuple) -> Faces:
    """A closed round body along a bent line from the tail to the muzzle. For each ring: its place to the front and up, and its half width and half height."""
    z, y, wide, high = np.array(line, float).T
    way = np.gradient(np.stack([z, y], 1), axis=0)
    way /= np.linalg.norm(way, axis=1)[:, None]
    a = np.arange(n + 1) / n * 2 * np.pi
    x = np.outer(wide, np.sin(a))
    up = y[:, None] + np.outer(high * way[:, 0], np.cos(a))
    p = np.stack([x, up, z[:, None] - np.outer(high * way[:, 1], np.cos(a))], -1)
    q = np.concatenate([np.stack([u[1:], u[:-1], v[:-1], v[1:]], 1) for u, v in pairwise(p)])
    return q, np.tile(np.array(color, float), (len(q), 1))


BODY = [
    *((-1.0, 0.72, 0, 0), (-0.97, 0.72, 0.15, 0.17), (-0.82, 0.71, 0.26, 0.28)),
    *((-0.5, 0.68, 0.31, 0.31), (-0.1, 0.63, 0.31, 0.32), (0.25, 0.65, 0.3, 0.35)),
    (0.48, 0.74, 0.27, 0.37),
]
HEAD = [  # with the neck
    *((0.66, 0.92, 0.21, 0.29), (0.78, 1.08, 0.18, 0.22), (0.92, 1.16, 0.19, 0.19)),
    *((1.08, 1.12, 0.16, 0.16), (1.24, 1.05, 0.13, 0.13), (1.34, 1.02, 0.1, 0.1)),
    (1.37, 1.01, 0, 0),
]
FOOT = [(0, 0), (0.08, 0), (0.08, 0.07), (0.06, 0.13)]
FORE = [*FOOT, (0.075, 0.38), (0.12, 0.62), (0.1, 0.78), (0, 0.8)]
HIND = [*FOOT, (0.075, 0.33), (0.16, 0.56), (0.17, 0.74), (0, 0.86)]
EAR = [(0, 0), (0.05, 0), (0.055, 0.06), (0.02, 0.13), (0, 0.13)]


def beast(w: float, d: float, h: float, color: tuple) -> Faces:
    """An animal on four legs. A fat one has round legs too, and a heavy head on a short neck."""
    fat = math.sqrt((w / 0.62) / (d / 2.5))
    wide, high = fat**-0.7, fat**0.5
    out = [_tube([*BODY, *((z, y, a * wide, b * high) for z, y, a, b in HEAD)], 12, color)]
    for x in (-0.19, 0.19):
        for line, at, bend in (
            (HIND, (x, 0, -0.68), (0, -0.09, 0.03)),
            (FORE, (x, 0, 0.4), (0, 0.03, 0)),
            (EAR, (0.6 * x * wide, 1.14 + 0.14 * high, 0.87), (0, 0, 0)),
        ):
            q, c = _turned(line, 8, color)
            way = np.interp(q[..., 1], (0, 0.33, 0.6), bend)
            out.append((np.stack([q[..., 0] / fat, q[..., 1], q[..., 2] * fat + way], -1) + at, c))
    out.append(_limb((0, 0.24, -1.1), (0, 0.84, -0.94), 0.055, 0.03, color))  # the tail
    return _filled(join(*out), w, d, h)


def figure(w: float, d: float, h: float, color: tuple) -> Faces:
    line = [(0, 0), (0.2, 0), (0.16, 0.3), (0.13, 0.55), (0.19, 0.74), (0.17, 0.8), (0.05, 0.86)]
    q, c = _turned([*line, (0, 0.86)], 14, color)
    arms = [_limb((x, 0.42, 0.06), (0.8 * x, 0.77, 0), 0.045, 0.06, color) for x in (-0.24, 0.24)]
    return _filled(
        join((q * (1, 1, 0.75), c), *arms, _blob((0, 0.92, 0.01), (0.15, 0.17, 0.17), color)),
        *(w, d, h),
    )


def flag(w: float, _: float, h: float, color: tuple) -> Faces:
    """A pole at x = 0, and a cloth of this width that the wind holds to its right side."""
    r = min(0.12, 0.02 * h)
    x, tall = np.linspace(0, 1, 6), min(0.65 * w, 0.45 * h)
    z, sink = 0.09 * w * np.sin(5.2 * x) * x, 0.1 * w * x
    low, high = (np.stack([x * w, y - sink, z], 1) for y in (h - tall, h))
    front = np.stack([low[:-1], low[1:], high[1:], high[:-1]], 1)
    cloth = np.concatenate([np.add(front, (0, 0, 0.02)), np.add(front[:, ::-1], (0, 0, -0.02))])
    return join(
        _turned([(0, 0), (r, 0), (0.8 * r, h), (0, h)], 6, POLE),
        (cloth, np.tile(np.array(color, float), (len(cloth), 1))),
    )


FORMS: dict[str, Callable[[float, float, float, tuple], Faces]] = {
    f.__name__: f
    for f in (
        *(crown, trunk, rock, needles, rings, flag, lamp),
        *(disk, wheel, sails, ball, beast, figure),
    )
}


def _carries(part: dict, parts: list[dict]) -> bool:
    """What stands below leaves and reaches them is the trunk of a tree."""
    if part["form"] not in ("cylinder", "cone"):
        return False
    foot = float(part["up"])
    top = foot + float((*part["size"], 1, 1)[2])
    return any(
        p["form"] == "crown"
        and foot < float(p["up"]) < top + 0.5
        and math.dist(part["at"], p["at"]) < 0.4 * float(p["size"][0])
        for p in parts
    )


def grown(parts: list[dict]) -> list[dict]:
    """The parts as they are built: each tree gets a real trunk. A house in a tree keeps its round wall."""
    if any(p["form"] == "door" for p in parts):
        return parts
    return [{**p, "form": "trunk"} if _carries(p, parts) else p for p in parts]


def surface(part: dict, parts: list[dict]) -> int:
    """The look of a part up close."""
    if _carries(part, parts):
        return WOOD
    if part["form"] == "box" and {p["form"] for p in parts} == {"box", "rock"}:
        return STONE  # an altar among standing stones is no masonry
    return SURFACE.get(part["form"], PLAIN if part["form"] in FORMS else 0)
