"""What the page needs to find the painter's colors by itself: the usual color of each material in the painting, and which material each point of the 3D city shows from the painter's place.

The page draws the city from there, measures the same points, and corrects its materials until both are equal.
"""

from typing import Any

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

from city.fit import Camera
from city.houses import corners
from city.materials import CLASSES, CRAG, FLAGS, LEAVES, MEADOW, PLASTER

# The page uses the same numbers: roofs in the shade and in the sun, house walls in the shade and in the sun, the first 3D body
DARK, BRIGHT, SHADED, SUNNY, BODY = 250, 251, 248, 249, 7
# a wall that looks so far away from the sun of the drawing is in the shade on the page too, where the sun stands a bit to the side
AWAY = -0.35
NAMES = {k: n for k, n in enumerate(CLASSES[:BODY]) if k}
NAMES |= {LEAVES: "leaves", MEADOW: "meadow", FLAGS: "flags", CRAG: "crag"}


def usual(c: np.ndarray, part: float = 0.4) -> np.ndarray:
    """The usual color of some points. Takes the brighter part: painted shadows and lines are not the material."""
    g = c.sum(1)
    return np.median(c[g >= np.quantile(g, part)], 0)


def before_ink(c: Any, ink: dict) -> np.ndarray:
    """The color that the pen of the page turns into the color c on its paper."""
    paper = np.array([int(ink["paper"][i : i + 2], 16) for i in (1, 3, 5)], float)
    share = (np.asarray(c, float) / paper - (1 - ink["wash"])) / (1.02 - (1 - ink["wash"]))
    return paper * np.clip(share, 0.02, 1) ** (1 / ink["lift"])


def slopes(cam: Camera, houses: list, k: float) -> list:
    """The sides of the roofs that the painter sees: (one of eight directions, outline in the picture without its edges)."""
    out = []
    for q in houses:
        p = corners(q)
        for side in ((8, 9, 13, 12), (11, 10, 13, 12)):
            s = p[list(side)]
            up = np.cross(s[1] - s[0], s[2] - s[0])
            up *= np.sign(up[1]) / np.linalg.norm(up)
            c = s.mean(0)
            steep = up[1] < 0.98  # a flat roof has no side in the shade
            if steep and up @ (cam.at - c) > 0.25 * np.linalg.norm(cam.at - c):
                out.append(
                    (
                        round(np.degrees(np.arctan2(up[2], up[0])) / 45) % 8,
                        [tuple(v) for v in cam.see(c + (s - c) * 0.7)[:, :2] * k],
                    )
                )
    return out


def shade(painting: np.ndarray, sides: list, least: int = 12) -> dict:
    """The direction of the roofs in the shade and in the sun, with their usual colors. Nothing if the painting shows roofs from one side only."""
    got = {}
    for turn in range(8):
        im = Image.new("1", painting.shape[1::-1])
        mine = [q for t, q in sides if t == turn]
        for q in mine:
            ImageDraw.Draw(im).polygon(q, fill=1)
        if len(mine) >= least and np.asarray(im).sum() > 200:
            got[turn] = usual(painting[np.asarray(im)])
    if len(got) < 2:
        return {}
    dark, bright = min(got, key=lambda t: got[t].sum()), max(got, key=lambda t: got[t].sum())
    return {dark: ("dark", DARK, got[dark]), bright: ("bright", BRIGHT, got[bright])}


def colors(painting: np.ndarray, label: np.ndarray) -> dict:
    """The usual painted color of each material and of each 3D body, away from its edges."""
    out = {}
    for k in (int(v) for v in np.unique(label) if v in NAMES or BODY <= v < PLASTER):
        m = nd.binary_erosion(label == k)
        c = painting[m]
        if NAMES.get(k) == "green":  # a painted garden is half paths
            leafy = c[(c[:, 1] > c[:, 0] - 6) & (c[:, 1] > c[:, 2] + 18)]
            c = leafy if len(leafy) > 200 else c
        if m.sum() > 60:
            out[NAMES.get(k, str(k - BODY))] = usual(c)
    return out


def points(label: np.ndarray, sides: list, roofs: dict, k: int) -> np.ndarray:
    """Which material each pixel of the painting shows in the 3D city. Pixels at an edge, and house walls, which are only a few pixels high, do not count."""
    h, w = label.shape[0] // k, label.shape[1] // k
    out = label.reshape(h, k, w, k)[:, 0, :, 0].copy()
    out[
        (nd.minimum_filter(label, k + 1) != nd.maximum_filter(label, k + 1))[::k, ::k]
        | (out == PLASTER)
    ] = 0
    out[nd.minimum_filter(out, 3) != nd.maximum_filter(out, 3)] = 0
    im = Image.new("L", (w, h))
    for turn, q in sides:
        if turn in roofs:
            ImageDraw.Draw(im).polygon([(x / k, y / k) for x, y in q], fill=roofs[turn][1])
    a = np.asarray(im)
    return np.where((out == 2) & (a > 0), a, out).astype(np.uint8)


def wanted(
    cam: Camera,
    painting: np.ndarray,
    label: np.ndarray,
    own: np.ndarray,
    houses: list,
    k: int,
    ink: dict | None = None,
    sun: np.ndarray | None = None,
) -> tuple[dict, np.ndarray]:
    """painting: picture without lettering, in work pixels. label: what it shows there. own: what the 3D city shows there. houses: the painted ones. sun: how much of it falls on each house wall, if this is known. -> colors, points"""
    if ink:  # the page draws the lines itself, so only the color between them counts
        painting = np.dstack([nd.grey_closing(painting[..., i], 9) for i in range(3)])
    painting = painting.astype(float)
    sides = slopes(cam, houses, k)
    roofs = {} if ink else shade(painting, sides)
    out = {**colors(painting, label), **{n: c for n, _, c in roofs.values()}}
    if ink:
        out = {n: before_ink(c, ink) for n, c in out.items()}
    seen = points(own, sides, roofs, k)
    # flat roofs: the walls tell how light the shade is
    if sun is not None and not roofs and not ink:
        for name, code, m in (("dark", SHADED, sun < AWAY), ("bright", SUNNY, sun > 0.25)):
            m = nd.binary_erosion(m & (own == PLASTER), iterations=2)
            if m.sum() > 400:
                out[name] = usual(painting[m])
                seen[m[::k, ::k]] = code
    return {n: [round(float(v), 1) for v in c] for n, c in out.items()}, seen
