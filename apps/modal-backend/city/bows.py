"""The round top of a door, where the painter painted one: a wooden field in a bow, and a stone frame around it and the door.

A plan has flat doors. Many painters set a bow on top of them, as wide as the door. The door itself stays, so it opens as before.
"""

import math
from itertools import product
from typing import Any, NamedTuple

import cv2
import numpy as np

from city import wild
from city.panes import band, rim

PER = 24.0  # pixels for each meter of the flat picture
HIGHEST = 0.5  # a half circle, as a share of the width of the door
LEAST = 0.09  # so much of the width the middle of a bow is above its ends. A flat door has less than 0.06
ENOUGH = 0.25  # this share of a door says how it looks
GREY = (0.3, 0.59, 0.11)
NEAR = 4.0  # meters between a door and the arch of the plan around it


class Door(NamedTuple):
    leaf: int  # its largest face
    foot: np.ndarray  # the middle of its lower edge, on its front
    right: np.ndarray
    out: np.ndarray
    w: float
    h: float
    deep: float  # one half of it lies in the wall


def doors(parts: list[dict], turn: float) -> list[tuple[int, float]]:
    """The number of each door and the direction in which it looks. The arch of a plan around a door is its round top already."""
    arches = [p["at"] for p in parts if p["form"] == "arch"]
    return [
        (n, turn + math.radians(p["turn"] or 0))
        for n, p in enumerate(parts)
        if p["form"] == "door" and all(math.dist(p["at"], a) > NEAR for a in arches)
    ]


def _door(q: np.ndarray, out: np.ndarray, part: np.ndarray, n: int, turn: float) -> Door:
    """out: the way in which each face looks."""
    mine = np.flatnonzero(part == n)
    way = np.array([math.sin(turn), 0, math.cos(turn)])
    right = np.array([way[2], 0, -way[0]])
    x, y, z = q[mine] @ right, q[mine][..., 1], q[mine] @ way
    front = np.where(out[mine] @ way > 0.9, np.ptp(x, 1) * np.ptp(y, 1), -1)
    foot = (x.min() + x.max()) / 2 * right + z.max() * way + (0, y.min(), 0)
    return Door(int(mine[front.argmax()]), foot, right, way, np.ptp(x), np.ptp(y), np.ptp(z))


