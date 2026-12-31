"""The bodies of a planned place, made of four-cornered faces in meters: what the painter's drawing shows, and what a visitor can walk around."""

import math
from collections.abc import Callable
from itertools import pairwise
from typing import NamedTuple

import numpy as np

from city import crafts, small, wild
from city.materials import rgb
from city.small import Faces, box, faces, join, ring, turned
from city.woods import CROWN, FIR, HIGH, PALM, ROUND, SLIM

TRUNK, DOOR = (112, 88, 66), (74, 58, 48)
LEAVES = {ROUND: (112, 142, 76), SLIM: (78, 106, 72), PALM: (118, 146, 78), FIR: (72, 106, 80)}


class Body(NamedTuple):
    q: np.ndarray  # (n, 4, 3) corners
    colors: np.ndarray  # (n, 3)
    part: np.ndarray  # (n,) number of the part that each face belongs to
    on: np.ndarray  # (n,) what it looks like up close (wild.py)


def corners(w: float) -> int:
    """Corners of a round body."""
    return 10 if w < 6 else 16 if w < 14 else 24


def _gable(w: float, d: float, h: float, color: tuple) -> Faces:
    turn, x, z = (0, w / 2, d / 2) if w >= d else (90, d / 2, w / 2)
    ends = [[(s, 0, -z), (s, 0, z), (s, h, 0), (s, h, 0)] for s in (-x, x)]
    sides = [[(-x, 0, s), (x, 0, s), (x, h, 0), (-x, h, 0)] for s in (-z, z)]
    return turned(faces(ends + sides, color, (0, h / 3, 0)), turn)


def _pyramid(w: float, d: float, h: float, color: tuple) -> Faces:
    c = _foot(w, d)
    top = (0, h, 0)
    return faces(
        [(a, b, top, top) for a, b in zip(c, c[1:] + c[:1], strict=True)], color, (0, h / 4, 0)
    )


def _hip(w: float, d: float, h: float, color: tuple) -> Faces:
    """A roof that slopes to all four sides, with a short ridge along its longer side."""
    turn, x, z = (0, w / 2, d / 2) if w >= d else (90, d / 2, w / 2)
    a, b, c, e = _foot(2 * x, 2 * z)
    left, right = (z - x, h, 0), (x - z, h, 0)
    sides = [(a, b, right, left), (b, c, right, right), (c, e, left, right), (e, a, left, left)]
    return turned(faces(sides, color, (0, h / 4, 0)), turn)


def _slope(w: float, d: float, h: float, color: tuple) -> Faces:
    """A roof that is low at its front and high at its back."""
    a, b, c, e = _foot(w, d)
    up, over = (-w / 2, h, -d / 2), (w / 2, h, -d / 2)
    return faces(
        [(c, e, up, over), (a, b, over, up), (e, a, up, up), (b, c, over, over)],
        color,
        (0, h / 3, 0),
    )


def opening(w: float, h: float) -> float:
    """Half of the width of an arched opening."""
    return min(0.3 * w, 0.42 * h)


def _arch(w: float, d: float, h: float, color: tuple) -> Faces:
    r = opening(w, h)
    low = max(0.0, 0.86 * h - r)  # where its round part begins
    a = np.linspace(0, math.pi, 9)
    x, y = -r * np.cos(a), low + r * np.sin(a)
    side = w / 2 - r
    over, under = [], []
    for i in range(8):
        for z in (-d / 2, d / 2):
            over.append([(x[i], y[i], z), (x[i + 1], y[i + 1], z), (x[i + 1], h, z), (x[i], h, z)])
        ends = ((x[i], y[i]), (x[i + 1], y[i + 1]))
        under.append([(*ends[k], s * d / 2) for k, s in ((0, -1), (1, -1), (1, 1), (0, 1))])
    q, c = faces(under, color, (0, low, 0))
    return join(
        *(turned(box(side, d, 0, h, color), 0, s * (w - side) / 2) for s in (-1, 1)),
        faces(over, color, (0, 0.9 * h, 0)),
        (q[:, ::-1], c),  # these look into the opening
        faces([[(-r, h, -d / 2), (r, h, -d / 2), (r, h, d / 2), (-r, h, d / 2)]], color, (0, 0, 0)),
    )


def _steps(w: float, d: float, h: float, color: tuple) -> Faces:
    n = int(np.clip(round(h / 0.28), 2, 36))
    up, deep = h / n, d / n
    return join(
        *(
            turned(box(w, d - i * deep, i * up, (i + 1) * up, color), 0, 0, -i * deep / 2)
            for i in range(n)
        )
    )


def frame(w: float) -> float:
    """How wide the posts and the beam of a door are."""
    return min(0.35, 0.14 * w)


def _bands(wide: float, deep: float, high: float) -> list[Faces]:
    """The iron bands on a shut door. The page has the same ones on the leaves of an open door (city.js)."""
    n = 2 if wide > 1.6 else 1  # leaves
    at = [(i + 0.5) * wide / n - wide / 2 for i in range(n)]
    rows = (0.3, high - 0.52) if high > 1.4 else ()
    return [
        turned(box(wide / n - 0.1, deep, y, y + 0.14, crafts.IRON), 0, x) for x in at for y in rows
    ]


def _door(w: float, d: float, h: float, color: tuple) -> Faces:
    """The leaf of a door between two posts, under a beam. One half of it lies in the wall."""
    post, dark = frame(w), tuple(0.6 * v for v in color)
    inner = w - 2 * post
    under = np.add(_foot(inner, d), (0, h - post, 0))
    return join(
        box(inner, 0.4 * d, 0, h - post, color),
        box(inner, d, h - post, h, dark),
        faces([under], dark, (0, h, 0)),
        *(turned(box(post, d, 0, h, dark), 0, s * (w - post) / 2) for s in (-1, 1)),
        *_bands(inner, 0.4 * d + 0.03, h - post),
    )


