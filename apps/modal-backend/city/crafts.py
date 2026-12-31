"""The built forms of a landmark, finer than its plan: battlements, eaves, market stalls, fences, and the triangle over a row of columns.

A plan says "box" and "gable", and its words say the rest. The painter reads both. So the walk must read both too, or a visitor finds a closed shed where the painting has a stall.
"""

import math
import re
from collections.abc import Callable
from itertools import pairwise

import numpy as np

from city import wild
from city.materials import rgb
from city.small import Faces, box, faces, join, ring, turned

STALL = re.compile(r"\b(stalls?|booths?|market|bazaar)\b")
FENCE = re.compile(r"\b(fences?|fenced|railings?|paddock|corral)\b")
TEETH = re.compile(r"battlement|crenel|merlon")
THATCH = re.compile(r"thatch|straw|reed")
WHEEL = re.compile(r"\b(water|mill|paddle)[ -]?wheels?\b")
LANTERN = re.compile(r"\b(lamps?|lanterns?)\b")
METAL = re.compile(r"\b(brass|bronze|copper|gold|golden|gilded|gilt)\b")
LOW = 2.8  # meters: under such a low roof nobody lives
FLUSH = 0.6  # meters: a roof that is hardly wider than its walls has no eaves in the plan
SMALL = ("flag", "figure", "lamp", "beast", "door")  # these stand on a flat top and leave it flat
IRON = (46, 45, 48)  # a face with this color is metal (forms.whole)
COAL = (52, 40, 34)
GOODS = (
    *((176, 62, 46), (214, 146, 52), (126, 148, 66), (226, 196, 112)),
    *((150, 96, 58), (204, 200, 190), (112, 76, 118)),
)


# ---- battlements
def _segment(
    long: float, thick: float, high: float, turn: float, far: float, color: tuple
) -> Faces:
    """A block at the edge of a tower, with its long side along the edge. far: from the middle to its outer side."""
    a = math.radians(turn)
    at = (far - thick / 2) * math.sin(a), (far - thick / 2) * math.cos(a)
    return turned(box(long, thick, 0, high, color), turn, *at)


def _round_teeth(w: float, high: list[float], color: tuple) -> Faces:
    """Blocks around a round top. high: the height of each one, 0 for the air between two."""
    n, thick = len(high), min(1.0, 0.09 * w)
    long, far = math.pi * w / n, w / 2 * math.cos(math.pi / n)
    return join(
        *(_segment(long, thick, h, 360 * i / n, far, color) for i, h in enumerate(high) if h)
    )


def _count(w: float) -> int:
    """Teeth on a round top."""
    return max(6, round(math.pi * w / (2 * float(np.clip(0.15 * w, 0.8, 2.2)))))


def _foot(w: float, d: float, color: tuple) -> Faces:
    x, z = w / 2, d / 2
    return faces([[(-x, 0, -z), (x, 0, -z), (x, 0, z), (-x, 0, z)]], color, (0, 1, 0))


def keep(w: float, d: float, h: float, color: tuple) -> Faces:
    """A block whose flat top has battlements."""
    wide = float(np.clip(0.1 * min(w, d), 0.8, 1.6))
    out = [box(w, d, 0, h, color), _foot(w, d, color)]
    for turn, long, far in ((0, w, d), (90, d, w), (180, w, d), (270, d, w)):
        a, n = math.radians(turn), max(2, round((long - wide) / (1.9 * wide)) + 1)
        for x in np.linspace(wide - long, long - wide, n) / 2:
            q, c = _segment(wide, 0.45 * wide, 1.15 * wide, turn, far / 2, color)
            out.append((np.add(q, (x * math.cos(a), h, -x * math.sin(a))), c))
    return join(*out)


def turret(w: float, _: float, h: float, color: tuple) -> Faces:
    """A round tower whose flat top has battlements."""
    n = 24 if w >= 14 else 16
    teeth, c = _round_teeth(w, [1.15 * math.pi * w / (2 * _count(w)), 0] * _count(w), color)
    sides = ring(n, 0, h, w / 2, w / 2, color), ring(n, h, h, w / 2, 0, color)
    return join(*sides, (np.add(teeth, (0, h, 0)), c), _foot(0.7 * w, 0.7 * w, color))


