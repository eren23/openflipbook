"""The numbers of the materials of the 3D city, shared by what builds the pictures of them, and light in place of picture values."""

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


def linear(c: Any) -> np.ndarray:
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexa(c: Any) -> str:
    return "#" + "".join(f"{int(np.clip(v, 0, 255)):02x}" for v in c)


def bright(c: Any, part: float = 0.5, none: tuple = (150, 146, 138)) -> np.ndarray:
    """The usual color of the brighter part: lines and shadows of a drawing are not the material. none: when the painting shows nothing of this kind."""
    c = np.asarray(c, float).reshape(-1, 3)
    if not len(c):
        return np.array(none, float)
    g = c.sum(1)
    return np.median(c[g >= np.quantile(g, part)], 0)
