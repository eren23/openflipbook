"""Real windows where the painter painted some: glass, a frame around it and a sill, a little before the wall.

Up close a painted window is a dark spot of a few points. Its place and its size are right, because the painting and the walk have one plan.
"""

import math
from collections.abc import Iterator
from itertools import pairwise
from typing import Any, NamedTuple

import cv2
import numpy as np
from scipy import ndimage as nd

from city import wild

PER = 14.0  # pixels for each meter of a flat wall
WIDE, HIGH = (0.75, 3.2), (1.3, 5.5)  # a window, in meters
BOARD, OUT, PANE = 0.14, 0.1, 0.04  # the frame: its width, how far it stands out, and its glass
LIT = 0.75  # this share of the windows is lit in the evening


class Window(NamedTuple):
    x: float  # its middle, in meters from the left end of the wall
    y: float  # its lower edge, in meters above the lower end of the wall
    w: float
    h: float
    arch: bool | None  # None: the eaves hide its top
    color: tuple  # around it
    on: int = 0  # the wall


class Wall(NamedTuple):
    faces: np.ndarray  # from left to right for somebody who looks at it
    left: np.ndarray  # where each of them begins, in meters
    art: np.ndarray
    known: np.ndarray  # how much of each point the painting shows


def _box(w: float, h: float) -> np.ndarray:
    return np.ones((max(1, round(h * PER)), max(1, round(w * PER))), np.uint8)


def _around(art: np.ndarray, x: int, y: int, w: int, h: int) -> tuple:
    """The usual color of a ring around a window."""
    near, far = round(0.1 * PER), round(0.35 * PER)
    ring = np.zeros(art.shape[:2], bool)
    ring[max(0, y - far) : y + h + far, max(0, x - far) : x + w + far] = True
    ring[max(0, y - near) : y + h + near, max(0, x - near) : x + w + near] = False
    return tuple(np.median(art[ring], 0).tolist())


def _dark(lum: np.ndarray) -> np.ndarray:
    """1 where a wall is much darker than around it. In the shade a painter gives a window only a dark line and a grey pane: then both are dark. The roof can hide the upper line."""
    light = cv2.morphologyEx(cv2.blur(lum, (3, 3)), cv2.MORPH_CLOSE, _box(3.4, 3.4))
    light = np.minimum(cv2.blur(light, _box(2, 2).shape), 1.15 * np.percentile(lum, 60))
    dark = cv2.morphologyEx((lum < 0.62 * light).astype(np.uint8), cv2.MORPH_CLOSE, _box(0.3, 0.3))
    closed = np.pad(dark, ((1, 0), (0, 0)), constant_values=1)
    grey = nd.binary_fill_holes(closed)[1:] & (lum < 0.88 * light)
    return cv2.morphologyEx(dark | grey.astype(np.uint8), cv2.MORPH_OPEN, _box(0.5, 0.8))


def _alone(lum: np.ndarray, x: int, y: int, w: int, h: int) -> bool:
    """The wall is lighter than this box, on both of its sides and below it."""
    near, far = 1, round(0.35 * PER)
    sides = lum[y : y + h, max(0, x - far) : x - near], lum[y : y + h, x + w + near : x + w + far]
    around = [
        np.percentile(a, 60) for a in (*sides, lum[y + h + near : y + h + far, x : x + w]) if a.size
    ]
    return min(around, default=0) > 1.2 * np.median(lum[y : y + h, x : x + w])


def _form(spot: np.ndarray) -> tuple[float, bool]:
    """How well a dark spot fills a rectangle or an arch, and if the arch fits better."""
    (h, w), rise = spot.shape, min(spot.shape) / 2
    y, x = np.mgrid[:h, :w] + 0.5
    bow = (y > rise) | (np.hypot(2 * x / w - 1, y / rise - 1) <= 1)
    square, arch = float(spot.mean()), float((spot & bow).sum() / (spot | bow).sum())
    return max(square, arch), arch > square