def stumps(w: float, _: float, h: float, color: tuple) -> Faces:
    """What time has left of the battlements of a round tower."""
    n, tall = _count(w), min(h, 0.2 * w)
    high = wild._dice(w, h).uniform((0.55, 0.15), (1, 0.4), (n, 2)) * tall
    return _round_teeth(w, high.ravel().tolist(), color)


def cleared(part: Faces, height: float, under: list[dict]) -> Faces:
    """Without the teeth that stand inside a part on the top. part: at its place in the plan of the landmark. Each tooth is a box of five faces."""
    q, c = part
    teeth = np.flatnonzero(q[..., 1].max(1) > height + 0.01).reshape(-1, 5)
    middle = q[teeth].mean((1, 2))[:, [0, 2]] * (1, -1)
    inside = [any(_inside(p, at) for p in under) for at in middle]
    keep_ = np.ones(len(q), bool)
    keep_[teeth[inside]] = False
    return q[keep_], c[keep_]


# ---- a market
def _heap(color: tuple) -> Faces:
    """A flat box with a heap of something in it."""
    tray, r, n = box(0.62, 0.5, 0, 0.15, (128, 94, 60)), 0.24, 10  # with 10 sides it looks round
    low, top = ring(n, 0.15, 0.27, r, 0.75 * r, color), ring(n, 0.27, 0.36, 0.75 * r, 0, color)
    return join(tray, low, top)


def stall(w: float, d: float, h: float, color: tuple) -> Faces:
    """Four posts, a counter on each side, and goods on it."""
    deep, high, out = min(0.8, 0.22 * min(w, d)), 0.9, []
    for x in (0.07 - w / 2, w / 2 - 0.07):
        out += [turned(box(0.14, 0.14, 0, h, color), 0, x, z) for z in (0.07 - d / 2, d / 2 - 0.07)]
    for k, (long, far) in enumerate(((w, d), (d, w), (w, d), (d, w))):
        a, n = k * math.pi / 2, int((long - 2 * deep) / 0.85)
        way, along = (math.sin(a), 0, math.cos(a)), (math.cos(a), 0, -math.sin(a))
        middle = np.multiply(way, far / 2 - deep / 2)
        board = box(long, deep, high - 0.07, high, color), box(long, deep - 0.14, 0, high, color)
        for q, c in (turned(b, 90 * k) for b in board):
            out.append((q + middle, c))
        for i in range(n):
            q, c = turned(_heap(GOODS[(3 * i + 2 * k) % len(GOODS)]), 90 * k)
            at = middle + np.multiply(along, ((i + 0.5) / n - 0.5) * (long - 2 * deep))
            out.append((q + at + (0, high, 0), c))
    return join(*out)


def _both(q: np.ndarray, color: tuple) -> Faces:
    """A cloth: somebody below it sees it too."""
    two = np.concatenate([q, q[:, ::-1] - (0, 0.03, 0)])
    return two, np.tile(np.array(color, float), (len(two), 1))


def tent(w: float, d: float, h: float, color: tuple) -> Faces:
    """A cloth roof with one point. It hangs a little between its point and its edge, and its edge hangs down."""
    c = np.array([(-w, 0, d), (w, 0, d), (w, 0, -d), (-w, 0, -d), (-w, 0, d)]) / 2
    rows = [c - (0, 0.28, 0), *(c * (1 - t) + (0, h * t**1.3, 0) for t in (0, 0.35, 0.7, 1))]
    q = [np.stack([a[:-1], a[1:], b[1:], b[:-1]], 1) for a, b in pairwise(rows)]
    return _both(np.concatenate(q), color)


