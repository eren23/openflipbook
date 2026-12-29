"""The trees that the painter added to a plan. In the painting they look like a wood, so a person who walks there must find it."""

import math

import numpy as np
from scipy import ndimage as nd
from scipy.spatial import cKDTree

from city.coast import common, shades
from city.planned import ZERO, Planned
from city.woods import HIGH

APART = 5.5  # meters from one tree to the next
LEAST = 0.01  # a smaller share of the painting does not show how its leaves look


def leaves(art: np.ndarray, own: np.ndarray, trees: np.ndarray, wet: np.ndarray) -> np.ndarray:
    """Do the colors around each pixel look like the trees of this painting (more than 0), or like its ground and water? own: the thing of the plan that stands there, or -1."""
    kind, free = shades(art), own < 0
    leaf, ground = common(kind, trees) + 1e-6, free & ~wet
    for _ in range(3):  # some of what the plan calls ground is an added tree
        rest = np.maximum(common(kind, ground), common(kind, free & wet)) + 1e-6
        got = nd.gaussian_filter(np.log(leaf / rest).clip(-4, 4), 3)
        ground = free & ~wet & (got < 0)
    return np.where(free | trees, got, -4)


def _sure(place: Planned, like: np.ndarray, at: np.ndarray, tall: float) -> np.ndarray:
    """How sure is a tree at each of these places? It needs leaves from its foot to its top."""
    foot, got = place.height(*at.T), []
    for part in (0.15, 0.4, 0.65, 0.9):
        u, v, _ = place.cam.see(np.column_stack([at[:, 0], foot + part * tall, at[:, 1]])).T
        got.append(nd.map_coordinates(like, [v, u], order=1, cval=-4))
    return np.where(np.min(got, 0) > 0, np.mean(got, 0), 0)


def added(place: Planned, art: np.ndarray, own: np.ndarray, wet: np.ndarray) -> list:
    """Rows like the trees of the plan. art: the painting. own and wet: the thing of the plan and its water at each pixel."""
    trees = own >= len(place.things) - len(place.trees)
    if trees.mean() < LEAST:
        return []
    old = np.array(place.trees, float)
    old = old[old[:, 4] > 0] if old[:, 4].any() else old
    tall = float(np.mean([t[2] * HIGH[int(t[3])] for t in old]))
    at = np.argwhere(place.open())[:, ::-1] + ZERO
    at = at[cKDTree(np.array(place.trees, float)[:, :2]).query(at)[0] > APART]
    sure = _sure(place, leaves(art, own, trees, wet), at, tall)
    got: list = []
    for p in at[np.argsort(-sure, kind="stable")][: (sure > 1).sum()]:
        if all(math.dist(p, q) > APART for q in got):
            got.append(p)
    rng, near = np.random.default_rng(1), cKDTree(old[:, :2])
    out = []
    for x, z in got:  # each one looks like a tree of the plan near it
        _, some = near.query((x, z), min(12, len(old)))
        size, kind = old[rng.choice(np.atleast_1d(some)), 2:4]
        out.append([float(x), float(z), round(float(size), 2), int(kind), 0])
    return out
