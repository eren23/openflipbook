"""A building as a list of simple parts: its bodies for the outline and the floors, and its shapes for the kit of the page (kinds.mjs), with doors and windows on their walls and in the colors of the painting.

A part has: what, form, on (its surface), color, count, at (meters to the east and to the north), size (width, depth, height), up, turn (degrees against the clock, 0: it looks to the painter in the south).
"""

import math
from collections.abc import Sequence
from typing import Any, NamedTuple

import numpy as np

from city import forms, pictures
from city.drawn import Sheet, normals
from city.dressed import inner
from city.fit import Camera
from city.masks import K
from city.materials import bright, hexa
from city.slim import write
from city.small import coded

FLAT = ("door", "window")
ROOFS = ("gable", "hip", "slope", "pyramid", "cone", "dome", "awning")
BLOCKS = ("box", "cylinder", "arch")
ROWS = (*FLAT, "arch", "plants", "goods")  # a row of these is one shape of the page
REACH = 1.3  # meters: so far from its wall a painter's door may be read
BEAM = "#6e5436"


# ---- places
def beside(p: dict, right: float, back: float = 0.0) -> list[float]:
    """A place next to the middle of a part, as the part is turned."""
    c, s = math.cos(math.radians(p["turn"])), math.sin(math.radians(p["turn"]))
    return [p["at"][0] + right * c - back * s, p["at"][1] + right * s + back * c]


def front(turn: float) -> np.ndarray:
    """Where a part with this turn looks: to the east and to the north."""
    return np.array([math.sin(math.radians(turn)), -math.cos(math.radians(turn))])


def within(p: dict, at: Sequence[float]) -> bool:
    """Does this place lie in the ground plan of a part?"""
    far, out = np.subtract(at, p["at"]), front(p["turn"])
    u, v = abs(far @ (-out[1], out[0])), abs(far @ out)
    w, d = p["size"][:2]
    return math.hypot(u, v) < w / 2 if p["form"] in forms.ROUNDS else u < w / 2 and v < d / 2


def top(p: dict) -> float:
    return p["up"] + p["size"][2]


# ---- bodies
def row(p: dict) -> list[dict]:
    """A row of posts or stalls as single parts. A thin gable is no part: this wall comes with its roof. A heap of stones or fish is a block, because the goods of the page are barrels and sacks."""
    n = int(min(40, max(1, round(p["count"]))))
    w, d, h = (min(200.0, max(0.1, abs(v))) for v in p["size"])
    if p["form"] == "gable" and min(w, d) < 1:
        return []
    color = hexa(forms.rgb(p["color"]))  # the page knows only codes, and an answer can say "red"
    p = {**p, "count": n, "size": [w, d, h], "color": color}
    if p["form"] == "goods" and p["on"] in ("stone", "brick", "metal"):
        p["form"] = "box"
    if n == 1 or p["form"] in ROWS:
        return [p]
    one = 0.9 * w / n if p["form"] in ROOFS else min(0.9 * w / n, max(d, 0.3))
    return [{**q, "size": [one, d, h]} for q in _apart(p)]


def _apart(p: dict) -> list[dict]:
    """The single ones of a row, side by side."""
    n, (w, d, h) = p["count"], p["size"]
    places = [beside(p, ((i + 0.5) / n - 0.5) * w) for i in range(n)]
    return [{**p, "count": 1, "at": at, "size": [w / n, d, h]} for at in places]


def fall(p: dict) -> float:
    """How much lower the front of an awning is than its back. One that hangs on a wall has no other height."""
    _, d, h = p["size"]
    return h if p["up"] >= 1 else min(h, max(0.3, 0.25 * d))


def plain(p: dict) -> list[dict]:
    """A part as bodies that forms.py knows. A crane is too thin for an outline."""
    if p["form"] == "crane":
        return []
    if p["form"] == "arch":
        return _apart(p)
    if p["form"] == "awning":
        (w, d, h), low = p["size"], fall(p)
        return [{**p, "form": "slope", "size": [w, d, low], "up": p["up"] + h - low}]
    return [p if p["form"] in forms.FORMS else {**p, "form": "box"}]


