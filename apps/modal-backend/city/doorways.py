"""The door of a landmark that came as one 3D model. The service makes walls and roofs, and nobody tells where one goes in.
A door needs a flat wall, a floor before it that people can reach, and space for a room behind it."""

import math
from collections.abc import Callable

import numpy as np
from scipy import ndimage as nd

from city import forms
from city.apart import NO_BUILDING
from city.entrances import LONG, TALL, WIDE
from city.fit import load, place
from city.materials import hexa
from city.painted import CELL, City
from city.relief import sample

C = 0.25  # meters of one square of a wall
# width and height of a door with its frame
SIZES = ((3.4, 5.4), (2.6, 4.1), (2.0, 3.1), (1.6, 2.6))
FLAT = 0.35  # meters: rougher than this is no wall for a door
# meters: so much wall goes on at both sides of a door, not deeper than this. A pillar is no wall
BESIDE, DEEP = 0.75, 1.5
ARCH = 3.0  # meters: a door lies at most so deep in an arch
HIGHEST = 6.0  # meters from the foot of the model to the highest door
# meters: the page builds steps from the floor up to a door, and one meter more up to a painted door
STAIRS = 2.2
PAINTED = 0.2  # so much the color of a painted door differs from its wall (0 to 1)
STEP = 2.6  # meters of these steps for each meter up (porch in rules.mjs)
BEST = 40  # so many places of each side and size get a look for a room behind them
ROOF = 0.5  # meters between a room and the roof above it
ROOMS = [(w, d) for w in (14, 11, 8, 6, WIDE) for d in (12, 9, 7, 5.5, LONG)]
NOTHING = -1e6  # meters: no wall here
FRONT = {"down": 90, "right": 0, "left": 180, "up": 270}  # degrees. The painter looks from below

NO_ROOM = (*NO_BUILDING, "aqueduct", "crane", "well", "none")
Floor = Callable[[np.ndarray, np.ndarray], np.ndarray]


class Roof:
    """The highest point of the model above each square of the ground."""

    def __init__(self, p: np.ndarray, f: np.ndarray):
        s = sample(p, f, 12)[0]
        self.zero = s[:, [0, 2]].min(0) - 1
        i, j = np.floor((s[:, [2, 0]] - self.zero[::-1]) * 2).astype(int).T
        high = np.full((i.max() + 4, j.max() + 4), NOTHING)
        np.maximum.at(high, (i, j), s[:, 1])
        self.high = nd.grey_closing(high, 3)

    def over(self, x: np.ndarray, z: np.ndarray) -> np.ndarray:
        i, j = np.floor((np.stack([z, x]) - self.zero[::-1, None]) * 2).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < self.high.shape[0]) & (j < self.high.shape[1])
        return np.where(ok, self.high[np.where(ok, i, 0), np.where(ok, j, 0)], NOTHING)

    def room(self, x: float, z: float, a: float, y: float) -> dict | None:
        """The largest room behind a door that lies below the roof."""
        for w, d in sorted(ROOMS, key=lambda s: -s[0] * s[1]):
            back, side = np.meshgrid(np.arange(0.5, d, 0.5), np.arange(-w / 2, w / 2 + 0.1, 0.5))
            back, side = back.ravel(), side.ravel()
            top = self.over(
                x - back * math.cos(a) - side * math.sin(a),
                z - back * math.sin(a) + side * math.cos(a),
            )
            if (high := np.quantile(top, 0.02) - ROOF - y) >= TALL:
                mid = [x - d / 2 * math.cos(a), z - d / 2 * math.sin(a)]
                return {"at": mid, "w": w, "d": d, "h": min(float(high), 9.0)}
        return None