def cloth(w: float, d: float, h: float, color: tuple) -> Faces:
    """A cloth roof over a ridge, with a hanging edge."""
    turn, x, z = (0, w / 2, d / 2) if w >= d else (90, d / 2, w / 2)
    sides = [[(-x, 0, s), (x, 0, s), (x, h, 0), (-x, h, 0)] for s in (-z, z)]
    ends = [[(s, 0, -z), (s, 0, z), (s, h, 0), (s, h, 0)] for s in (-x, x)]
    edge = [[(-x, -0.28, s), (x, -0.28, s), (x, 0, s), (-x, 0, s)] for s in (-z, z)]
    return turned(_both(faces(sides + ends + edge, color, (0, h / 3, 0))[0], color), turn)


# ---- a fence
def fence(w: float, d: float, h: float, color: tuple) -> Faces:
    """Posts with three rails."""
    long = max(w, d)
    n = max(2, round(long / 2.4) + 1)
    posts = [
        turned(box(0.17, 0.17, 0, h, color), 0, x)
        for x in np.linspace(0.085 - long / 2, long / 2 - 0.085, n)
    ]
    rails = [box(long, 0.08, y - 0.06, y + 0.06, color) for y in (0.32 * h, 0.62 * h, 0.9 * h)]
    return turned(join(*posts, *rails), 0 if w >= d else 90)


# ---- a light
def lantern(w: float, d: float, h: float, color: tuple) -> Faces:
    """Glass with a light in it, between a foot and a cap of iron, and a bar at each of its eight corners."""
    foot, top = min(0.12 * h, 0.25 * w), h - min(0.26 * h, 0.5 * w)
    bar, a = float(np.clip(0.07 * w, 0.04, 0.2)), np.arange(8) * math.pi / 4
    bars = [
        turned(
            box(bar / w, bar / d, foot, top, IRON),
            math.degrees(t),
            0.4 * math.sin(t),
            0.4 * math.cos(t),
        )
        for t in a
    ]
    q, c = join(
        wild._turned([(0, 0), (0.5, 0), (0.42, foot), (0, foot)], 8, IRON),
        wild._turned([(0, foot), (0.37, foot), (0.4, top), (0, top)], 8, color),
        wild._turned([(0, top), (0.5, top), (0.14, h - 0.06 * w), (0.05, h), (0, h)], 8, IRON),
        *bars,
    )
    return q * (w, 1, d), c


def fire(w: float, d: float, h: float, color: tuple) -> Faces:
    """Tongues of flame over a heap of dark wood. The tallest one stands in the middle."""
    dice, out = wild._dice(w, d, h), []
    for i in range(8):
        a, far = 2.4 * i, 0.0 if i == 0 else float(dice.uniform(0.16, 0.3))
        r, top = (0.2, h) if i == 0 else (0.13, h * float(dice.uniform(0.4, 0.75)))
        line = [(0, 0), (0.8 * r, 0), (r, 0.3 * top), (0.45 * r, 0.7 * top), (0, top)]
        q, c = wild._turned(line, 6, color)
        out.append((np.add(q, (far * math.sin(a), 0, far * math.cos(a))), c))
    heap = [(0, 0), (0.5, 0), (0.4, 0.14 * h), (0, 0.2 * h)]
    q, c = join(wild._turned(heap, 9, COAL), *out)
    return q * (w, 1, d), c


# ---- roofs
def _eaves(x: float, z: float, h: float, thick: float, color: tuple) -> Faces:
    """A thick roof with its ridge along x. x, z: half of the walls below it. It reaches over them, and its edge hangs a little lower than their top."""
    fall = h / z
    over = min(float(np.clip(0.06 * min(x, z), 0.3, 0.6)) + thick, (0.15 + thick) / fall)
    slant = math.hypot(1, fall)
    a, b, low = x + 0.7 * over, z + over, -over * fall
    in_, down = b - thick * fall / slant, low - thick / slant  # the lower corner of its edge
    c, peak = a - 0.15 * thick, h - thick * slant
    top, below, edge, side, wall = [], [], [], [], []
    for s in (-1, 1):
        top.append([(-a, low, s * b), (a, low, s * b), (a, h, 0), (-a, h, 0)])
        below.append([(-c, down, s * in_), (c, down, s * in_), (c, peak, 0), (-c, peak, 0)])
        edge.append([(-a, low, s * b), (a, low, s * b), (c, down, s * in_), (-c, down, s * in_)])
        for r in (-1, 1):
            side.append(
                [(r * a, low, s * b), (r * a, h, 0), (r * c, peak, 0), (r * c, down, s * in_)]
            )
        tip = (s * x, h - 0.4 * thick * slant, 0)
        wall.append([(s * x, 0, -z), (s * x, 0, z), tip, tip])
    middle, shade, dark = (0, h / 3, 0), *(tuple(k * v for v in color) for k in (0.8, 0.6))
    return join(
        faces(top, color, (0, -99, 0)),
        faces(below, dark, (0, 99, 0)),
        faces(edge + side, shade, middle),
        faces(wall, color, middle),
    )


