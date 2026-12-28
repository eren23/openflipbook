"""Painted things that stand there many times, one by one: a word for the mask service on overlapping pieces of the painting.

Writes trees.json: [x of the foot, y of the foot, width, height, score] in pixels of the painting,
and houses.png: the number of the house at each work pixel, 0 for none. The service knows no words in a pen drawing: there both stay empty.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from city.masks import K, merge, paint, read
from city.orders import Orders, png

SIDE = 1024  # pixels of one piece that goes to the service
MASKS = 32  # the most outlines that the service gives for one piece


def pieces(w: int, h: int, across: int, share: float = 0.12) -> list[tuple]:
    """Boxes of equal size that cover a picture, with a common strip between neighbors."""
    side = w / (across - (across - 1) * share)
    down = max(1, int(np.ceil((h / side - share) / (1 - share) - 1e-6)))
    x = [0] if across == 1 else np.linspace(0, w - side, across)
    y = [(h - side) / 2] if h <= side else np.linspace(0, h - side, down)
    return [
        (max(0, round(a)), max(0, round(b)), min(w, round(a + side)), min(h, round(b + side)))
        for b in y
        for a in x
    ]


def word(plan: dict) -> str:
    """What the trees are called: the plan says it when they are special."""
    words = " ".join(t["look"] for t in plan["things"]).lower()
    return next((f"{k} tree" for k in ("palm", "cypress", "pine", "fir") if k in words), "tree")


def pen(place: dict) -> bool:
    return bool({"ink", "pen", "pencil"} & set(place["drawn"].lower().replace("-", " ").split()))


def find(folder: Path, orders: Orders, key: str, what: str, across: int) -> list[dict]:
    """All things of this word, with their outline in work pixels."""
    if pen(json.loads((folder / "plan.json").read_text())["place"]):
        return []

    big = Image.open(folder / "clean-4x.png").convert("RGB")
    k = (
        big.width / Image.open(folder / "city.png").width / K
    )  # pixels of the large painting for each work pixel
    (folder / "tiles").mkdir(exist_ok=True)

    def one(job):
        n, b = job
        f = folder / "tiles" / f"{across}-{n}.jpg"
        if not f.exists():
            piece = big.crop(b)
            piece.resize(
                (SIDE, round(SIDE * piece.height / piece.width)), Image.Resampling.LANCZOS
            ).save(f, quality=92)
        orders.order(
            f"{key}-{n}",
            "fal-ai/sam-3-1/image",
            {
                "image_url": png(f),
                "prompt": what,
                "apply_mask": False,
                "return_multiple_masks": True,
                "max_masks": MASKS,
                "include_scores": True,
                "include_boxes": True,
            },
            units=1,
        )
        return read(
            folder,
            f"{key}-{n}",
            (round(b[0] / k), round(b[1] / k)),
            (b[2] - b[0]) / SIDE / k,
            (round(big.width / k), round(big.height / k)),
        )

    with ThreadPoolExecutor(4) as pool:
        return merge(
            [o for got in pool.map(one, enumerate(pieces(*big.size, across))) for o in got], 0.5
        )


def trees(folder: Path, orders: Orders) -> list:
    out = []
    for o in find(folder, orders, "tree", word(json.loads((folder / "plan.json").read_text())), 3):
        x0, y0, x1, y1 = (v / K for v in o["box"])
        low = np.flatnonzero(
            o["m"][-max(2, o["m"].shape[0] // 8) :].any(0)
        )  # the foot is the middle of its lowest part
        out.append(
            [
                round(x0 + (low.mean() if len(low) else o["m"].shape[1] / 2) / K, 1),
                round(y1, 1),
                round(x1 - x0, 1),
                round(y1 - y0, 1),
                round(o["score"], 2),
            ]
        )
    (folder / "trees.json").write_text(json.dumps(out))
    return out


def across(plan: dict, wide: int) -> int:
    """Pieces side by side: one shows about 15 houses, so that each house is large enough to see. wide: pixels of the painting."""
    usual = (
        float(np.median([b[2] - b[0] for b in plan["houses"]])) * wide / 1000
        if plan["houses"]
        else wide / 40
    )
    return int(np.clip(round(wide / (15 * usual)), 2, 5))


def houses(folder: Path, orders: Orders) -> list[dict]:
    plan, size = (
        json.loads((folder / "plan.json").read_text()),
        Image.open(folder / "city.png").size,
    )
    got = [
        o for o in find(folder, orders, "house", "house", across(plan, size[0])) if o["score"] > 0.4
    ]
    many = paint(
        sorted(got, key=lambda o: o["box"][3]), (size[0] * K, size[1] * K)
    )  # a near house hides a far one
    Image.fromarray(many.astype(np.uint16)).save(folder / "houses.png")
    return got