def whole(parts: list[dict]) -> forms.Body:
    """All parts as the painter sees them. The body keeps the numbers of this list."""
    flat = [(n, q) for n, p in enumerate(parts) for q in plain(p)]
    b = forms.whole({"turn": 0, "parts": [q for _, q in flat]})
    return b._replace(part=np.array([n for n, _ in flat])[b.part])


class Fine(NamedTuple):
    """A body in small triangles."""

    p: np.ndarray
    colors: np.ndarray
    out: np.ndarray
    x: np.ndarray
    part: np.ndarray


def fine(b: forms.Body, most: int = 60000) -> Fine:
    """Some points for each meter of all faces."""
    long, high = (
        np.max([np.linalg.norm(b.q[:, i] - b.q[:, j], axis=1) for i, j in ends], 0)
        for ends in (((0, 1), (3, 2)), ((0, 3), (1, 2)))
    )
    per = min(4.0, math.sqrt(most / max(1.0, float((long * high).sum()))))
    p, x, many, at = [], [], [], 0
    for q, n, m in zip(b.q, *(np.ceil(v * per).astype(int) + 1 for v in (long, high)), strict=True):
        u, v = (t.reshape(-1, 1) for t in np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, m)))
        p.append((q[0] * (1 - u) + q[1] * u) * (1 - v) + (q[3] * (1 - u) + q[2] * u) * v)
        a = (at + np.arange(n - 1) + n * np.arange(m - 1)[:, None]).reshape(-1, 1)
        x.append(np.concatenate([np.add(a, t) for t in ((0, 1, n + 1), (0, n + 1, n))]))
        many.append(n * m)
        at += n * m
    return Fine(
        np.concatenate(p),
        np.repeat(np.asarray(b.colors, float), many, 0),
        np.repeat(normals(b.q), many, 0),
        np.concatenate(x),
        np.repeat(b.part, many),
    )


def model(b: forms.Body) -> tuple[bytes, list[float]]:
    """A model file for the floors and the closed places, and its place (fit.place). The page draws the parts and never reads it."""
    f = fine(b)
    low, high = f.p.min(0), f.p.max(0)
    middle = (low + high) / 2
    body = {"P": f.p, "N": f.out, "T": np.zeros((len(f.p), 2)), "X": f.x.ravel()}
    q = [middle[0], middle[2], 0.0, ((high - low) / 2).max(), 1.0, low[1]]
    return write(body, coded(np.full((8, 8, 3), 160, np.uint8), ".jpg")), [float(v) for v in q]


# ---- colors
def shown(cam: Camera, q: np.ndarray, own: np.ndarray) -> np.ndarray:
    """The face that each work pixel of the painting shows, else -1. own: the pixels of this building."""
    s = pictures.larger(cam, K).see(q)
    sheet = Sheet(own.shape[1], own.shape[0])
    sheet.fill(s[..., :2], 1 / s[..., 2])
    return np.where(own, sheet.face, -1)


def _usual(c: np.ndarray) -> str | None:
    """The usual painted color, without the dark lines."""
    return hexa(bright(c, 0.3).round()) if len(c) > 30 else None


def _like(c: np.ndarray, said: np.ndarray) -> str | None:
    """The painted color that is most like the one in the answer. Windows, beams and shadows lie between its pixels. None: the painting has another tint there, so the part is not exactly at its place."""
    if len(c) <= 30:
        return None
    far = np.linalg.norm(c - said, axis=1)
    got = np.median(c[far <= np.quantile(far, 0.2)], 0)
    tint = math.dist(got / got.sum().clip(1), said / said.sum().clip(1))
    return hexa(got.round()) if tint < 0.085 else None


def _owners(b: forms.Body, parts: list[dict]) -> tuple[np.ndarray, np.ndarray]:
    """The part whose color each face shows, and if it is its main color: that of the walls of a block, or of the slopes of a roof. The wall below a gable belongs to the block."""
    up, of = normals(b.q)[:, 1], b.part.copy()
    for n, p in enumerate(parts):
        if p["form"] in ("gable", "slope") and (base := under(p, parts)) is not None:
            of[(b.part == n) & (np.abs(up) < 0.1)] = base
    roof, block = (np.array([p["form"] in kinds for p in parts])[of] for kinds in (ROOFS, BLOCKS))
    return of, np.where(roof, up > 0.1, ~block | (up < 0.5))


