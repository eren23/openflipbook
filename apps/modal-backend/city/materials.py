"""The numbers of the materials of the 3D city, shared by what builds the pictures of them, and light in place of picture values."""

import colorsys
from typing import Any

import numpy as np

PLASTER, LEAVES, MEADOW, FLAGS, CRAG = (
    90,
    91,
    92,
    93,
    94,
)  # walls of houses, trees, the land just outside the wall, large light stones on the ground, mountains
CLASSES = ("", "walls", "roofs", "paving", "green", "sand", "water", "bodies")
HUES = (  # up to this angle on the color wheel
    (18, "red"),
    (40, "orange"),
    (66, "yellow"),
    (165, "green"),
    (195, "teal"),
    (255, "blue"),
    (300, "purple"),
    (345, "pink"),
    (360, "red"),
)


def linear(c: Any) -> np.ndarray:
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexa(c: Any) -> str:
    return "#" + "".join(f"{int(np.clip(v, 0, 255)):02x}" for v in c)


def rgb(code: str) -> tuple:
    c = str(code).lstrip("#")
    try:
        return tuple(int(c[i : i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return (200, 180, 150)


def color_name(code: str) -> str:
    """The word that a painter uses for a color."""
    c = np.array(rgb(code)) / 255
    hue, light, _ = colorsys.rgb_to_hls(*c)
    word, strong = next(w for h, w in HUES if hue * 360 <= h), np.ptp(c)
    if strong < 0.12:
        return "black" if light < 0.25 else "grey" if light < 0.75 else "white"
    if word in ("orange", "yellow") and strong < 0.4:
        return "brown" if light < 0.55 else "beige" if light < 0.75 else "cream"
    return "pink" if word == "red" and light > 0.75 else word


def bright(c: Any, part: float = 0.5, none: tuple = (150, 146, 138)) -> np.ndarray:
    """The usual color of the brighter part: lines and shadows of a drawing are not the material. none: when the painting shows nothing of this kind."""
    c = np.asarray(c, float).reshape(-1, 3)
    if not len(c):
        return np.array(none, float)
    g = c.sum(1)
    return np.median(c[g >= np.quantile(g, part)], 0)
