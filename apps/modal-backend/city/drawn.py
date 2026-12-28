"""Draws a planned place as a camera sees it: the ground with its heights, and bodies made of four-cornered faces.

World: x to the right, y up, z to the viewer, in meters (fit.Camera).
"""

from collections.abc import Sequence
from typing import NamedTuple

import cv2
import numpy as np

from city.fit import Camera

SUN = np.array([-0.62, 0.66, 0.42]) / np.linalg.norm([-0.62, 0.66, 0.42])
REACH = 720.0  # meters around the middle that get shadows
SIDE = 2400  # points of the shadow map


class View(NamedTuple):
    picture: np.ndarray  # (h, w, 3)
    face: np.ndarray  # the number of the face at each pixel, -1: the ground
    at: np.ndarray  # (h, w, 3) the place in the world that each pixel shows
    sun: np.ndarray  # (h, w) sun on each wall. 0: in a shadow, less: looks away, nan: no wall


class Sheet:
    """A picture that keeps the nearest face at each pixel. near: larger is nearer, and flat faces are flat in it too."""

    def __init__(self, w: int, h: int, near: np.ndarray | None = None):
        self.near = np.full((h, w), -np.inf) if near is None else near
        self.face = np.full((h, w), -1, np.int32)

    def fill(self, xy: np.ndarray, near: np.ndarray) -> None:
        """xy: (n, 4, 2) corners in pixels, near: (n, 4)."""
        h, w = self.near.shape
        low, high = np.floor(xy.min(1)).astype(int), np.ceil(xy.max(1)).astype(int) + 1
        for i in np.flatnonzero((high > 0).all(1) & (low[:, 0] < w) & (low[:, 1] < h)):
            x0, y0 = np.maximum(0, low[i])
            x1, y1 = min(w, high[i, 0]), min(h, high[i, 1])
            flat = plane(xy[i], near[i])
            if flat is None:
                continue
            m = np.zeros((y1 - y0, x1 - x0), np.uint8)
            corners = np.round((xy[i] - (x0, y0) - 0.5) * 16).astype(np.int32)
            cv2.fillConvexPoly(m, corners, 1, cv2.LINE_8, 4)
            (x, y), a, gx, gy = flat
            v = a + gx * (np.arange(x0, x1) + 0.5 - x) + gy * (np.arange(y0, y1)[:, None] + 0.5 - y)
            old = self.near[y0:y1, x0:x1]
            new = (m > 0) & (v > old)
            old[new] = v[new]
            self.face[y0:y1, x0:x1][new] = i


def _area2(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])


def plane(q: np.ndarray, d: np.ndarray) -> tuple | None:
    """A corner, the value there, and how much the value grows on each pixel to the right and down. None: the face is only a line."""
    larger = abs(_area2(q[0], q[1], q[2])) > abs(_area2(q[0], q[2], q[3]))
    k = [0, 1, 2] if larger else [0, 2, 3]
    (a, b, c), (da, db, dc) = q[k], d[k]
    n = _area2(a, b, c)
    if abs(n) < 1e-6:
        return None
    gx = ((db - da) * (c[1] - a[1]) - (dc - da) * (b[1] - a[1])) / n
    gy = ((dc - da) * (b[0] - a[0]) - (db - da) * (c[0] - a[0])) / n
    return a, da, gx, gy


def normals(q: np.ndarray) -> np.ndarray:
    out = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    return out / np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]


