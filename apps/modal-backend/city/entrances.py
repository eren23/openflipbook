"""The doors of a landmark. Each one lies flat on a wall, and people walk through it into the room behind it."""

import math
from collections.abc import Sequence

import numpy as np

from city import forms, kit
from city.materials import hexa

WIDE, LONG, TALL = 4.4, 4.2, 3.0  # meters of the smallest block with a room (hall in rules.mjs)
DEEP = 6.0  # meters: a porch can stand between a door and its room
FLOOR = 0.4  # meters: a room begins at the height of its door
CORNER = 0.5  # meters of wall beside a door


def _in_arch(p: dict) -> dict:
    """The door that a painter paints into an arch."""
    w, d, h = p["size"]
    size = [min(3.2, 1.5 * forms.opening(w, h)), 0.3, min(4.2, 0.6 * h)]
    at = kit.beside(p, 0, d / 2)
    return {**p, "form": "door", "color": hexa(forms.DOOR), "at": at, "size": size}


def _on_stairs(door: dict, stairs: list[dict]) -> dict:
    """A door stands at the upper end of the stairs before it."""
    before = np.add(door["at"], 0.4 * kit.front(door["turn"]))
    return {**door, "up": max([door["up"], *(kit.top(s) for s in stairs if kit.within(s, before))])}


def _landing(stairs: dict, doors: list[dict]) -> dict | None:
    """The floor from the last step to the door behind it. Columns can stand on the way."""
    (w, d, h), out = stairs["size"], kit.front(stairs["turn"])
    for door in doors:
        far = np.subtract(door["at"], stairs["at"])
        gap, aside = -(far @ out) - d / 2, abs(far @ (-out[1], out[0]))
        if 0 < gap < DEEP and aside < w / 2 and kit.front(door["turn"]) @ out > 0.9:
            at = kit.beside(stairs, 0, (d + gap) / 2)
            return {**stairs, "form": "box", "at": at, "size": [w, gap, h]}
    return None


def _steps(parts: list[dict]) -> list[dict]:
    return [p for p in parts if p["form"] == "steps"]


def _behind(arch: dict, parts: list[dict], sides: list[kit.Wall]) -> dict | None:
    """The door on the wall behind an arch. A free arch has none."""
    door = _on_stairs(_in_arch(arch), _steps(parts))
    wall = kit.carrier(door, parts, sides)
    if wall is None or abs(kit.off(door, wall)[0]) > kit.REACH:
        return None
    if kit.front(door["turn"]) @ wall.out < 0.9:
        return None
    door = kit.flat_on(wall, door)
    return door if room(door, parts) else None


def hung(parts: list[dict]) -> list[dict]:
    """The parts of a plan, with the doors on their walls. Without any door each arch before a room gets one."""
    parts = [{**p, "size": forms.size(p)} for p in parts]
    rest = [p for p in parts if p["form"] != "door"]
    sides = kit.walls(rest)
    doors = [_on_stairs(p, _steps(rest)) for p in parts if p["form"] == "door"]
    doors = [kit.mount(p, rest, sides) or p for p in doors] or [
        d for p in rest if p["form"] == "arch" and (d := _behind(p, rest, sides))
    ]
    floors = [f for s in _steps(rest) if (f := _landing(s, doors))]
    return rest + floors + [_on_stairs(p, floors) for p in doors]


def _inner(b: dict, out: np.ndarray) -> tuple[float, float, float] | None:
    """Width, depth and height of the space in a block, for somebody who comes through a door that looks this way."""
    w, d, h = b["size"]
    if b["form"] == "cylinder":
        side = w * math.cos(math.pi / forms.corners(w))
        return side, side, h
    if b["form"] in ("dome", "rock"):
        side = 0.75 * min(w, d)
        return side, side, 0.6 * h
    along = abs(kit.front(b["turn"]) @ out)
    if b["form"] != "box" or 0.09 < along < 0.996:
        return None
    return (w, d, h) if along > 0.5 else (d, w, h)


def room(door: dict, parts: list[dict]) -> dict | None:
    """The largest block that begins behind a door on the same floor. at: its middle, d: how far it goes on behind the door, h: up from the door."""
    out, best = kit.front(door["turn"]), None
    for b in parts:
        size, far = _inner(b, out), np.subtract(door["at"], b["at"])
        if size is None or b["up"] > door["up"] + FLOOR:
            continue
        w, d, h = size[0], size[1], size[2] + b["up"] - door["up"]
        before, aside = far @ out - d / 2, abs(far @ (-out[1], out[0]))
        if w < WIDE or d < LONG or h < TALL or not -0.5 < before < DEEP:
            continue
        if aside < (w - door["size"][0]) / 2 - CORNER and (best is None or w * d > best[0]):
            whole = {"w": w, "d": d} if b["form"] == "box" else {"r": w / 2}
            best = w * d, {"at": b["at"], **whole, "h": h}
    return best and best[1]


def of(mark: dict) -> list[dict]:
    """The doors of a landmark that have a room, for the page: places in the world, a: the direction in which the door looks, w and high: its leaf without the frame.
    A row of arches is no door, and each room has only one."""
    x, z = mark["at"]
    whole, out, rooms = {"at": [x, -z], "turn": math.degrees(mark["turn"])}, [], []

    def world(at: list) -> list[float]:
        east, north = kit.beside(whole, *at)
        return [round(float(east), 2), round(-float(north), 2)]

    for p in mark["parts"]:
        if p["form"] != "door" or p.get("count", 1) > 1 or not (inside := room(p, mark["parts"])):
            continue
        if inside["at"] in rooms:
            continue
        rooms.append(inside["at"])
        wide, _, high = p["size"]
        edge = forms.frame(wide)
        size = {k: round(float(v), 2) for k, v in inside.items() if k != "at"}
        out.append(
            {
                "at": world(p["at"]),
                "a": round(math.pi / 2 - math.radians(p["turn"]) - mark["turn"], 4),
                "y": round(mark["up"] + p["up"], 2),
                "w": round(wide - 2 * edge, 2),
                "high": round(min(high - edge, inside["h"] - 0.9), 2),
                "color": p["color"],
                "room": {"at": world(inside["at"]), **size},
            }
        )
    return out


def carried(doors: list[dict], by: Sequence[float], up: float) -> list[dict]:
    """The doors of a building that moved: x, z, and up."""

    def there(at: list) -> list[float]:
        return [round(float(p + q), 2) for p, q in zip(at, by, strict=True)]

    return [
        {
            **d,
            "at": there(d["at"]),
            "y": round(d["y"] + up, 2),
            "room": {**d["room"], "at": there(d["room"]["at"])},
        }
        for d in doors
    ]