def find(art: np.ndarray, known: np.ndarray | None = None, on: int = 0) -> list[Window]:
    """The windows in the flat picture of a wall: dark spots of the right form and size, with the wall beside and below them. known: 0 where the painting shows nothing of the wall."""
    (high, wide), out, eave = art.shape[:2], [], round(0.25 * PER)
    known = np.ones((high, wide)) if known is None else known
    lum = (art @ (0.3, 0.59, 0.11)).astype(np.float32)
    _, number, boxes, _ = cv2.connectedComponentsWithStats(_dark(lum))
    for n, (x, y, w, h, _) in enumerate(boxes[1:].tolist(), 1):
        if cut := y < 2:  # it ends below the eaves
            y, h = eave, h + y - eave
        a, b = w / PER, h / PER
        beside = x > 1 and x + w < wide - 1 and y + h < high - 2
        if not (beside and WIDE[0] < a < WIDE[1] and HIGH[0] < b < HIGH[1] and 0.9 < b / a < 5):
            continue
        here = np.s_[y : y + h, x : x + w]
        full, arch = _form(number[here] == n)
        if full > 0.8 and known[here].mean() > 0.5 and _alone(lum, x, y, w, h):
            at = (x + w / 2) / PER, (high - y - h) / PER
            out.append(Window(*at, a, b, None if cut else arch, _around(art, x, y, w, h), on))
    return out


def even(found: list[Window]) -> list[Window]:
    """Windows of one size belong together: they get one size, one form, and one height in each row. One that comes alone is a shadow or a stain: a real one is also on the other sides, because they take their look from the painted side."""
    left, out = sorted(found, key=lambda p: -p.w * p.h), []
    while left:
        one = left[0]
        same = [
            p for p in left if max(abs(math.log(p.w / one.w)), abs(math.log(p.h / one.h))) < 0.3
        ]
        left = [p for p in left if p not in same]
        if len(same) < 2:
            continue
        w, h = np.median([(p.w, p.h) for p in same], 0).tolist()
        tops = [p.arch for p in same if p.arch is not None]
        arch = 2 * sum(tops) > len(tops)
        for p in same:
            row = [o.y for o in same if o.on == p.on and abs(o.y - p.y) < 0.4]
            out.append(p._replace(y=float(np.median(row)), w=w, h=h, arch=arch))
    return out


def walls(of: np.ndarray, sheet: Any, paint: Any, plain: np.ndarray) -> Iterator[Wall]:
    """Each standing surface as one flat picture. of: the surface of each face, plain: the faces that a mason built."""
    stand = plain & (np.abs(sheet.out[:, 1]) < 0.2)
    for s in np.unique(of[stand]):
        f = np.flatnonzero((of == s) & stand)
        f = f[np.argsort(np.arctan2(sheet.out[f, 0], sheet.out[f, 2]))]
        (wide, high), most = sheet.size[f].T, sheet.size[f, 1].max()
        if wide.sum() < 2 or most < 2.5 or high.min() < 0.8 * most:
            continue
        size = [(max(1, round(w * PER)), round(most * PER)) for w in wide]
        art, known = (
            np.concatenate([_flat(sheet.own(a, i), n) for i, n in zip(f, size, strict=True)], 1)
            for a in (paint.tex, paint.known.astype(np.float32))
        )
        yield Wall(f, np.cumsum([0, *wide]), art, known)


