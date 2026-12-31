"""Where can a person walk on a 3D model? A flood from the open ground climbs steps, and stops at walls and low ceilings.

Result: two grids of the ground. high: height of the floor in metres. shut: nobody can stand here.
"""

from typing import Any

import numpy as np
from scipy import ndimage as nd
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

STEP, HEAD = (
    0.6,
    1.9,
)  # highest step and room for a head, in metres. On squares of half a metre this is also a slope of 50 degrees
SLICE = 0.15  # metres of one layer


def sample(v: np.ndarray, f: np.ndarray, per: float, seed: int = 1, more: Any = None) -> tuple:
    """Points on the triangles, about "per" for each square metre, with the upward part of the normal. more: something else that each vertex has, for example its color."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    n = np.cross(b - a, c - a)
    area = np.linalg.norm(n, axis=1) / 2
    rng = np.random.default_rng(seed)
    many = rng.poisson(area * per)
    i = np.repeat(np.arange(len(f)), many)
    r, s = rng.random(len(i)), rng.random(len(i))
    flip = r + s > 1
    r[flip], s[flip] = 1 - r[flip], 1 - s[flip]

    def there(q: np.ndarray) -> np.ndarray:
        a, b, c = q[f[i, 0]], q[f[i, 1]], q[f[i, 2]]
        return a + (b - a) * r[:, None] + (c - a) * s[:, None]

    if more is not None:
        return there(v), there(more)
    return there(v), (np.abs(n[:, 1]) / np.maximum(1e-9, 2 * area))[i]


def walkable(
    v: np.ndarray,
    f: np.ndarray,
    zero: np.ndarray,
    shape: tuple,
    cell: float,
    top: float = np.inf,
    per: float = 60,
) -> tuple:
    """v, f: a model at its place in metres. Returns the grids (high, shut). Only cells with a part of the model are kept, so that a mountain costs no more than a house."""
    low = v[f].min(1)[:, 1] < top
    p, up = sample(v, f[low], per)
    j, i = ((p[:, 0] - zero[0]) / cell).astype(int), ((p[:, 2] - zero[1]) / cell).astype(int)
    k = np.floor(p[:, 1] / SLICE).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < shape[0]) & (j < shape[1]) & (k >= 0) & (p[:, 1] < top + 3)
    i, j, k, up = i[ok], j[ok], k[ok], up[ok]
    if not len(i):
        return np.zeros(shape), np.zeros(shape, bool)
    i0, j0 = i.min() - 3, j.min() - 3
    h, w = i.max() - i0 + 4, j.max() - j0 + 4
    climb, a, b = (
        round(STEP / SLICE),
        round(STEP / SLICE) + 1,
        round(HEAD / SLICE),
    )  # what one can climb is no wall
    tall = (
        int(k.max()) + b + climb + 3
    )  # layers of one column, with empty ones at its top: neighbors in a list are never neighbors by accident
    key = ((i - i0) * w + (j - j0)) * tall + k
    full = np.unique(key)
    floor, many = np.unique(
        key[up > 0.6], return_counts=True
    )  # also a stair that the model shows as a slope
    floor = floor[many >= max(2, per * cell**2 * 0.12)]  # a floor covers a good part of the square
    ground = np.ones(h * w, bool)
    ground[full[full % tall < round(0.45 / SLICE)] // tall] = False
    stand = np.union1d(floor, np.flatnonzero(ground) * tall)
    over = np.searchsorted(full, stand + a + 1)
    free = stand[np.append(full, np.iinfo(np.int64).max)[over] > stand + b]  # room for a head
    rim = np.zeros((h, w), bool)
    rim[[0, -1]] = rim[:, [0, -1]] = True
    free = np.union1d(free, np.flatnonzero(rim) * tall)
    got = flood(free, w, tall, climb)
    any_, first = np.zeros(h * w, bool), np.zeros(h * w, np.int64)
    any_[got // tall] = True
    first[got[::-1] // tall] = (
        got[::-1] % tall
    )  # the lowest floor that one can reach, and what lies on it up to the height of a step
    at = np.flatnonzero(any_)
    for _ in range(3):
        first[at] = (
            got[np.searchsorted(got, at * tall + first[at] + climb, side="right") - 1] % tall
        )
    level, any_ = first.reshape(h, w) * SLICE, any_.reshape(h, w)
    high, block = np.zeros(shape), np.zeros(shape, bool)
    at = (slice(max(0, i0), min(shape[0], i0 + h)), slice(max(0, j0), min(shape[1], j0 + w)))
    cut = (slice(at[0].start - i0, at[0].stop - i0), slice(at[1].start - j0, at[1].stop - j0))
    high[at], block[at] = np.where(level > SLICE, level + SLICE / 2, 0)[cut], ~any_[cut]
    part, _ = nd.label(block, np.ones((3, 3)))
    block &= np.bincount(part.ravel())[part] > 3  # a loose splinter stops nobody, a thin wall does
    return smooth(high, block), block


def settle(
    v: np.ndarray,
    f: np.ndarray,
    zero: np.ndarray,
    shape: tuple,
    cell: float,
    view: tuple[float, float],
    most: float = 2.1,
) -> tuple:
    """Sinks a model until its own stairs begin at the ground, along the line of sight so that the painting still fits.

    view: horizontal way (x, z) of the line of sight for each metre down. Returns how deep, and the grids."""
    best = None
    for s in np.arange(0, most, 0.3):
        p = v + np.array([view[0] * s, -s, view[1] * s])
        high = walkable(p, f, zero, shape, cell, per=24)[0]
        area = float((high > 0.3).sum()) * cell**2
        if best is None or area > best[0] * 1.6 + 30:  # deeper only for much more ground
            best = (area, s)
    s = best[1]
    return s, *walkable(v + np.array([view[0] * s, -s, view[1] * s]), f, zero, shape, cell)


def flood(free: np.ndarray, w: int, tall: int, climb: int) -> np.ndarray:
    """All floors that one can reach from the first one, at most "climb" layers up or down for each step. free: sorted numbers, column * tall + layer. w: columns in a row."""
    ones, twos = [], []
    for to in (1, w):
        here = np.flatnonzero(free // tall % w < w - 1) if to == 1 else np.arange(len(free))
        for d in range(-climb, climb + 1):
            want = free[here] + to * tall + d
            n = np.minimum(np.searchsorted(free, want), len(free) - 1)
            m = free[n] == want
            ones.append(here[m])
            twos.append(n[m])
    i, j = np.concatenate(ones), np.concatenate(twos)
    _, part = connected_components(
        coo_matrix((np.ones(len(i), bool), (i, j)), (len(free), len(free))), directed=False
    )
    return free[part == part[0]]


def smooth(high: np.ndarray, block: np.ndarray) -> np.ndarray:
    """The usual height around each square, so that a slope of a model does not shake."""
    m = nd.median_filter(high, 3)
    return np.where(block, 0, np.where(np.abs(m - high) < STEP, m, high))
