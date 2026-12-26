"""The outlines of the special things of a painted place: one order for all boxes of the plan, then each outline goes to its thing.

Writes things.json (number of the thing -> box, score) and cut/<number>.png (the thing alone, transparent around it), and the same for piers and ships: harbor.json.
"""

import json
from collections.abc import Iterable, Sequence
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.areas import AREAS, classes
from city.masks import read
from city.orders import Orders, png, result

KINDS = (
    "landmark",
    "small building",
    "bridge",
    "hill",
    "wall tower",
    "gate",
)  # each one gets its own outline, the first kinds first
HARBOR = ("pier", "boat")
MOST = 32  # masks in one answer of the service


def boxes(plan: dict, size: tuple[int, int], kinds: tuple) -> tuple[list, list]:
    """The boxes of the plan in the pixels of the picture for the service, with the number of each thing."""
    want = [i for k in kinds for i, t in enumerate(plan["things"]) if t["kind"] == k][:MOST]
    want.sort()
    out = []
    for n, i in enumerate(want):
        x0, y0, x1, y1 = (
            round(v / 1000 * s)
            for v, s in zip(plan["things"][i]["box"], (*size, *size), strict=True)
        )
        out.append({"x_min": x0, "y_min": y0, "x_max": x1, "y_max": y1, "object_id": n + 1})
    return want, out


def outline(folder: Path, orders: Orders, name: str, plan: dict, kinds: tuple = KINDS) -> tuple:
    half = folder / "tiles" / "clean.jpg"
    if not half.exists():
        im = Image.open(folder / "clean-4x.png")
        half.parent.mkdir(exist_ok=True)
        im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(half, quality=94)
    size = Image.open(half).size
    want, prompts = boxes(plan, size, kinds)
    orders.order(
        name,
        "fal-ai/sam-3-1/image",
        {
            "image_url": png(half),
            "prompt": "building",
            "box_prompts": prompts,
            "apply_mask": False,
            "return_multiple_masks": True,
            "max_masks": MOST,
            "include_scores": True,
            "include_boxes": True,
        },
        units=1,
    )
    return want, prompts, read(folder, name, (0, 0), 1, size), size


def same(a: Sequence[float], b: Sequence[float]) -> float:
    """Common area of two boxes, as a share of both together."""
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    both = max(0, w) * max(0, h)
    return both / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both)


def areas(folder: Path, size: tuple[int, int]) -> np.ndarray:
    """The map of flat colors in the size of the outlines."""
    return classes(result(folder, "areas", "*.png"), size)


def by_color(folder: Path, plan: dict, i: int, size: tuple) -> dict | None:
    """The outline of a thing from the map of areas, for a thing that the mask service missed."""
    a = areas(folder, size)
    t = plan["things"][i]
    x0, y0, x1, y1 = (round(v / 1000 * s) for v, s in zip(t["box"], (*size, *size), strict=True))
    m = np.zeros(a.shape, bool)
    m[y0:y1, x0:x1] = a[y0:y1, x0:x1] == AREAS["bridge" if t["kind"] == "bridge" else "large"][0]
    n, k = nd.label(nd.binary_closing(m, iterations=2))
    if not k:
        return None
    big = np.bincount(n.ravel())[1:]
    m = (
        n == 1 + big.argmax()
        if t["kind"] == "landmark"
        else np.isin(n, 1 + np.flatnonzero(big > 0.12 * big.max()))
    )
    ys, xs = np.flatnonzero(m.any(1)), np.flatnonzero(m.any(0))
    b = (int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1)
    return {"box": b, "m": m[b[1] : b[3], b[0] : b[2]], "score": 0.0}


def carried(things: list, out: Iterable[int]) -> dict:
    """Which things stand on which hill: {first thing on it: [the others and the hill]}. A hill and its buildings become one body."""
    got = {}
    for h in (i for i in out if things[i]["kind"] == "hill"):
        x0, y0, x1, y1 = things[h]["box"]
        on = sorted(
            i
            for i in out
            if things[i]["kind"] in ("landmark", "small building")
            and x0 < (things[i]["box"][0] + things[i]["box"][2]) / 2 < x1
            and y0 < things[i]["box"][3] < y1
        )
        if on:
            got[on[0]] = [*on[1:], h]
    return got


def closed(m: np.ndarray, share: float) -> np.ndarray:
    """Gaps up to this share of the width on both sides become a part of the shape."""
    k = max(1, round(share * m.shape[1]))
    y, x = np.ogrid[-k : k + 1, -k : k + 1]
    return nd.binary_closing(np.pad(m, 2 * k), x * x + y * y <= k * k)[
        2 * k : -2 * k, 2 * k : -2 * k
    ]


