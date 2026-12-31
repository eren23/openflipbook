"""Where the app writes the names of the things on a painting: beside each thing, on quiet paper.

A painter that also writes the words puts them on the wrong part, and it needs a plan with boxes and
arrows that then shine through. Here the painting has no words. The names are type on top of it, so
they are always right, sharp and in the language of the reader.
"""
from __future__ import annotations

import io
from typing import TypedDict

import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageFilter

LETTER = 0.021  # the height of the letters, in widths of the picture. The browser uses the same size
WIDE = 192  # columns of the map of quiet places
ROUNDS = 6

Array = NDArray[np.float64]
YesNo = NDArray[np.bool_]


class Spot(TypedDict):
    """A thing in a painting. All numbers go from 0 to 1, across first."""

    label: str
    thing: list[float]  # left, top, right, bottom
    point: list[float]  # where the thin line of its name ends


def _size_of(label: str, ratio: float) -> tuple[float, float]:
    """The box that a name needs, as parts of the width and of the height. A long one gets two lines."""

    def wide(words: str) -> float:
        return sum(1.0 if ord(letter) > 0x2E80 else 0.52 for letter in words)

    words, lines = label.split(), [label]
    if len(words) > 1 and wide(label) > 8:
        cuts = ([" ".join(words[:k]), " ".join(words[k:])] for k in range(1, len(words)))
        lines = min(cuts, key=lambda two: max(map(wide, two)))
    return (max(map(wide, lines)) + 0.7) * LETTER, (1.2 * len(lines) + 0.3) * LETTER * ratio


def _look(picture: bytes) -> tuple[Array, Array, float]:
    """How much is painted at each place (0 is plain paper), how light it is, and the form of the sheet."""
    with Image.open(io.BytesIO(picture)) as source:
        ratio = source.width / source.height
        tiny = source.convert("RGB").resize((WIDE, round(WIDE / ratio)), Image.Resampling.BOX)
    small = np.asarray(tiny.filter(ImageFilter.GaussianBlur(0.6)), float) / 255
    down, across = np.gradient(small, axis=(0, 1))
    edges = np.sqrt((across**2 + down**2).sum(-1))
    paper = np.median(np.concatenate([small[0], small[-1], small[:, 0], small[:, -1]]), 0)
    color = np.sqrt(((small - paper) ** 2).sum(-1))
    busy = np.clip(edges * 6 + np.clip(color - 0.08, 0, 1) * 0.8, 0, 1)
    return busy, small @ np.array([0.3, 0.59, 0.11]), ratio


def _means(field: Array, size: tuple[float, float], xs: Array, ys: Array, pad: float = 0.004) -> Array:
    """The mean of a map in a box of this size, for each place of its middle."""
    rows, columns = field.shape
    total = np.pad(field.cumsum(0).cumsum(1), ((1, 0), (1, 0)))

    def edge(middles: Array, half: float, most: int) -> NDArray[np.int_]:
        return np.round((middles + half) * most).astype(int).clip(0, most)

    left, right = (edge(xs, side * (size[0] / 2 + pad), columns) for side in (-1, 1))
    top, bottom = (edge(ys, side * (size[1] / 2 + pad), rows) for side in (-1, 1))
    area = np.maximum((bottom - top)[:, None] * (right - left)[None], 1)
    return (total[bottom][:, right] - total[top][:, right] - total[bottom][:, left] + total[top][:, left]) / area


def _crossed(a: Array, b: Array, c: Array, d: Array) -> YesNo:
    """If the lines a-b and c-d cross."""

    def side(p: Array, q: Array, r: Array) -> Array:
        return (q[..., 0] - p[..., 0]) * (r[..., 1] - p[..., 1]) - (q[..., 1] - p[..., 1]) * (r[..., 0] - p[..., 0])

    return (side(a, b, c) * side(a, b, d) < 0) & (side(c, d, a) * side(c, d, b) < 0)


def _away(p: Array, a: Array, b: Array) -> Array:
    """How far p is from the lines a-b."""
    line = b - a
    at = np.clip(((p - a) * line).sum(-1) / np.maximum((line**2).sum(-1), 1e-9), 0, 1)
    far: Array = np.sqrt(((a + at[..., None] * line - p) ** 2).sum(-1))
    return far


