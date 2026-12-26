"""The picture of the ground that the page draws."""

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.painted import CELL, City

PIXEL = 1.0  # metres of one point of the ground picture


def _far(g: np.ndarray) -> np.ndarray:
    return (nd.distance_transform_edt(g) - nd.distance_transform_edt(~g)) * CELL


def ground_picture(
    w: City,
    frame: list,
    stone: np.ndarray,
    wet: np.ndarray,
    green: np.ndarray,
    flags: np.ndarray,
    deeper: np.ndarray | float = 0.0,
) -> tuple[Image.Image, Image.Image]:
    """One point for each metre: distance to the edge of stone ground (10 per metre) and of water (6 per metre), and green.
    And a second picture: where the stones are large and light."""
    x0, z0, wide, high = frame
    gx, gz = np.meshgrid((np.arange(wide) + 0.5) * PIXEL + x0, (np.arange(high) + 0.5) * PIXEL + z0)
    i, j = (gz - w.zero[1]) / CELL - 0.5, (gx - w.zero[0]) / CELL - 0.5

    def get(g, out=None):
        return nd.map_coordinates(
            g, [i, j], order=1, mode="nearest" if out is None else "constant", cval=out or 0
        )

    r = np.clip(get(_far(stone), -20.0) * 10 + 128, 0, 255)
    g = np.clip(
        get(_far(wet) + deeper * wet) * 6 + 128, 0, 255
    )  # deeper: metres more for a stream, which has no shallow sand
    b, f = (
        get(nd.gaussian_filter(k.astype(float), 1.2 / CELL), out) * 255
        for k, out in ((green, 1.0), (flags, 0.0))
    )
    return Image.fromarray(np.dstack([r, g, b]).astype(np.uint8)), Image.fromarray(
        f.astype(np.uint8)
    )
