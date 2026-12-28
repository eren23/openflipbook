"""What the page needs to find the painter's colors by itself: the usual color of each material in the painting, and which material each point of the 3D city shows from the painter's place.

The page draws the city from there, measures the same points, and corrects its materials until both are equal.
"""

from collections import defaultdict
from typing import Any

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

from city.fit import Camera
from city.houses import corners
from city.materials import CLASSES, CRAG, FLAGS, LEAVES, MEADOW, PLASTER

# The page uses the same numbers: roofs in the shade and in the sun, ground in the shade and in the sun, the first 3D body
DARK, BRIGHT, SHADED, SUNNY, BODY = 250, 251, 248, 249, 7
SAME = 24  # two colors of roofs that differ less count as one
NAMES = {k: n for k, n in enumerate(CLASSES[:BODY]) if k}
NAMES |= {LEAVES: "leaves", MEADOW: "meadow", FLAGS: "flags", CRAG: "crag"}
GROUND = (3, 4, 5, MEADOW, FLAGS)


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


def covered(painting: np.ndarray, sides: list) -> np.ndarray:
    """The colors of the painting on these sides of the roofs."""
    im = Image.new("1", painting.shape[1::-1])
    for _, q in sides:
        ImageDraw.Draw(im).polygon(q, fill=1)
    return painting[np.asarray(im)]


def shade(painting: np.ndarray, sides: list, least: int = 12) -> tuple[float, dict]:
    """How much brighter the roofs in the sun are, and the direction and the usual color of those in the shade and in the sun. Nothing if the painting shows roofs from one side only."""
    got = {}
    for turn in range(8):
        mine = [s for s in sides if s[0] == turn]
        if len(mine) >= least and len(c := covered(painting, mine)) > 200:
            got[turn] = usual(c)
    if len(got) < 2:
        return 0.0, {}
    dark, *_, bright = sorted(got, key=lambda t: got[t].sum())
    return got[bright].sum() / max(1, got[dark].sum()), {
        dark: ("dark", DARK, got[dark]),
        bright: ("bright", BRIGHT, got[bright]),
    }


def alike(painting: np.ndarray, districts: list) -> list:
    """For each district the sides of all roofs with the same color. Brown roofs beside white ones would look like roofs in the shade."""
    colors = [usual(c) if len(c := covered(painting, d)) else None for d in districts]
    known = [(c, d) for c, d in zip(colors, districts, strict=True) if c is not None]
    return [[s for b, d in known if abs(a - b).max() < SAME for s in d] for a, _ in known]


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


def shadows(kinds: np.ndarray, light: np.ndarray, k: int, least: int = 400) -> dict:
    """The pixels of a shadow on the ground, and of the same ground in the sun close to it. They are of one kind, the one with the most shade. light: how much of the sun falls there. Half of the pixels in the sun still tell the color of the ground."""
    got: dict = {}
    some = (np.indices(kinds.shape) // (8 * k)).sum(0) % 2 == 0
    for kind in GROUND:
        dark, bright = (
            nd.binary_erosion((kinds == kind) & m, iterations=2 * k)
            for m in (light < 0.1, light > 0.5)
        )
        bright &= some & nd.binary_dilation(dark, iterations=12 * k)
        if bright.sum() > least and dark.sum() > (got["dark"].sum() if got else least):
            got = {"dark": dark, "bright": bright}
    return got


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
    light: np.ndarray | None = None,
    parts: list | None = None,
) -> tuple[dict, np.ndarray]:
    """painting: picture without lettering, in work pixels. label: what it shows there. own: what the 3D city shows there. houses: the painted ones, parts: their districts. light: how much of the sun falls on the ground, if a drawing tells it. -> colors, points"""
    if ink:  # the page draws the lines itself, so only the color between them counts
        painting = np.dstack([nd.grey_closing(painting[..., i], 9) for i in range(3)])
    painting = painting.astype(float)
    districts = defaultdict(list)
    for q, n in zip(houses, parts or [0] * len(houses), strict=True):
        districts[n].append(q)
    # a roof that looks away from the sun still gets a little of it, a shadow on the ground gets none
    cast = {} if light is None or ink else shadows(np.where(label == own, own, 0), light, k)
    sides = [] if cast or ink else [slopes(cam, d, k) for d in districts.values()]
    # the roofs of another group may all lie in the sun
    (_, roofs), sides = max(
        ((shade(painting, g), g) for g in alike(painting, sides)),
        key=lambda s: s[0][0],
        default=((0.0, {}), []),
    )
    if cast:
        label = np.where(cast["dark"] | cast["bright"], 0, label)
    out = {**colors(painting, label), **{n: c for n, _, c in roofs.values()}}
    out |= {n: usual(painting[m]) for n, m in cast.items()}
    if ink:
        out = {n: before_ink(c, ink) for n, c in out.items()}
    seen = points(own, sides, roofs, k)
    for n, m in cast.items():
        seen[m[::k, ::k]] = {"dark": SHADED, "bright": SUNNY}[n]
    return {n: [round(float(v), 1) for v in c] for n, c in out.items()}, seen