def walled(b: forms.Body, parts: list[dict]) -> forms.Body:
    """The same body, with the walls below its gables in the colors of their blocks."""
    of, colors = _owners(b, parts)[0], b.colors.copy()
    for i in np.flatnonzero(of != b.part):
        colors[i] = forms.rgb(parts[of[i]]["color"])
    return b._replace(colors=colors)


Colors = tuple[str | None, str | None]


def painted(cam: Camera, parts: list[dict], own: np.ndarray, art: np.ndarray) -> list[Colors]:
    """Two painted colors for each part: of the walls and of the top of a block, of a roof and of its gable. None: the painting does not show it.
    Parts of one material, with the same surface and the same color in the answer, get one color. A part beside the cut-out of its building has no pixels there."""
    b, k = whole(parts), art.shape[1] // own.shape[1]
    all_ = shown(cam, b.q, np.ones_like(own))
    face = np.where(own, all_, -1)
    seen, mine = (np.bincount(b.part[f[f >= 0]], minlength=len(parts)) for f in (all_, face))
    there = (2 * mine > seen)[b.part]
    face = inner(face)[0]
    y, x = np.nonzero(face >= 0)
    f = np.tile(face[y, x], k * k)
    c = np.concatenate([art[y * k + i, x * k + j] for i in range(k) for j in range(k)]).astype(
        float
    )
    of = [(p["on"], p["color"]) for p in parts]
    (owner, first), got = _owners(b, parts), {}
    for one in set(of):
        here = there & np.array([o == one for o in of])[owner]
        two = [c[(here & g)[f]] for g in (first, ~first)]
        got[one] = _like(two[0], np.array(forms.rgb(one[1]), float)), _usual(two[1])
    return [got[one] for one in of]


# ---- walls
class Wall(NamedTuple):
    middle: np.ndarray  # east, north
    out: np.ndarray  # where it looks
    half: float  # half of its length
    low: float
    high: float
    peak: float  # the top of its gable, else high
    of: int  # the number of its block


def thin(p: dict) -> bool:
    """A sign, a shutter or a flag: a box that has no inside."""
    w, d, _ = p["size"]
    return p["form"] == "box" and min(w, d) <= 0.5 and max(w, d) > 1.6 * min(w, d)


def under(p: dict, parts: list[dict]) -> int | None:
    """The number of the block that carries a roof."""
    near = [
        (abs(top(b) - p["up"]), n)
        for n, b in enumerate(parts)
        if b["form"] in BLOCKS and not thin(b) and within(b, p["at"])
    ]
    best = min(near, default=(9.0, 0))
    return best[1] if best[0] < 0.8 else None


def _along(p: dict) -> np.ndarray:
    """The way of the ridge of a gable roof."""
    w, d, _ = p["size"]
    return front(p["turn"] + 90 if w >= d else p["turn"])


def _sides(parts: list[dict], n: int, roofs: list[dict]) -> list[Wall]:
    """The four walls of a block. The two below the ends of its roof go up to the ridge."""
    b = parts[n]
    w, d, _ = b["size"]
    got = []
    for side, half, far in ((0, w, d), (90, d, w), (180, w, d), (270, d, w)):
        out = front(b["turn"] + side)
        ends = [top(r) for r in roofs if abs(_along(r) @ out) > 0.95]
        middle = b["at"] + out * far / 2
        got.append(Wall(middle, out, half / 2, b["up"], top(b), max([top(b), *ends]), n))
    return got


def walls(parts: list[dict]) -> list[Wall]:
    gables = [(under(p, parts), p) for p in parts if p["form"] == "gable"]
    return [
        w
        for n, b in enumerate(parts)
        if b["form"] == "box" and not thin(b)
        for w in _sides(parts, n, [r for k, r in gables if k == n])
    ]


def _rounds(p: dict, parts: list[dict]) -> list[Wall]:
    """The part of each round wall that is nearest to a door."""
    got = []
    for n, b in enumerate(parts):
        far = np.subtract(p["at"], b["at"])
        if b["form"] in ("cylinder", "dome") and np.hypot(*far) > 0.1:
            out = far / np.hypot(*far)
            wall = b["at"] + out * b["size"][0] / 2
            got.append(Wall(wall, out, 0.0, b["up"], top(b), top(b), n))
    return got


