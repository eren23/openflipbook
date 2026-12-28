"""Takes the lettering off a painted place. One picture-editing order gives the picture without letters; only the places of the letters and of their pointer lines come from it."""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.orders import Orders, png, result

MODEL = "google/nano-banana-3/edit"
TEXT = """Remove every letter, word and label from this picture, with its box and its pointer lines. Where they were, continue what lies under them: the roof, the wall, the water, the lawn, the street or the empty paper, in the same drawing style and colors.
Keep everything else exactly as it is: the same view, the same frame, the same size, every line of every building, tower, ship, bridge and street at its place. Do not add, move, repair or redraw anything else."""


def letters(plan: dict, size: tuple[int, int]) -> np.ndarray:
    """Pixels near a label, with a soft edge."""
    m = np.zeros(size[::-1], np.float32)
    for t in plan["things"]:
        if t["kind"] == "lettering" and any(c.isalpha() for c in t["name"]):
            x0, y0, x1, y1 = (
                round(v / 1000 * s) for v, s in zip(t["box"], (*size, *size), strict=True)
            )
            pad = round(0.004 * size[0])
            m[max(0, y0 - pad) : y1 + pad, max(0, x0 - pad) : x1 + pad] = 1
    return nd.gaussian_filter(m, 0.0012 * size[0])


def pointers(before: Image.Image, after: Image.Image) -> np.ndarray:
    """Pixels of the lines between labels and places: long thin pieces that the painter took away. The rest of the picture moves by a pixel or two, so a piece is gone only when nothing near its place is like it."""
    a, b = np.asarray(before, np.int16), np.asarray(after, np.int16)
    near = round(0.0035 * before.width) | 1
    low, high = (
        np.dstack([f(b[..., i], size=near) for i in range(3)])
        for f in (nd.minimum_filter, nd.maximum_filter)
    )
    gone = nd.binary_opening(np.maximum(a - high, low - a).max(2) > 20, np.ones((2, 2)))
    n, many = nd.label(nd.binary_dilation(gone, iterations=2))
    size = np.bincount(n[gone], minlength=many + 1)
    long = np.array([0, *(np.hypot(*(s.stop - s.start for s in q)) for q in nd.find_objects(n))])
    fine = (size < 0.0035 * before.width * long) & (long * long > 5 * size)
    thin = (fine & (long > 0.007 * before.width))[n] & (n > 0)
    if not thin.any():
        return thin
    far = 0.02 * before.width
    beside = nd.distance_transform_edt(~thin) < far  # the dot at the end of a line
    whole = nd.distance_transform_edt(beside) > far - 1.5  # the gaps in a line
    return nd.binary_dilation(gone & beside | whole, iterations=near // 2)


def mixed(old: Image.Image, new: Image.Image, share: np.ndarray) -> Image.Image:
    """The new picture where share is 1."""
    a, b = (
        np.asarray(p, np.float32) for p in (old, new.resize(old.size, Image.Resampling.LANCZOS))
    )
    out = a + (b - a) * np.minimum(1, share)[..., None]
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))


def clean(folder: Path, orders: Orders) -> float:
    """city-4x.png -> clean-4x.png. Returns the share of the picture that had letters."""
    plan = json.loads((folder / "plan.json").read_text())
    big = Image.open(folder / "city-4x.png").convert("RGB")
    m = letters(plan, big.size)
    if m.max() == 0:
        big.save(folder / "clean-4x.png")
        return 0.0
    two = Image.open(folder / "city-2k.jpg")
    orders.order(
        "clean",
        MODEL,
        {
            "prompt": TEXT,
            "image_urls": [png(folder / "city-2k.jpg")],
            "image_size": {"width": two.width // 16 * 16, "height": two.height // 16 * 16},
            "output_format": "png",
            "seed": 7,
            "num_images": 1,
        },
        units=0.16,
    )
    got = Image.open(result(folder, "clean", "*.png")).convert("RGB")
    done = mixed(big, got, m)
    lines = Image.fromarray(pointers(done.resize(got.size, Image.Resampling.LANCZOS), got)).convert(
        "L"
    )
    done = mixed(done, got, np.asarray(lines.resize(big.size, Image.Resampling.BILINEAR)) / 255)
    done.save(folder / "clean-4x.png")
    return float((m > 0.5).mean())