def _ridge(w: float, d: float) -> tuple[float, float, float]:
    return (0, w / 2, d / 2) if w >= d else (90, d / 2, w / 2)


def eaves(w: float, d: float, h: float, color: tuple) -> Faces:
    turn, x, z = _ridge(w, d)
    return turned(_eaves(x, z, h, 0.22, color), turn)


def thatch(w: float, d: float, h: float, color: tuple) -> Faces:
    turn, x, z = _ridge(w, d)
    return turned(_eaves(x, z, h, 0.55, color), turn)


def pediment(w: float, d: float, h: float, color: tuple) -> Faces:
    """The low roof of a temple front: its triangle looks to the front."""
    return turned(_eaves(d / 2, w / 2, h, 0.3, color), 90)


FORMS: dict[str, Callable[[float, float, float, tuple], Faces]] = {
    f.__name__: f
    for f in (
        keep,
        turret,
        stumps,
        stall,
        tent,
        cloth,
        fence,
        lantern,
        fire,
        eaves,
        thatch,
        pediment,
    )
}
SURFACE = {
    "tent": wild.PLAIN,
    "cloth": wild.PLAIN,
    "fence": wild.WOOD,
    "lantern": wild.LIGHT,
}


def surface(part: dict, colors: np.ndarray, own: tuple) -> np.ndarray:
    """What each face looks like up close (wild.py). The goods of a stall are no wood, and the wood of a fire has no light."""
    if part["form"] in ("stall", "fire"):
        kind = wild.WOOD if part["form"] == "stall" else wild.LIGHT
        return np.where((colors == own).all(1), kind, wild.PLAIN)
    return np.full(len(colors), SURFACE.get(part["form"], 0))


# ---- which part gets which form
def _top(p: dict) -> float:
    return float(p["up"]) + float(p["size"][2])


def _inside(p: dict, at: list, more: float = 0.0) -> bool:
    """Does this place lie in the ground plan of a part?"""
    x, y = np.subtract(at, p["at"])
    c, s = math.cos(math.radians(p["turn"])), math.sin(math.radians(p["turn"]))
    w, d = p["size"][:2]
    return abs(x * c + y * s) < w / 2 + more and abs(y * c - x * s) < d / 2 + more


def _below(p: dict, parts: list[dict]) -> dict | None:
    """The block that carries a part."""
    near = [
        b
        for b in parts
        if b["form"] in ("box", "cylinder") and b is not p
        if abs(_top(b) - p["up"]) < 0.6 and _inside(b, p["at"])
    ]
    return max(near, key=lambda b: b["size"][0] * b["size"][1], default=None)


def _wider(p: dict, b: dict) -> tuple[float, float]:
    """How much wider and deeper a roof is than its block."""
    w, d = b["size"][:2]
    if abs(math.sin(math.radians(p["turn"] - b["turn"]))) > 0.7:
        w, d = d, w
    return p["size"][0] - w, p["size"][1] - d


def _sells(b: dict | None, parts: list[dict]) -> bool:
    """Is this block a stall? Something so low, without a door, is no house."""
    if b is None or b["size"][2] > LOW or max(b["size"][:2]) > 9:
        return False
    return not any(p["form"] == "door" and _inside(b, p["at"], 1) for p in parts)