def _flat(picture: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return cv2.resize(picture, size, interpolation=cv2.INTER_AREA)


def _spot(wall: Wall, sheet: Any, x: float, y: float) -> np.ndarray | None:
    """The place in the world of a point of the wall. None: the wall has no face there."""
    k = int(np.clip(np.searchsorted(wall.left, x) - 1, 0, len(wall.faces) - 1))
    i, a = wall.faces[k], x - wall.left[k]
    if cv2.pointPolygonTest(sheet.corners[i].astype(np.float32), (a, y), True) < -0.05:
        return None
    return sheet.zero[i] + a * sheet.u[i] + y * sheet.v[i]


def rim(w: float, h: float, rise: float, more: float = 0) -> np.ndarray:
    """The line around an opening from its left foot over the top to its right foot. rise: how high its bow is, 0: it is flat."""
    r = w / 2 + more
    if not rise:
        return np.array([(-r, 0), (-r, h + more), (r, h + more), (r, 0)])
    a = np.linspace(np.pi, 0, 9 if w < 3 else 17)
    bow = np.stack([r * np.cos(a), h - rise + (rise + more) * np.sin(a)], 1)
    return np.concatenate([[(-r, 0)], bow, [(r, 0)]])


def band(line: np.ndarray, a: float, to: np.ndarray, b: float) -> list:
    """Faces between two lines. a, b: how far each one is before the wall."""
    return [
        [(*p, a), (*q, a), (*s, b), (*r, b)]
        for (p, q), (r, s) in zip(pairwise(line), pairwise(to), strict=True)
    ]


def pane(w: float, h: float, arch: bool, back: float) -> tuple[np.ndarray, np.ndarray]:
    """Faces of the glass and of its frame: right, up and out from the middle of the lower edge. back: how far the wall can lie behind."""
    rise = min(w, h) / 2 if arch else 0
    line, wide = rim(w, h, rise), rim(w, h, rise, BOARD)
    foot = line * (1, 0)
    glass = band(foot, PANE, line, PANE)
    frame = [
        *band(line, OUT, wide, OUT),
        *band(line, PANE, line, OUT),
        *band(wide, OUT, wide, back),
    ]
    r, low, out = w / 2 + BOARD + 0.06, -BOARD, OUT + 0.08
    ends = [(-r, low), (-r, 0), (r, 0), (r, low), (-r, low)]
    frame += [*band(np.array(ends), out, np.array(ends), back)]
    frame += [[(-r, low, out), (r, low, out), (r, 0, out), (-r, 0, out)]]
    keep = [f for f in glass if abs(f[1][0] - f[0][0]) > 1e-6]
    return np.array(keep), np.array(frame)


def _stand(wall: Wall, sheet: Any, p: Window) -> tuple[np.ndarray, np.ndarray, float] | None:
    """Where a window stands: the middle of its lower edge, its ways to the right, up and out, and how far the wall goes back behind it. A round wall is a little behind both sides."""
    x = p.x + (p.w / 2 + BOARD) * np.linspace(-1, 1, 9)
    x = np.clip(x, wall.left[0], wall.left[-1])
    low, top = ([_spot(wall, sheet, a, p.y + b) for a in x] for b in (0.0, p.h))
    if any(q is None for q in (*low, *top)):
        return None
    middle, right, up = low[4], low[-1] - low[0], top[4] - low[4]
    ways = np.stack([v / np.linalg.norm(v) for v in (right, up, np.cross(right, up))])
    before = [float((q - middle) @ ways[2]) for q in (*low, *top)]
    return middle + max(before) * ways[2], ways, min(before) - max(before)


def _beside(q: np.ndarray, doors: np.ndarray) -> bool:
    """A dark spot at a door belongs to the door: its arch, or its shadow."""
    low, high = q.min((0, 1)), q.max((0, 1))
    a, b = doors.min(1), doors.max(1)
    return bool((np.maximum(np.maximum(a - high, low - b), 0).max(1) < 0.5).any())


def built(
    q: np.ndarray, of: np.ndarray, sheet: Any, paint: Any, body: Any, other: np.ndarray
) -> tuple:
    """All windows of a body: their corners, the place of each corner in the picture of a window, and its surface (wild.py). other: faces that no window may touch. For glass: how long it stays lit, and how many pictures lie side by side and one above the other. For a frame: its color."""
    all_ = list(walls(of, sheet, paint, body.on == 0))
    found: dict[int, list[Window]] = {}
    for k, wall in enumerate(all_):
        found.setdefault(int(body.part[wall.faces[0]]), []).extend(find(wall.art, wall.known, k))
    doors, dice = np.concatenate([q[body.on == wild.WOOD], other]), np.random.default_rng(len(q))
    corners, spots, kinds = [np.zeros((0, 4, 3))], [np.zeros((0, 4, 2))], [np.zeros((0, 4))]
    for p in (p for same in found.values() for p in even(same)):
        here = _stand(all_[p.on], sheet, p)
        if not here:
            continue
        (zero, ways, back), late = here, dice.uniform(0.55, 1) * (dice.random() < LIT)
        glass, frame = pane(p.w, p.h, p.arch, back - 0.02)
        at = zero + np.concatenate([glass, frame]) @ ways
        if len(doors) and _beside(at, doors):
            continue
        cells = [max(1, round(m / 1.1)) for m in (p.w, p.h)]
        color = np.clip(np.multiply(p.color, 1.12), 0, 255)
        spot = np.concatenate([glass[..., :2] / (p.w, -p.h) + (0.5, 1), 0 * frame[..., :2]])
        look = [(wild.GLASS, round(255 * late ** (1 / 2.2)), *cells)] * len(glass)
        corners.append(at)
        spots.append(spot)
        kinds.append(np.array([*look, *[(wild.FRAME, *color)] * len(frame)]))
    return tuple(np.concatenate(a) for a in (corners, spots, kinds))