def _flat(cam: Any, art: np.ndarray, d: Door, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """The painting on the front of a door and around it. x: to the right of its middle, y: up from its foot."""
    p = d.foot + x[None, :, None] * d.right + y[:, None, None] * np.array([0, 1, 0])
    s = cam.see(p)[..., :2].astype(np.float32) * (art.shape[1] / cam.w) - 0.5
    return cv2.remap(art, s[..., 0], s[..., 1], cv2.INTER_LINEAR)


def _usual(art: np.ndarray, rows: np.ndarray, columns: np.ndarray) -> np.ndarray:
    return np.median(art[rows][:, columns], (0, 1))


def _wood(art: np.ndarray, x: np.ndarray, y: np.ndarray, w: float, h: float) -> np.ndarray:
    return _usual(art, (y > 0.15 * h) & (y < 0.7 * h), np.abs(x) < 0.3 * w)


def _wall(art: np.ndarray, x: np.ndarray, y: np.ndarray, w: float, h: float) -> np.ndarray:
    """Right beside the door. Farther away there can be another building."""
    a = np.abs(x)
    return _usual(art, (y > 0.5 * h) & (y < 1.2 * h), (a > 0.65 * w) & (a < w))


def rise(art: np.ndarray, x: np.ndarray, y: np.ndarray, w: float, h: float) -> float:
    """How far a painted bow goes up above the planned door, in meters. 0: the painted door is flat, or hidden. art: from _flat."""
    wood, wall = _wood(art, x, y, w, h), _wall(art, x, y, w, h)
    near = np.linalg.norm(art - wood, axis=2) < np.linalg.norm(art - wall, axis=2)
    door = (near | (art @ GREY < 0.45 * (wall @ GREY))).astype(np.uint8)  # or a line of the pen
    box = np.ones((max(1, round(0.06 * w / (x[1] - x[0]))),) * 2, np.uint8)
    door = cv2.morphologyEx(cv2.morphologyEx(door, cv2.MORPH_CLOSE, box), cv2.MORPH_OPEN, box) > 0
    level, c = int(np.abs(y - 0.55 * h).argmin()), len(x) // 2
    ends = np.flatnonzero(~door[level])
    left, right = ends[ends < c].max(initial=0), ends[ends > c].min(initial=len(x) - 1)
    wide = right - left
    if not 0.7 * w < wide * (x[1] - x[0]) < 1.5 * w:
        return 0.0
    top = y[level] - np.logical_and.accumulate(door[level::-1]).sum(0) * (y[1] - y[0])
    middle, *low = (
        float(np.median(top[left + round(a * wide) : left + round(b * wide) + 1]))
        for a, b in ((0.4, 0.6), (0.05, 0.13), (0.87, 0.95))
    )
    round_ = middle - max(low) > LEAST * w and middle > 0.8 * h
    return min(max(middle - h, 0.12 * w), HIGHEST * w) if round_ else 0.0


def board(art: np.ndarray, x: np.ndarray, y: np.ndarray, w: float, h: float, up: float) -> float:
    """How wide the stone frame is: up to the outer line, if the painter drew one all the way around the door."""
    step, found = x[1] - x[0], []
    dark = (art @ GREY < 0.6 * (_wall(art, x, y, w, h) @ GREY)).astype(np.uint8)
    dark = cv2.dilate(dark, np.ones((round(0.1 * w / step),) * 2, np.uint8))
    beside = (-0.05 * w, 0, 0.05 * w)  # a painted door is seldom exactly where the plan has it
    for b, more in product(np.arange(0.12, 0.4, 0.02) * w, beside):
        line = rim(w, h + up, up, b)
        way = np.concatenate([[0], np.linalg.norm(np.diff(line, axis=0), axis=1).cumsum()])
        a, c = (np.interp(np.linspace(0, way[-1], 200), way, line[:, k]) for k in (0, 1))
        i, j = ((y[0] - c) / step).astype(int), ((a + more - x[0]) / step).astype(int)
        on = dark[i.clip(0, len(y) - 1), j.clip(0, len(x) - 1)][c > 0.15 * h]
        if all(piece.mean() > 0.8 for piece in np.array_split(on, 8)):
            found.append(b)
    return float(np.mean(found)) if found else min(max(0.11 * w, 0.2), 0.45)


def _bow(d: Door, up: float, board: float) -> tuple[np.ndarray, np.ndarray]:
    """Faces of the wooden field and of the stone frame: right, up and out from the foot of the door."""
    inner = rim(d.w, d.h + up, up)
    outer, front, back = rim(d.w, d.h + up, up, board), 0.06, -d.deep
    top, field = inner[1:-1], 0.04 - d.deep / 2  # it lies on the wall, behind the beam of the door
    wood = band(top * (1, 0) + (0, d.h), field, top, field)
    stone = [
        *band(inner, front, outer, front),
        *band(inner, field, inner, front),
        *band(outer, front, outer, back),
    ]
    return np.array(wood), np.array(stone)


def _stone(art: np.ndarray, x: np.ndarray, y: np.ndarray, d: Door, up: float) -> np.ndarray:
    """The usual color around a painted door with its bow."""
    a, b = np.meshgrid(x, y)
    near, far = (
        (np.abs(a) < r) & (b < d.h + (up + r - d.w / 2) * _arc(a, r))
        for r in (0.58 * d.w, 0.72 * d.w)
    )
    return np.median(art[far & ~near & (b > 0.1 * d.h)], 0)


def _arc(a: np.ndarray, r: float) -> np.ndarray:
    return np.sqrt(np.clip(1 - (a / r) ** 2, 0, 1))


def built(q: np.ndarray, part: np.ndarray, which: list, sheet: Any, seen: Any) -> tuple:
    """The round tops of the doors of a body, in the form of panes.built. which: from doors(). seen: the camera of the painter, the painting, and how much of each point it shows."""
    (cam, art, known), out = seen, [(np.zeros((0, 4, 3)), np.zeros((0, 4, 2)), np.zeros((0, 4)))]
    for n, turn in which:
        d = _door(q, sheet.out, part, n, turn)
        if sheet.own(known, d.leaf).mean() < ENOUGH:
            continue
        x, y = (np.arange(a, b, 1 / PER) for a, b in ((-1.2 * d.w, 1.2 * d.w), (0, d.h + d.w)))
        y = y[::-1]
        flat = _flat(cam, art, d, x, y)
        if up := rise(flat, x, y, d.w, d.h):
            wood, stone = _bow(d, up, board(flat, x, y, d.w, d.h, up))
            at = d.foot + np.concatenate([wood, stone]) @ np.stack([d.right, (0, 1, 0), d.out])
            spots = np.concatenate([_planks(d, wood, q, sheet), 0 * stone[..., :2]])
            looks = [(wild.WOOD, *_wood(flat, x, y, d.w, d.h))] * len(wood)
            looks += [(wild.FRAME, *(1.08 * _stone(flat, x, y, d, up)).clip(0, 255))] * len(stone)
            out.append((at, spots, np.array(looks)))
    return tuple(np.concatenate(a) for a in zip(*out, strict=True))


def _planks(d: Door, wood: np.ndarray, q: np.ndarray, sheet: Any) -> np.ndarray:
    """The boards of the door go on in the field above it, as in a mirror."""
    x, y = (q[d.leaf] - d.foot) @ d.right, q[d.leaf][:, 1] - d.foot[1]
    to = np.linalg.lstsq(np.stack([x, y, np.ones(4)], 1), sheet.spots()[d.leaf], rcond=None)[0]
    a, b = np.clip(wood[..., 0], x.min(), x.max()), np.clip(y.max() + d.h - wood[..., 1], 0, None)
    return np.stack([a, np.minimum(b, y.max()), np.ones_like(a)], -1) @ to
