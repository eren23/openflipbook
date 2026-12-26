"""Takes the lettering off a painted place. One picture-editing order gives the picture without letters; only the places of the letters come from it."""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.orders import Orders, png, result

MODEL = "google/nano-banana-3/edit"
TEXT = """Remove every letter, word and label from this picture. Where letters were, continue what lies under them: the roof, the wall, the water, the lawn, the street or the empty paper, in the same drawing style and colors.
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
    got = (
        Image.open(result(folder, "clean", "*.png")).convert("RGB").resize(big.size, Image.LANCZOS)
    )
    a, b = np.asarray(big, np.float32), np.asarray(got, np.float32)
    Image.fromarray((a + (b - a) * np.minimum(1, m)[..., None]).clip(0, 255).astype(np.uint8)).save(
        folder / "clean-4x.png"
    )
    return float((m > 0.5).mean())