FORMS: dict[str, Callable[[float, float, float, tuple], Faces]] = {
    "box": lambda w, d, h, c: box(w, d, 0, h, c),
    "gable": _gable,
    "hip": _hip,  # this one and the next only in the answers of apart.py
    "slope": _slope,
    "pyramid": _pyramid,
    "arch": _arch,
    "steps": _steps,
    "door": _door,
    "cylinder": lambda w, _, h, c: join(
        ring(corners(w), 0, h, 0.5, 0.5, c), ring(corners(w), h, h, 0.5, 0, c)
    ),
    "cone": lambda w, _, h, c: ring(corners(w), 0, h, 0.5, 0, c),
    "dome": lambda w, _, h, c: small.dome(corners(w), 0, h, 0.5, c),
    **wild.FORMS,
    **crafts.FORMS,
}
ROUNDS = ("cylinder", "cone", "dome")


def _foot(w: float, d: float) -> list:
    return [(-w / 2, 0, -d / 2), (w / 2, 0, -d / 2), (w / 2, 0, d / 2), (-w / 2, 0, d / 2)]


def size(part: dict) -> list[float]:
    """Width, depth and height that can be built. A model can answer anything."""
    return [min(200.0, max(0.3, abs(float(v)))) for v in (*part["size"], 1, 1, 1)[:3]]


def body(part: dict) -> Faces:
    """One part, with its foot at height 0. One that hangs above the ground also has a lower side. The wild forms and the fine ones have it where somebody sees it."""
    w, d, h = size(part)
    form = part["form"] if part["form"] in FORMS else "box"
    got = FORMS[form](w, d, h, rgb(part["color"]))
    if form in ROUNDS:
        got = got[0] * (w, 1, d), got[1]
    if float(part["up"]) > 0.3 and form not in (
        "arch",
        "steps",
        "door",
        *wild.FORMS,
        *crafts.FORMS,
    ):
        color = rgb(part["color"])
        low = (
            ring(corners(w), 0, 0, 0.5, 0, color)[0] * (w, 1, d)
            if form in ROUNDS
            else np.array([_foot(w, d)])
        )
        got = join(got, faces(low, color, (0, 1, 0)))
    return got


def whole(mark: dict) -> Body:
    """All parts of a landmark, turned, with its foot at height 0 around (0, 0)."""
    got, part, on = [], [], []
    for n, p in enumerate(wild.grown(mark["parts"])):
        x, y = (*p["at"], 0, 0)[:2]
        q, c = body(p)
        up = max(0.0, float(p["up"]))
        one = np.add(_turn(q, float(p["turn"] or 0)), (x, up, -y))
        if under := p.get("under"):
            one, c = crafts.cleared((one, c), up + size(p)[2], under)
        got.append((one, c))
        part.append(np.full(len(one), n))
        if p["form"] in crafts.FORMS:
            looks = crafts.surface(p, c, rgb(p["color"]))
        else:
            looks = np.full(len(one), wild.surface(p, mark["parts"]))
        on.append(np.where((c == crafts.IRON).all(1), wild.METAL, looks))
    q, c = join(*got)
    return Body(_turn(q, float(mark["turn"])), c, np.concatenate(part), np.concatenate(on))


def _turn(q: np.ndarray, turn: float) -> np.ndarray:
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    x, z = q[..., 0], q[..., 2]
    return np.stack([x * c + z * s, q[..., 1], z * c - x * s], -1)


def slab(a: tuple, b: tuple, wide: float, low: float, high: float, color: tuple) -> Faces:
    """A long box between two places on the ground: x, z."""
    turn = -math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    return turned(
        box(math.dist(a, b), wide, low, high, color), turn, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    )


def tower(side: float, high: float, color: tuple, rounded: bool) -> Faces:
    if not rounded:
        return box(side, side, 0, high, color)
    return join(
        ring(16, 0, high, side / 2, side / 2, color), ring(16, high, high, side / 2, 0, color)
    )


def gate(wide: float, thick: float, high: float, color: tuple) -> Faces:
    return _arch(wide, thick, high, color)


def house(row: dict, wall: tuple, roof: tuple) -> Faces:
    """A plain house with a door. The painter gives it its windows."""
    w, d, high = row["front"], row["deep"], row["eave"]
    door = small.panes([(0, 0)], 1.3, 2.2, d / 2 + 0.05, DOOR)
    if row["roof"] == "pitched":
        return join(small.gable(w, d, high, row["rise"] * d / 2, wall, roof), door)
    flat = join(box(w, d, 0, high, wall), box(w - 0.8, d - 0.8, high, high + 0.02, roof), door)
    if row["roof"] == "dome":
        r = 0.36 * min(w, d)
        q, c = small.dome(10, 0, r, r, roof)
        return join(flat, (np.add(q, (0, high, 0)), c))
    return flat


def grown(kind: int, size: float) -> Faces:
    """A tree as the page draws it: its crown is a pile of rings (woods.CROWN)."""
    high, color = HIGH[kind] * size, LEAVES[kind]
    rings = [(y * high, r * high) for y, r in CROWN[kind]]
    n = 7 if kind != ROUND else 9
    low = max(0.0, rings[0][0] - 0.12 * high)
    crown = [(low, 0.55 * rings[0][1]), *rings, (high, 0)]
    trunk = ring(5, 0, rings[0][0] + 0.02, 0.035 * high + 0.1, 0.03 * high + 0.08, TRUNK)
    sides = [ring(n, a, b, r, s, color) for (a, r), (b, s) in pairwise(crown)]
    return join(trunk, *sides)