def one(shapes: list, kinds: np.ndarray) -> dict:
    """A hill and the things on it as one outline, with the path that goes up between its rocks, without the sea behind it. kinds: the map of areas."""
    b = [
        min(g["box"][0] for g in shapes),
        min(g["box"][1] for g in shapes),
        max(g["box"][2] for g in shapes),
        max(g["box"][3] for g in shapes),
    ]
    m = np.zeros((b[3] - b[1], b[2] - b[0]), bool)
    for g in shapes:
        x0, y0, x1, y1 = g["box"]
        m[y0 - b[1] : y1 - b[1], x0 - b[0] : x1 - b[0]] |= g["m"]
    here = kinds[b[1] : b[3], b[0] : b[2]]
    path = nd.binary_dilation(here == AREAS["ground"][0], iterations=round(0.012 * m.shape[1]))
    m |= closed(m, 0.05) & path
    m = nd.binary_opening(
        nd.binary_fill_holes(closed(m, 0.018)), iterations=2
    ) & ~nd.binary_dilation(here == AREAS["water"][0], iterations=2)
    n, _ = nd.label(m)
    return {
        "box": b,
        "m": n == 1 + np.bincount(n.ravel())[1:].argmax(),
        "score": min(g["score"] for g in shapes),
    }


def save(folder: Path, big: Image.Image, i: int, g: dict, solid: bool) -> None:
    """One thing alone on a transparent ground."""
    x0, y0, x1, y1 = g["box"]
    m = nd.binary_fill_holes(np.pad(g["m"], 1))[1:-1, 1:-1] if solid else g["m"]
    alpha = Image.fromarray(m.astype(np.uint8) * 255).resize(
        (2 * (x1 - x0), 2 * (y1 - y0)), Image.BICUBIC
    )
    piece = big.crop((2 * x0, 2 * y0, 2 * x1, 2 * y1)).convert("RGBA")
    piece.putalpha(alpha)
    piece.save(folder / "cut" / f"{i}.png")


def matched(want: list, prompts: list, got: list) -> dict:
    """Which outline of the service belongs to which thing: the box tells it. Returns {thing: (outline, share of the box)}."""
    if not got:
        return {}
    out, free = {}, list(range(len(got)))
    for i, p in sorted(
        zip(want, prompts, strict=True),
        key=lambda q: (
            -max(
                same((q[1]["x_min"], q[1]["y_min"], q[1]["x_max"], q[1]["y_max"]), g["box"])
                for g in got
            )
        ),
    ):
        b = (p["x_min"], p["y_min"], p["x_max"], p["y_max"])
        k = max(free, key=lambda k: same(b, got[k]["box"]))
        s = same(b, got[k]["box"])
        if s < 0.4:
            continue
        free.remove(k)
        out[i] = got[k], round(s, 2)
    return out


def harbor(folder: Path, orders: Orders) -> tuple[dict, dict]:
    """Piers and ships, each with its own outline."""
    plan = json.loads((folder / "plan.json").read_text())
    if not any(t["kind"] in HARBOR for t in plan["things"]):
        (folder / "harbor.json").write_text("{}")
        return plan, {}
    want, prompts, got, _ = outline(folder, orders, "harbor", plan, HARBOR)
    big, out = Image.open(folder / "clean-4x.png").convert("RGB"), {}
    for i, (g, s) in matched(want, prompts, got).items():
        save(folder, big, i, g, False)
        out[i] = {"box": [int(v) for v in g["box"]], "score": round(g["score"], 2), "same": s}
    (folder / "harbor.json").write_text(json.dumps(out, indent=1))
    return plan, out


def cut(folder: Path, orders: Orders) -> tuple[dict, dict]:
    plan = json.loads((folder / "plan.json").read_text())
    (folder / "cut").mkdir(exist_ok=True)
    if not any(t["kind"] in KINDS for t in plan["things"]):
        (folder / "things.json").write_text("{}")
        return plan, {}
    want, prompts, got, size = outline(folder, orders, "boxes", plan)
    big = Image.open(folder / "clean-4x.png").convert("RGB")
    out, shapes = {}, {}
    for i, (g, s) in matched(want, prompts, got).items():
        shapes[i] = g
        save(folder, big, i, g, plan["things"][i]["kind"] != "bridge")
        out[i] = {"box": [int(v) for v in g["box"]], "score": round(g["score"], 2), "same": s}
    for i in set(want) - set(out):
        g = (
            by_color(folder, plan, i, size)
            if plan["things"][i]["kind"] in ("landmark", "bridge")
            else None
        )
        if g:
            shapes[i] = g
            save(folder, big, i, g, plan["things"][i]["kind"] != "bridge")
            out[i] = {"box": list(g["box"]), "score": 0.0, "same": 0.0}
    for i, more in carried(plan["things"], out).items():
        g = one([shapes[k] for k in (i, *more)], areas(folder, size))
        save(folder, big, i, g, True)
        for k in more:
            del out[k]
            (folder / "cut" / f"{k}.png").unlink()
        out[i] = {
            "box": [int(v) for v in g["box"]],
            "score": round(g["score"], 2),
            "same": 1.0,
            "with": more,
        }
    (folder / "things.json").write_text(json.dumps(out, indent=1))
    return plan, out