def off(p: dict, w: Wall) -> tuple[float, float]:
    """How far a part lies before a wall, and beside its middle."""
    far = np.subtract(p["at"], w.middle)
    return float(far @ w.out), float(far @ (-w.out[1], w.out[0]))


def _hidden(at: np.ndarray, high: float, of: int, parts: list[dict]) -> bool:
    """Does this place of a wall lie inside of another block? of: the number of its own block."""
    near = [b for n, b in enumerate(parts) if n != of and b["up"] < high < top(b)]
    return any(b["form"] in ("box", "cylinder") and not thin(b) and within(b, at) for b in near)


def _takes(w: Wall, p: dict, parts: list[dict], reach: float = REACH) -> bool:
    """Can this wall carry this door, window or sign?"""
    before, aside = off(p, w)
    middle = p["up"] + p["size"][2] / 2
    if p["form"] == "box":  # a fence stays where it is
        reach = 0.8 if abs(front(p["turn"]) @ w.out) > 0.9 else 0.0
    if abs(before) >= reach or not w.low - 0.3 < middle < w.peak:
        return False
    slim = (w.peak - middle) / (w.peak - w.high) if middle > w.high else 1.0
    at = np.subtract(p["at"], (before - 0.1) * w.out)
    return abs(aside) <= w.half * slim + 0.3 and not _hidden(at, middle, w.of, parts)


def flat_on(w: Wall, p: dict) -> dict:
    """A part flat on a wall, inside its edges."""
    wide, deep, high = p["size"]
    up, aside = p["up"], off(p, w)[1]
    if w.half:
        wide = min(wide, 1.92 * w.half)
        room = w.half - wide / 2
        aside = min(room, max(-room, aside))
    if w.peak == w.high and up + high > w.high - 0.15:  # it does not reach into the roof
        up = max(min(up, w.low + 0.1), w.high - 0.15 - high)
        high = min(high, w.high - 0.15 - up)
    at = w.middle + aside * np.array([-w.out[1], w.out[0]])
    if p["form"] == "box":
        at = at + w.out * deep / 2
    turn = math.degrees(math.atan2(w.out[0], -w.out[1]))
    return {**p, "at": at.tolist(), "up": up, "size": [wide, deep, high], "turn": turn}


def _edge(p: dict, b: dict) -> tuple[float, list[float], float]:
    """The place of a thin part on top of a block: how far it moves, where it is then, and its lower side."""
    out = front(b["turn"])
    way, far = abs(front(p["turn"]) @ out), np.subtract(p["at"], b["at"])
    if 0.3 < way < 0.95 or abs(top(b) - p["up"]) > 0.5:
        return 9.0, [], 0.0
    w, d, _ = p["size"]
    room = np.subtract(b["size"][:2], (w, d) if way > 0.5 else (d, w)).clip(0) / 2
    place = np.array([far @ (-out[1], out[0]), -far @ out])
    here = place.clip(-room, room)
    return math.dist(place, here), beside(b, *here), min(p["up"], top(b))


def _seated(p: dict, parts: list[dict]) -> dict:
    """A parapet stands on the edge of its block and not beside it."""
    if p["form"] != "box" or p["up"] < 1 or min(p["size"][:2]) > 1.2:
        return p
    blocks = [b for b in parts if b is not p and b["form"] == "box"]
    move, at, up = min((_edge(p, b) for b in blocks), default=(9.0, [], 0.0))
    return {**p, "at": at, "up": up} if move < 1.5 else p


def carrier(p: dict, parts: list[dict], sides: list[Wall]) -> Wall | None:
    """The wall that carries a door, a window or a sign. A window far from all walls belongs to one that looks the same way."""
    way = front(p["turn"])
    good = [s for s in sides + _rounds(p, parts) if _takes(s, p, parts)]
    if not good:
        good = [s for s in sides if way @ s.out > 0.9 and _takes(s, p, parts, 99)]
    return min(good, key=lambda s: abs(off(p, s)[0]) - abs(1.5 * way @ s.out), default=None)


def _middle(parts: list[dict]) -> np.ndarray:
    """The middle of all blocks, the large ones first."""
    blocks = [p for p in parts if p["form"] == "box"]
    size = [math.prod(p["size"]) for p in blocks]
    return np.average([p["at"] for p in blocks], 0, size) if blocks else np.zeros(2)