def _market(p: dict, parts: list[dict], look: str) -> dict | None:
    if not STALL.search(look):
        return None
    if p["form"] in ("pyramid", "gable") and _sells(_below(p, parts), parts):
        return {"form": "tent" if p["form"] == "pyramid" else "cloth"}
    roofs = [r for r in parts if r["form"] in ("pyramid", "gable") and _below(r, parts) is p]
    return {"form": "stall"} if roofs and _sells(p, parts) else None


def _railed(p: dict, _: list[dict], look: str) -> dict | None:
    w, d, h = p["size"]
    long = min(w, d) <= 0.8 and max(w, d) >= 2.5 and h <= 2.2
    return {"form": "fence"} if p["form"] == "box" and long and FENCE.search(look) else None


def _armed(p: dict, parts: list[dict], look: str) -> dict | None:
    """A plan has no form for battlements. For broken ones it takes needles."""
    if not TEETH.search(look):
        return None
    if p["form"] == "needles" and (b := _below(p, parts)) and b["form"] == "cylinder":
        size = [*b["size"][:2], p["size"][2]]
        return {"form": "stumps", "at": b["at"], "size": size, "up": _top(b)}
    if p["form"] not in ("box", "cylinder") or min(p["size"]) < 3:
        return None
    on = [q for q in parts if q["form"] not in SMALL and _below(q, [p])]
    if sum(q["size"][0] * q["size"][1] for q in on) >= p["size"][0] * p["size"][1] / 2:
        return None
    return {"form": "keep" if p["form"] == "box" else "turret", "under": on}


def _roofed(p: dict, parts: list[dict], look: str) -> dict | None:
    if p["form"] not in ("gable", "pyramid", "cone") or (b := _below(p, parts)) is None:
        return None
    if max(map(abs, _wider(p, b))) > FLUSH:
        return None
    if p["form"] != "gable":
        w, d, h = p["size"]
        k = 1 + 2 * min(float(np.clip(0.045 * min(w, d), 0.35, 0.9)), 0.45 * w / h) / min(w, d)
        return {"size": [w * k, d * k, h * k], "up": p["up"] - h * (k - 1)}
    columns = [c for c in parts if c["form"] == "cylinder" and c["size"][0] <= 3]
    if sum(abs(_top(c) - b["up"]) < 0.6 and _inside(b, c["at"], 1) for c in columns) >= 3:
        return {"form": "pediment"}
    return {"form": "thatch" if THATCH.search(look) else "eaves"}


def _flame(p: dict) -> bool:
    """A small block above the ground in the color of light. Some plans draw a lantern so, although they have a form for it."""
    red, green, blue = rgb(p["color"])
    small = p["form"] in ("box", "cylinder") and max(p["size"]) <= 5 and p["up"] > 0.3
    return small and red > 225 and green > 165 and blue < 125


def _lit(p: dict, _: list[dict], look: str) -> dict | None:
    named = bool(LANTERN.search(look))
    if p["form"] != "lamp" and not (named and _flame(p)):
        return None
    return {"form": "lantern" if p["up"] > 0.3 or named else "fire"}


def _spoked(p: dict, parts: list[dict], look: str) -> dict | None:
    """Older plans have no form for a mill wheel. They say disk, and their words name the wheel."""
    if p["form"] != "disk" or not WHEEL.search(look) or any(q["form"] == "wheel" for q in parts):
        return None
    return {"form": "wheel"}


def _cast(p: dict, _: list[dict], look: str) -> dict | None:
    """A statue or a ball of metal. The words name the metal, and a stone lion beside a golden one is gray."""
    if p["form"] not in ("ball", "beast", "figure") or not METAL.search(look):
        return None
    red, green, blue = rgb(p["color"])
    return {"metal": True} if red > green > 1.4 * blue else None


def grown(mark: dict) -> list[dict]:
    """The parts of a landmark as they are built. Each one keeps its number."""
    parts, look = mark["parts"], mark["look"].lower()
    rules = _market, _railed, _armed, _roofed, _lit, _spoked, _cast
    return [{**p, **next((q for r in rules if (q := r(p, parts, look))), {})} for p in parts]
