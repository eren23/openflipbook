"""How large the usual house is painted: single houses in two enlarged, dense pieces of the picture, one far away and one near.

Writes houses-seen.json: boxes in the pixels of the painting.
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.areas import AREAS
from city.orders import Orders

MODEL = "google/gemini-3.7-flash"
PIECE = (300, 220)  # pixels of the painting
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["houses"],
    "properties": {
        "houses": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["box_2d"],
                "properties": {
                    "box_2d": {
                        "type": "array",
                        "items": {"type": "integer"},
                        "description": "[ymin, xmin, ymax, xmax], each from 0 to 1000",
                    }
                },
            },
        }
    },
}
TEXT = """This is an enlarged piece of a painted town. Its houses stand close together in rows and blocks.
Find 14 single ordinary houses. A single house has one roof of its own: two sloping sides that meet in one ridge, or one gable. Never take a row or a whole block of houses as one house.
Take houses of the usual small size, from all parts of the picture, and not the largest ones. Give a tight box around the visible roof and walls of each one."""


def pieces(areas: np.ndarray) -> list[tuple[int, int]]:
    """The place with the most houses in the upper and in the lower half of the town."""
    m = (areas == AREAS["houses"][0]).astype(float)
    w, h = PIECE
    full = nd.uniform_filter(m, (h, w), mode="constant")
    rows = np.flatnonzero(m.any(1))
    middle = (rows[0] + rows[-1]) // 2
    out = []
    for a, b in ((0, middle), (middle, m.shape[0])):
        part = np.zeros_like(full)
        part[max(a, h // 2) : min(b, m.shape[0] - h // 2), w // 2 : m.shape[1] - w // 2] = full[
            max(a, h // 2) : min(b, m.shape[0] - h // 2), w // 2 : m.shape[1] - w // 2
        ]
        y, x = np.unravel_index(part.argmax(), part.shape)
        if part[y, x] > 0.15:
            out.append((int(x - w // 2), int(y - h // 2)))
    return out


def outlines(folder: Path) -> list[list[float]]:
    """Boxes of the houses that the finder saw one by one, in pixels of the painting. With enough of them no question is needed."""
    g = (
        np.asarray(Image.open(folder / "houses.png")).astype(int)
        if (folder / "houses.png").exists()
        else np.zeros((1, 1), int)
    )
    k = g.shape[1] / Image.open(folder / "city.png").width
    got = [
        [s[1].start / k, s[0].start / k, s[1].stop / k, s[0].stop / k]
        for s in nd.find_objects(g)
        if s
    ]
    return got if len(got) >= 12 else []


def measure(folder: Path, orders: Orders) -> list:
    if outlines(folder):
        (folder / "houses-seen.json").write_text("[]")
        return []
    small = Image.open(folder / "areas.png")
    big = Image.open(folder / "clean-4x.png")
    k = big.width / Image.open(folder / "city.png").width
    s = small.width / Image.open(folder / "city.png").width
    areas = np.asarray(small)[:: round(s), :: round(s)] if s > 1 else np.asarray(small)
    out = []
    (folder / "tiles").mkdir(exist_ok=True)
    for n, (x, y) in enumerate(pieces(areas)):
        f = folder / "tiles" / f"dense-{n}.jpg"
        big.crop([round(v * k) for v in (x, y, x + PIECE[0], y + PIECE[1])]).convert("RGB").save(
            f, quality=93
        )
        got = json.loads(
            orders.ask(
                f"dense-{n}",
                MODEL,
                TEXT,
                [f],
                max_tokens=6000,
                schema=SCHEMA,
                effort="low",
                reserve_usd="0.03",
            )
        )
        for h in got["houses"]:
            y0, x0, y1, x1 = h["box_2d"]
            if 0 <= x0 < x1 <= 1000 and 0 <= y0 < y1 <= 1000:
                out.append(
                    [
                        round(v, 1)
                        for v in (
                            x + x0 / 1000 * PIECE[0],
                            y + y0 / 1000 * PIECE[1],
                            x + x1 / 1000 * PIECE[0],
                            y + y1 / 1000 * PIECE[1],
                        )
                    ]
                )
    (folder / "houses-seen.json").write_text(json.dumps(out))
    return out