class Side:
    """The model as somebody sees it who looks at it from this direction: how far out it reaches for each square of width and height, and its color there."""

    def __init__(self, s: np.ndarray, paint: np.ndarray, a: float, low: float):
        self.a, self.low = a, low
        out = s[:, 0] * math.cos(a) + s[:, 2] * math.sin(a)
        along = s[:, 2] * math.cos(a) - s[:, 0] * math.sin(a)
        self.v0, self.middle = along.min() - C, (along.min() + along.max()) / 2
        i, k = ((along - self.v0) / C).astype(int), ((s[:, 1] - low) / C).astype(int)
        far = np.full((i.max() + 2, int((HIGHEST + SIZES[0][1]) / C) + 2), NOTHING)
        self.color = np.zeros((*far.shape, 3))
        o = np.argsort(out)  # the outermost point comes last and stays
        o = o[k[o] < far.shape[1]]
        far[i[o], k[o]], self.color[i[o], k[o]] = out[o], paint[o]
        self.back, n = out.min(), ((out[o] - out.min()) / DEEP).astype(int) + 1
        self.there = np.zeros((*far.shape, n.max() + 2), bool)
        self.there[i[o], k[o], n] = True  # behind the outermost points, too
        self.there = nd.maximum_filter1d(self.there, 3, axis=2)
        self.seen = (far > NOTHING).astype(float)
        self.far = nd.grey_closing(far, 3)  # a square without a point shows the wall behind it

    def world(self, u: np.ndarray, v: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        c, d = math.cos(self.a), math.sin(self.a)
        return u * c - v * d, u * d + v * c

    def walls(self, wide: float, high: float) -> tuple:
        """For each square as the lower corner of a door: how far out the wall is (NOTHING: no flat wall), how much the door would differ from the wall on both sides of it (0 to 1): there the painter has a door. And how far out the building reaches before the door, from its foot up."""
        size, more = (round(wide / C), round(high / C)), round(BESIDE / C)
        first = [(1 - n) // 2 for n in size]
        most, least = (
            fn(self.far, size, origin=first, mode="constant", cval=NOTHING)
            for fn in (nd.maximum_filter, nd.minimum_filter)
        )
        around = nd.minimum_filter(
            self.far, (size[0] + 2 * more, size[1]), origin=first, mode="constant", cval=NOTHING
        )
        known = nd.uniform_filter(self.seen, size, origin=first, mode="nearest")
        mean = nd.uniform_filter(self.color, (*size, 1), origin=(*first, 0), mode="nearest")
        mean /= known.clip(0.01)[..., None]
        at = np.arange(len(mean))
        beside = [np.clip(at + n * size[0], 0, len(mean) - 1) for n in (-1, 1)]
        other = [
            np.where(
                known[b] > 0.5, np.linalg.norm(mean - mean[b], axis=2), 0
            )  # the wall ends: no color
            for b in beside
        ]
        other = np.min(other, 0) / 255
        wall = (most - least < FLAT) & (most - around < DEEP)
        return np.where(wall, most, NOTHING), other, np.maximum.accumulate(most, axis=1)

    def goes_on(self, i: np.ndarray, k: np.ndarray, u: np.ndarray, size: tuple) -> np.ndarray:
        """If there is wall on both sides of a door at its own depth. The nearest thing beside it can be a pillar with air behind it."""
        wide, high = (round(v / C) for v in size)
        n = ((u - self.back) / DEEP).astype(int) + 1
        rows, more = k[:, None] + np.arange(high), np.arange(round(BESIDE / C))
        both = [
            self.there[at[:, :, None], rows[:, None], n[:, None, None]].mean((1, 2))
            for at in (i[:, None] - 1 - more, i[:, None] + wide + more)
        ]
        return np.min(both, 0) > 0.9

    def spots(self, floor: Floor, tall: float) -> list[tuple]:
        """The best places for a door on this side of a building of this height: what speaks against each one, x, z, height, its size, and how deep it lies in an arch."""
        got = []
        for n, (wide, high) in enumerate(SIZES):
            if high > 1.5 + 0.2 * tall:
                continue
            wall, other, reach = self.walls(wide, high)
            i, k = np.nonzero(wall[:, 1 : int(HIGHEST / C)] > NOTHING)
            u, v, y = wall[i, k + 1], self.v0 + i * C + wide / 2, self.low + k * C
            near, other, out = floor(*self.world(u + 1, v)), other[i, k + 1], reach[i, k + 1] - u
            # steps up to an arch begin before the building
            deep = np.where(~(y - near < C) & (out < ARCH), out, 0)
            near = np.where(deep > 0, floor(*self.world(u + deep + 1, v)), near)
            up = y - near
            steps = u + deep + np.fmax(2.5, 1 + STEP * up)  # they begin here
            on = floor(*self.world(steps, v))
            most = np.where(out < ARCH, STAIRS + (other > PAINTED), 1)  # high steps need free space
            ok = np.flatnonzero((up > -0.6 * C) & (up < most) & (np.abs(on - near) < 0.7))
            ok = ok[self.goes_on(i[ok], k[ok] + 1, u[ok], (wide, high))]
            bad = 0.35 * np.abs(v - self.middle) + up.clip(0) + 0.5 * k * C + 1.2 * n
            bad -= 4 * np.tanh(3 * other)
            x, z = self.world(u, v)
            best = ok[np.argsort(bad[ok])[:BEST]]
            got += [(bad[j], x[j], z[j], max(y[j], near[j]), (wide, high), deep[j]) for j in best]
        return got


def found(p: np.ndarray, f: np.ndarray, paint: np.ndarray, floor: Floor, front: str) -> dict | None:
    """The best door of a model in the form of entrances.of, or none. p, f: the model at its place in the world. paint: the color of each vertex. floor: how high somebody stands at x, z, nan where nobody can go. front: the side of the picture that its entrance looks to."""
    low, tall, t = p[:, 1].min(), np.ptp(p[:, 1]), p[f]
    out = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    wall = np.abs(out[:, 1]) < 0.9 * np.linalg.norm(out, axis=1)  # a court is no wall
    wall &= t[..., 1].min(1) < low + HIGHEST + SIZES[0][1]
    s, colors = sample(p, f[wall], 80, more=paint)
    roof, want, todo = Roof(p, f), math.radians(FRONT.get(front, 90)), []
    for a in np.radians(np.arange(0, 360, 7.5)):
        turn = 6 * abs(math.remainder(a - want, 2 * math.pi))
        todo += [(turn + bad, a, *at) for bad, *at in Side(s, colors, a, low).spots(floor, tall)]
    for _, a, x, z, y, (wide, high), deep in sorted(todo):
        if room := roof.room(x, z, a, y):
            edge = forms.frame(wide)
            return {
                "at": [round(float(x), 2), round(float(z), 2)],
                "a": round(float(math.remainder(a, 2 * math.pi)), 4),
                "y": round(float(y), 2),
                "w": round(wide - 2 * edge, 2),
                "high": round(min(high - edge, room["h"] - 0.9), 2),
                "color": hexa(forms.DOOR),
                "bare": True,  # the model has no door there, so the page draws one
                "flat": round(float(deep), 2),  # the way through an arch is level
                "room": {k: np.round(v, 2).tolist() for k, v in room.items()},
            }
    return None


def add(w: City, models: list[dict], ground: np.ndarray) -> int:
    """Writes the doors of the landmarks of a painted city. ground: how high somebody stands on each square, nan where nobody can go. Returns how many got one."""

    def floor(x: np.ndarray, z: np.ndarray) -> np.ndarray:
        i, j = ((v - o) / CELL for v, o in ((z, w.zero[1]), (x, w.zero[0])))
        ok = (i >= 0) & (j >= 0) & (i < w.shape[0]) & (j < w.shape[1])
        return np.where(
            ok, ground[np.where(ok, i, 0).astype(int), np.where(ok, j, 0).astype(int)], np.nan
        )

    got = 0
    for m, mark in zip(models, w.data["landmarks"], strict=True):
        thing = w.plan["things"][mark["i"]]
        if mark["kit"] or "parts" in mark or thing["like"] in NO_ROOM:  # planned: it has its own
            continue
        v, f, paint = load(mark["model"])
        p, (x, z) = place(v, mark["q"]), mark["q"][:2]
        p[:, 1] += w.height(np.array([x, 0.0, z]))
        if door := found(p, f, paint, floor, thing["front"]):
            m |= {"doors": [door], "words": thing["look"]}
            got += 1
    return got