class Ground:
    """Heights on a grid, and one picture of its colors from above. zero: x and z of the first height, and of the corner of the picture."""

    def __init__(
        self,
        zero: Sequence[float],
        step: float,
        rise: np.ndarray,
        colors: np.ndarray,
        scale: float,
    ):
        self.zero, self.step, self.rise = np.array(zero, float), step, rise.astype(np.float32)
        self.colors, self.scale = colors, scale  # pixels for each meter
        dz, dx = np.gradient(self.rise, step)
        self.slope = dx.astype(np.float32), dz.astype(np.float32)

    def faces(self) -> np.ndarray:
        """The squares of the grid that are not flat ground at height 0."""
        r = self.rise
        high = np.maximum.reduce([r[:-1, :-1], r[1:, :-1], r[1:, 1:], r[:-1, 1:]])
        i, j = np.nonzero(high > 0.02)
        corners = [
            np.stack([(j + b) * self.step, r[i + a, j + b], (i + a) * self.step], -1)
            for a, b in ((1, 0), (1, 1), (0, 1), (0, 0))
        ]
        return np.add(np.stack(corners, 1), (self.zero[0], 0, self.zero[1]))

    def on(self, grid: np.ndarray, x: np.ndarray, z: np.ndarray) -> np.ndarray:
        """The values of a grid of the heights at these places."""
        u, v = (
            np.atleast_2d(np.asarray((p - o) / self.step, np.float32))
            for p, o in zip((np.asarray(x), np.asarray(z)), self.zero, strict=True)
        )
        got = cv2.remap(grid, u, v, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        return got.reshape(np.shape(x))

    def look(self, x: np.ndarray, z: np.ndarray, picture: np.ndarray | None = None) -> np.ndarray:
        """The colors of these places, or the numbers of another picture of the same size."""
        u, v = (
            np.float32((p - o) * self.scale - 0.5) for p, o in zip((x, z), self.zero, strict=True)
        )
        how = cv2.INTER_LINEAR if picture is None else cv2.INTER_NEAREST
        art = self.colors if picture is None else picture
        return cv2.remap(art, u, v, how, borderMode=cv2.BORDER_REPLICATE)


def _shadow(q: np.ndarray, at: np.ndarray) -> np.ndarray:
    """1 where the sun reaches these places, 0 where a face stands before them."""
    e = np.cross([0, 1, 0], SUN)
    e /= np.linalg.norm(e)
    up, k = np.cross(SUN, e), SIDE / (2 * REACH)
    s = Sheet(SIDE, SIDE)
    s.fill(np.stack([q @ e * k + SIDE / 2, SIDE / 2 - q @ up * k], -1), q @ SUN)
    i, j = (
        np.clip(v.astype(int), 0, SIDE - 1) for v in (SIDE / 2 - at @ up * k, at @ e * k + SIDE / 2)
    )
    return at @ SUN > s.near[i, j] - 0.6


def draw(cam: Camera, ground: Ground, q: np.ndarray, colors: np.ndarray) -> View:
    """q: (n, 4, 3) faces that look out of their bodies, colors: (n, 3)."""
    u, v = np.meshgrid(np.arange(cam.w) + 0.5, np.arange(cam.h) + 0.5)
    ray = cam.ray(u, v)
    sheet = Sheet(cam.w, cam.h, np.maximum(-ray[..., 1], 1e-9) / cam.at[1])  # flat ground
    hills = ground.faces()
    both = np.concatenate([hills, q])
    s, out = cam.see(both), normals(both)
    seen = ((cam.at - both.mean(1)) * out).sum(1) > 0
    seen[: len(hills)] = True
    good = np.flatnonzero(seen & (s[..., 2] > 1).all(1))
    sheet.fill(s[good, :, :2], 1 / s[good, :, 2])
    face = np.where(sheet.face >= 0, good[sheet.face], -1) - len(hills)
    at = cam.at + ray / sheet.near[..., None]
    land = face < 0
    x, z = at[..., 0], at[..., 2]
    picture = ground.look(x, z).astype(np.float32)
    way = np.dstack(
        [-ground.on(ground.slope[0], x, z), np.ones_like(x), -ground.on(ground.slope[1], x, z)]
    )
    way /= np.linalg.norm(way, axis=-1, keepdims=True)
    way[~land] = out[face[~land] + len(hills)]
    picture[~land] = colors[face[~land]]
    turned = way @ SUN
    light = np.maximum(0, turned) * _shadow(
        both, at + 0.9 * way
    )  # a little outside: no face shades itself
    picture *= (0.6 + 0.5 * light)[..., None]
    sun = np.where(~land & (np.abs(way[..., 1]) < 0.3), light + np.minimum(0, turned), np.nan)
    return View(np.clip(picture, 0, 255).astype(np.uint8), np.where(land, -1, face), at, sun)
