"""One picture-editing order: the painting becomes a map of flat colors, one color for each kind of area. It works for any style, also for ink drawings."""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.orders import Orders, png, result

MODEL = "google/nano-banana-3/edit"
AREAS = {  # number, color, what the painter is told
    "ground": (
        1,
        "#FFFFFF",
        "white",
        "streets, squares and all open ground between the houses and up to the city wall",
    ),
    "water": (2, "#0000FF", "pure blue", "river, sea, canal, pond"),
    "wall": (3, "#FF0000", "pure red", "the city wall with its towers and gates"),
    "houses": (
        4,
        "#FFFF00",
        "pure yellow",
        "ordinary houses, their walls and roofs together, block by block",
    ),
    "large": (5, "#FF00FF", "pure magenta", "the large special buildings: {large}"),
    "bridge": (6, "#00FFFF", "pure cyan", "bridges"),
    "green": (
        7,
        "#00FF00",
        "pure green",
        "lawns, gardens, single trees and groups of trees inside the city wall",
    ),
    "boats": (8, "#FF8000", "pure orange", "boats, ships and piers"),
    "woods": (
        9,
        "#006400",
        "dark green",
        "dense forest, where the crowns of the trees touch each other, inside or outside the city wall",
    ),
    "outside": (
        0,
        "#000000",
        "pure black",
        "everything outside the city wall that is not water and not dense forest, also mountains, hills and bare rock, and also frame, paper edge, legend, compass and banner",
    ),
}
TEXT = """Turn this picture into a segmentation map: exactly the same view, the same frame and the same size, but every area is filled with ONE flat color. No lines, no shading, no texture, no text, no soft edges.
Every outline stays exactly at its place in the picture. Do not move, simplify, add or leave out anything. Narrow streets between the blocks of houses stay visible as white lines.

Colors:
{colors}

Letters that lie on the picture disappear: the place takes the color of what the letters lie on."""


def order_areas(folder: Path, orders: Orders, plan: dict) -> Path:
    large = "; ".join(t["look"] for t in plan["things"] if t["kind"] == "landmark")
    colors = "\n".join(
        f"- {say} {code}: {what.format(large=large)}" for _, code, say, what in AREAS.values()
    )
    im = Image.open(folder / "city-2k.jpg")
    orders.order(
        "areas",
        MODEL,
        {
            "prompt": TEXT.format(colors=colors),
            "image_urls": [png(folder / "city-2k.jpg")],
            "image_size": {"width": im.width // 16 * 16, "height": im.height // 16 * 16},
            "output_format": "png",
            "seed": 7,
            "num_images": 1,
        },
        units=0.16,
    )
    return result(folder, "areas", "*.png")


def classes(picture: Path, size: tuple[int, int]) -> np.ndarray:
    """The nearest pure color at each pixel."""
    a = np.asarray(Image.open(picture).convert("RGB").resize(size, Image.Resampling.BOX), np.int16)
    got, best = np.zeros(a.shape[:2], np.uint8), np.full(a.shape[:2], 999, np.int16)
    # one color at a time: a large map has 17 million pixels
    for number, code, *_ in AREAS.values():
        pure = np.array([int(code[i : i + 2], 16) for i in (1, 3, 5)], np.int16)
        far = np.abs(a - pure).sum(-1, dtype=np.int16)
        got[far < best] = number
        np.minimum(best, far, out=best)
    woods = got == AREAS["woods"][0]
    thin = woods & ~nd.binary_opening(woods, iterations=4)
    if thin.any():  # the soft edge between a lawn and wild land has the color of the forest
        got = got[
            tuple(nd.distance_transform_edt(thin, return_distances=False, return_indices=True))
        ]
    return got


def make(folder: Path, orders: Orders) -> None:
    """areas.png: number of the class at each pixel of the painting."""
    got = order_areas(folder, orders, json.loads((folder / "plan.json").read_text()))
    Image.fromarray(classes(got, Image.open(folder / "city.png").size)).save(folder / "areas.png")