def _through(a: Array, b: Array, middle: Array, half: Array) -> YesNo:
    """If the line a-b goes through the box around `middle`."""
    way = np.where(np.abs(b - a) < 1e-9, 1e-9, b - a)
    one, two = (middle - half - a) / way, (middle + half - a) / way
    first, last = np.minimum(one, two).max(-1), np.maximum(one, two).min(-1)
    return (first < last) & (last > 0) & (first < 1)


def _covers(middle: Array, half: Array, box: Array) -> Array:
    """How much of a name lies on the box of another thing: 0 to 1."""
    shared = np.maximum(np.minimum(middle + half, box[2:]) - np.maximum(middle - half, box[:2]), 0)
    share: Array = shared[..., 0] * shared[..., 1] / (4 * half[0] * half[1])
    return share


class _Name:
    """One name, all places where it can stand, and what each place costs before the other names stand."""

    def __init__(self, spot: Spot, others: list[Spot], busy: Array, light: Array, ratio: float) -> None:
        flat = np.array([1, 1 / ratio])  # equal lengths to both sides
        size = _size_of(spot["label"], ratio)
        xs = np.linspace(size[0] / 2 + 0.01, 1 - size[0] / 2 - 0.01, 68)
        ys = np.linspace(size[1] / 2 + 0.015, 1 - size[1] / 2 - 0.015, 48)
        self.point = np.array(spot["point"]) * flat
        self.middles = (np.stack(np.meshgrid(xs, ys), -1) * flat).reshape(-1, 2)
        self.half = np.array(size) / 2 * flat
        self.ends = np.clip(self.point, self.middles - self.half, self.middles + self.half)
        self.shade = _means(light, size, xs, ys).ravel()
        far = np.sqrt(((self.ends - self.point) ** 2).sum(-1))
        cost = 3 * _means(busy, size, xs, ys).ravel() + 3 * far
        cost += 12 * np.clip(far - 0.15, 0, 1) ** 2 + 6 * np.clip(0.03 - far, 0, 1) / 0.03
        for other in (spot, *others):
            cost += 8 * (np.abs(np.array(other["point"]) * flat - self.middles) < self.half + 0.012).all(-1)
        for other in others:
            left, top, right, bottom = other["thing"]
            if (right - left) * (bottom - top) < 0.15:  # on a small thing, a name reads as the name of this thing
                cost += 4 * _covers(self.middles, self.half, np.array(other["thing"]) * np.tile(flat, 2))
        self.cost: Array = cost
        self.at = int(cost.argmin())

    def cost_beside(self, other: _Name) -> Array:
        """What each place costs because the other name and its line are there."""
        middle, end = other.middles[other.at], other.ends[other.at]
        cost: Array = 20 * (np.abs(self.middles - middle) < self.half + other.half + 0.008).all(-1)
        cost = cost + 6 * _crossed(self.ends, self.point, end, other.point)
        cost += 5 * (_away(other.point, self.ends, self.point) < 0.014)
        cost += 8 * _through(self.ends, self.point, middle, other.half + 0.004)
        return cost + 8 * _through(end, other.point, self.middles, self.half + 0.004)


def place(picture: bytes, spots: list[Spot]) -> list[tuple[list[float], bool]]:
    """For each thing the box of its name (left, top, right, bottom), and if its letters are light."""
    busy, light, ratio = _look(picture)
    names = [_Name(spot, [other for other in spots if other is not spot], busy, light, ratio) for spot in spots]
    for _ in range(ROUNDS):
        for name in names:
            beside = [name.cost_beside(other) for other in names if other is not name]
            name.at = int((name.cost + sum(beside)).argmin())
    form = np.array([1, 1 / ratio] * 2)
    return [
        (
            [round(float(v), 4) for v in np.concatenate([n.middles[n.at] - n.half, n.middles[n.at] + n.half]) / form],
            bool(n.shade[n.at] < 0.42),
        )
        for n in names
    ]