def mount(p: dict, parts: list[dict], sides: list[Wall]) -> dict | None:
    if not (p["form"] in FLAT or thin(p)):
        return p
    w, d, h = p["size"]
    if w < d:
        p = {**p, "size": [d, w, h], "turn": p["turn"] + 90}
    if wall := carrier(p, parts, sides):
        return flat_on(wall, p)
    if p["form"] == "window":
        return None
    away = front(p["turn"]) @ np.subtract(p["at"], _middle(parts)) >= 0
    return p if away or thin(p) else {**p, "turn": p["turn"] + 180}


def mounted(parts: list[dict]) -> list[dict]:
    """Doors, windows and signs lie flat on the nearest wall. An answer is not exact: a door can float before its wall or lie in it.
    A window without a wall is left out. A door without one looks away from the middle of the building."""
    parts = [_seated(p, parts) for p in parts]
    sides = walls(parts)
    return [q for p in parts if (q := mount(p, parts, sides))]


def lit(parts: list[dict]) -> list[dict]:
    """In a plan a lamp can float beside a wall. In the walk it hangs on this wall. One with something below it stays there."""
    sides = walls(parts)

    def hung(p: dict) -> dict:
        half = p["size"][1] / 2
        on = any(abs(top(b) - p["up"]) < 0.6 and within(b, p["at"]) for b in parts if b is not p)
        if p["form"] != "lamp" or p["up"] < 1 or on:
            return p
        near = [w for w in sides + _rounds(p, parts) if _takes(w, p, parts, REACH + half)]
        wall = min(near, key=lambda w: abs(off(p, w)[0]), default=None)
        return (
            p
            if wall is None
            else {**p, "at": (p["at"] - (off(p, wall)[0] - half) * wall.out).tolist()}
        )

    return [hung(p) for p in parts]


# ---- the shapes of the page
class Look(NamedTuple):
    """How a part looks: its own surface, the other one (the top of a block, the wall below a gable), and the block under it."""

    on: dict
    other: dict
    base: dict | None


def _block(p: dict, look: Look) -> dict:
    w, d, h = p["size"]
    out = {"shape": "body", "w": w, "d": d, "h": h, "rows": 0, "trim": False}
    if p["form"] == "cylinder":
        out |= {"r": w / 2, "sides": forms.corners(w)}
    if top(p) < 1.2:
        out["climb"] = 1  # the floors know how high it is
    return out | {"wall": look.on, "lid": look.other}


def _gable(p: dict, look: Look) -> dict:
    """The page adds the edge of the roof to the size of the walls below it."""
    w, d, h = p["size"]
    out = {"shape": "roof", "h": h, "along": "u" if w >= d else "v", **look.on, "wall": look.other}
    if look.base and look.base["form"] != "cylinder":
        a, b, _ = look.base["size"]
        if abs(front(p["turn"]) @ front(look.base["turn"])) < 0.5:
            a, b = b, a
        if -0.5 < w - a < 2.4 and -0.5 < d - b < 2.4:
            edge = (d - b if w >= d else w - a) / 2
            return out | {"w": a, "d": b, "over": min(1.0, max(0.25, edge))}
    return out | {"w": max(0.4, w - 0.7), "d": max(0.4, d - 0.7), "over": 0.35}


def _slope(p: dict, look: Look) -> dict:
    w, d, h = p["size"]
    return {"shape": "slope", "w": w, "d": d, "h": h, "over": 0.2, **look.on, "wall": look.other}


def _hip(p: dict, look: Look) -> dict:
    w, d, h = p["size"]
    size = {"shape": "roof", "w": w, "d": d, "h": h, "over": 0, "along": "u" if w >= d else "v"}
    return {**size, "hip": 99 if p["form"] == "pyramid" else min(w, d) / 2, **look.on}


def _cone(p: dict, look: Look) -> dict:
    w, _, h = p["size"]
    n = forms.corners(look.base["size"][0] if look.base else w)
    return {"shape": "roof", "r": w / 2, "sides": n, "h": h, "over": 0, **look.on}


def _dome(p: dict, look: Look) -> dict:
    return {"shape": "dome", "r": p["size"][0] / 2, "h": p["size"][2], **look.on}


