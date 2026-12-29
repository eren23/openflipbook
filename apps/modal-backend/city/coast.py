"""The shore as the painter drew it. A plan has straight lines, and the painter draws beaches, rocks and bends beside them.

The painting shows what its own water and its own land look like: the water far from the shore of the plan, and the land behind it. Between them the colors decide, and where they do not know, the plan does.
"""

import math

import numpy as np
from scipy import ndimage as nd
from skimage.color import rgb2lab

from city.painted import CELL

FAR = 20.0  # metres: no painter puts a shore further from its place
SURE = 4.0  # one color cannot say more than this, as a logarithm
BAY = 3.0  # metres: a bay or a tongue of land is twice as wide at least
SPECK = 40.0  # square metres: a smaller rock or pool is a stroke of the brush
TOWN = (
    3.0,
    14.0,
)  # metres: up to here the town needs the shore of the plan, from here on the painter is free


def shades(art: np.ndarray) -> tuple:
    """The place of each color in a box of 24 x 24 x 24 colors."""
    low, wide = np.array([0, -60, -60]), np.array([100, 120, 120])
    bins = ((rgb2lab(art) - low) / wide * 24).astype(int).clip(0, 23)
    return tuple(np.moveaxis(bins, -1, 0))


def common(tint: tuple, where: np.ndarray) -> np.ndarray:
    """How usual the color of each square is in this part of the painting."""
    got = np.zeros((24, 24, 24))
    np.add.at(got, tuple(t[where] for t in tint), 1.0)
    got = nd.gaussian_filter(got, 0.9)
    return got[tint] / max(got.sum(), 1e-9)


def _around(odds: np.ndarray, sure: np.ndarray) -> np.ndarray:
    """What the colors of about one metre say together. Behind a house or a tree this is what they say beside it."""
    got, left = np.zeros(odds.shape), np.ones(odds.shape)
    for far in (1, 2, 4, 8):
        share = nd.gaussian_filter(sure, far / CELL)
        part = left * np.minimum(1, 2 * share)
        got += part * nd.gaussian_filter(odds * sure, far / CELL) / np.maximum(share, 1e-6)
        left -= part
    return got


def _wide(got: np.ndarray, plan: np.ndarray) -> np.ndarray:
    """Without what is too narrow for a bay. A brook of the plan may be narrower."""
    half = nd.maximum_filter(nd.distance_transform_edt(plan), size=round(2 * FAR / CELL))
    n = math.ceil(2 * BAY / CELL)  # the picture ends, the water does not
    more, r = (np.pad(m, n, "edge") for m in (got, np.minimum(BAY / CELL, 0.7 * half)))
    core = nd.distance_transform_edt(more) > r
    return got & (nd.distance_transform_edt(~core) <= r)[n:-n, n:-n]


def _tidy(water: np.ndarray, plan: np.ndarray, sure: np.ndarray) -> np.ndarray:
    """Only water that belongs to the water of the plan, without teeth and specks."""
    water = _wide(water, plan)
    water = ~_wide(~water, ~plan)
    n = nd.label(water)[0]
    water &= np.isin(n, np.unique(n[sure & water]))
    n = nd.label(~water)[0]
    small = np.bincount(n.ravel()) * CELL**2 < SPECK
    small[0] = False
    return water | small[n]


def _flowing(water: np.ndarray, plan: np.ndarray, deep: np.ndarray, half: np.ndarray) -> np.ndarray:
    """Without dams. Where painted land cuts a river in two, it is the foot of a wall or a shadow, and the plan decides. deep: metres to the shore of the plan. half: half as wide as the river there."""
    firm = nd.distance_transform_edt(water) * CELL > 0.3 * half
    piece, (gap, n) = nd.label(firm)[0], nd.label(plan & ~firm & (deep > 0.5 * half))
    for i in range(1, n + 1):
        here = gap == i
        if len(np.unique(piece[firm & nd.binary_dilation(here, iterations=3)])) > 1:
            far = nd.distance_transform_edt(~here) * CELL
            water = water | (plan & (far < half + 1))
    return water


def _colors(
    tint: tuple, waters: list, land: np.ndarray, hidden: np.ndarray, leaves: np.ndarray
) -> np.ndarray:
    """Do the colors around each square say water (more than 0) or land?"""
    wet, dry = np.mean([common(tint, m) for m in waters], 0) + 1e-6, common(tint, land) + 1e-6
    leaf = common(tint, leaves & ~hidden)
    sure = ~hidden * np.where(leaves, (wet + dry) / (wet + dry + leaf), 1.0)
    return _around(np.log(wet / dry).clip(-SURE, SURE), sure)


def painted(
    art: np.ndarray, wet: np.ndarray, hidden: np.ndarray, leaves: np.ndarray, room: np.ndarray
) -> np.ndarray:
    """The water of the painting. All are pictures of the ground from above.

    art: the colors. wet: the water of the plan. hidden: something stands before this ground. leaves: in the plan it is a tree, and a painter may leave trees out. room: metres to the next thing that needs the shore of the plan.
    """
    deep = nd.distance_transform_edt(wet) * CELL
    out = nd.distance_transform_edt(~wet) * CELL - deep  # metres from the water of the plan
    half = nd.maximum_filter(deep, size=round(2 * FAR / CELL))  # half as wide as the water here
    river, clear = half < 0.45 * FAR, ~hidden & ~leaves
    core, land = clear & (deep > np.minimum(0.55 * half, 6)), clear & (out > 9) & (out < 45)
    town = np.clip((TOWN[1] - room) / (TOWN[1] - TOWN[0]), 0, 1) ** 2
    held = (1 - town) / np.clip(half / 2, 1.5, 8) + 2 * town  # the price of a metre beside the plan
    near = np.abs(out) < np.minimum(FAR, 1.2 * half + 1)
    tint, got = shades(art), wet
    for _ in range(3):  # what the plan calls water may hold some painted land, and then less of it
        waters = [m for m in (core & got & river, core & got & ~river) if m.sum() * CELL**2 > 100]
        if not waters or (land & ~got).sum() * CELL**2 < 100:
            return wet
        got = np.where(near, _colors(tint, waters, land & ~got, hidden, leaves) > out * held, wet)
    return _flowing(_tidy(got, wet, deep > np.minimum(0.55 * half, 3)), wet, deep, half)