def _arch(p: dict, look: Look) -> dict:
    (w, d, h), n = p["size"], p["count"]
    wide = 2 * forms.opening(w / n, h)
    return {"shape": "arches", "w": w, "d": d, "h": h - 0.4, "n": n, "open": wide, "wall": look.on}


def _steps(p: dict, look: Look) -> dict:
    """The page begins at the upper end of a stair."""
    w, d, h = p["size"]
    at = beside(p, 0, d / 2)
    return {"shape": "flight", "at": at, "w": w, "l": d, "h": h, "climb": 1, **look.on}


def _awning(p: dict, look: Look) -> dict:
    (w, d, h), low, color = p["size"], fall(p), look.on["color"]
    posts, striped = p["up"] < 1, "strip" in p["what"]
    size = {"shape": "cloth", "w": w, "d": d, "h": h - low, "drop": low, "posts": posts}
    colors = {"color": color, "second": "cream" if striped else color, "striped": striped}
    return size | colors | {"goods": posts and d < 6}


def _opening(p: dict, look: Look) -> dict:
    out = {"shape": "openings", "w": p["size"][0], "h": p["size"][2], "n": p["count"]}
    if "arch" in p["what"] or "round" in p["what"]:
        out["round"] = True
    return out | ({"door": look.on} if p["form"] == "door" else {})


def _plants(p: dict, _: Look) -> dict:
    w, d, h = p["size"]
    return {"shape": "hedge", "w": w, "d": d, "h": h}


def _goods(p: dict, _: Look) -> dict:
    w, d, _h = p["size"]
    return {"shape": "goods", "w": w, "d": d, "n": round(min(14, max(2, 0.8 * w * d)))}


def _crane(p: dict, _: Look) -> dict:
    h = p["size"][2]
    return {"shape": "crane", "w": 0.3 * h, "h": 0.8 * h}


SHAPES = {
    "box": _block,
    "cylinder": _block,
    "gable": _gable,
    "slope": _slope,
    "hip": _hip,
    "pyramid": _hip,
    "cone": _cone,
    "dome": _dome,
    "arch": _arch,
    "steps": _steps,
    "awning": _awning,
    "door": _opening,
    "window": _opening,
    "plants": _plants,
    "goods": _goods,
    "crane": _crane,
}


def _short(v: Any) -> Any:
    return round(v, 2) if isinstance(v, float) else v


def shapes(parts: list[dict], colors: list[Colors], at: Sequence[float]) -> list[dict]:
    """The parts for the page. at: the place of the building there, meters to the east and to the south."""

    def surface(n: int, k: int = 0) -> dict:
        return {"on": parts[n]["on"], "color": colors[n][k] or colors[n][0] or parts[n]["color"]}

    out = []
    for n, p in enumerate(parts):
        base = under(p, parts) if p["form"] in ROOFS and p["form"] != "awning" else None
        roof = p["form"] in ("gable", "slope")
        other = surface(n, 1)
        if (
            roof
        ):  # the wall below a gable is the wall of its block. A roof on posts has boards there
            other = surface(base) if base is not None else {**other, "on": "planks"}
        block = None if base is None else parts[base]
        y = p["up"] if block is None else top(block)
        got = {"at": p["at"], **SHAPES[p["form"]](p, Look(surface(n), other, block))}
        x, north = got["at"]
        got |= {"at": [_short(x - at[0]), _short(-north - at[1])], "turn": -p["turn"], "y": y}
        out.append({k: _short(v) for k, v in got.items()})
    return out


def building(parts: list[dict], colors: list[Colors], at: Sequence[float]) -> dict:
    """What city.json says about a building that is made of parts."""

    def color(*kinds: str) -> tuple[str, str]:
        """Surface and color of the largest part of these forms."""
        got = [n for n, p in enumerate(parts) if p["form"] in kinds]
        n = max(got, key=lambda n: math.prod(parts[n]["size"]), default=None)
        return (
            ("plaster", BEAM) if n is None else (parts[n]["on"], colors[n][0] or parts[n]["color"])
        )

    on, wall = color("box", "cylinder", "arch")
    light = hexa(np.multiply(forms.rgb(wall), 1.08))
    look = {"walls": wall, "roof": color(*ROOFS)[1], "door": color("door")[1], "round": False}
    look["trim"] = light if on == "stone" else BEAM
    return {"walls": on, "colors": look, "parts": shapes(parts, colors, at)}
