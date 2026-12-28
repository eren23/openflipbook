"""Masks of the service -> one list of objects in the pixels of the painting.

A piece of the painting gives masks that can be cut at its edge or that are there twice, because pieces overlap. The best whole one stays.
"""

import json
from collections.abc import Sequence
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

K = 2  # work pixels for each pixel of the painting


def _whole(g: np.ndarray, at, edge) -> bool:
    """False when the edge of the piece cuts the thing, and more of the painting lies behind that edge."""
    ys, xs = np.flatnonzero(g.any(1)), np.flatnonzero(g.any(0))
    x0, x1, y0, y1 = xs[0], xs[-1] + 1, ys[0], ys[-1] + 1
    w, h = edge or (1e9, 1e9)
    left = x0 <= 1 and at[0] > 2
    up = y0 <= 1 and at[1] > 2
    right = x1 >= g.shape[1] - 1 and at[0] + g.shape[1] < w - 2
    down = y1 >= g.shape[0] - 1 and at[1] + g.shape[0] < h - 2
    return not (left or up or right or down)


def read(
    folder: Path, name: str, at: Sequence[int], scale: float, edge: Sequence[int] | None = None
) -> list[dict]:
    """All masks of one order. at: place of the piece in work pixels, scale: work pixels for each mask pixel, edge: size of the whole work picture."""
    home = Path(folder) / "orders" / name
    a = json.loads((home / "answer.json").read_text())
    out = []
    info = {m.get("index", i): m.get("score", 0) for i, m in enumerate(a.get("metadata") or [])}
    for i, m in enumerate(a.get("masks") or []):
        im = Image.open(home / Path(m["file_name"]).name).convert("L")
        w, h = im.size
        g = np.asarray(im.resize((round(w * scale), round(h * scale)), Image.Resampling.BOX)) > 127
        n, k = ndimage.label(g)
        if not k:
            continue
        size = np.bincount(n.ravel())[1:]
        g = np.isin(n, 1 + np.flatnonzero(size > 0.18 * size.max()))  # crumbs away
        ys, xs = np.flatnonzero(g.any(1)), np.flatnonzero(g.any(0))
        x0, x1, y0, y1 = xs[0], xs[-1] + 1, ys[0], ys[-1] + 1
        box = (int(x0 + at[0]), int(y0 + at[1]), int(x1 + at[0]), int(y1 + at[1]))
        score = float(info.get(i, (a.get("scores") or [0] * 99)[i] or 0))
        out.append(
            {"box": box, "m": g[y0:y1, x0:x1], "score": score, "cut": not _whole(g, at, edge)}
        )
    return out


def common(a: dict, b: dict) -> int:
    """Number of work pixels that two objects share."""
    x0, y0 = max(a["box"][0], b["box"][0]), max(a["box"][1], b["box"][1])
    x1, y1 = min(a["box"][2], b["box"][2]), min(a["box"][3], b["box"][3])
    if x0 >= x1 or y0 >= y1:
        return 0
    one, two = (
        o["m"][y0 - o["box"][1] : y1 - o["box"][1], x0 - o["box"][0] : x1 - o["box"][0]]
        for o in (a, b)
    )
    return int((one & two).sum())


def merge(objects: list[dict], same: float = 0.55) -> list[dict]:
    """Whole masks first, then the cut ones that show something new. A mask that only joins two others goes away."""
    keep: list[dict] = []
    for o in sorted(objects, key=lambda o: (o["cut"], -o["score"])):
        o["n"] = int(o["m"].sum())
        if o["n"] < 30 or any(common(o, k) > same * min(o["n"], k["n"]) for k in keep):
            continue
        keep.append(o)
    return keep


def paint(objects: list[dict], size: Sequence[int]) -> np.ndarray:
    """Number of the object at each work pixel, 0 for none. Later ones lie on top."""
    im = np.zeros((size[1], size[0]), np.int32)
    for i, o in enumerate(objects):
        x0, y0, x1, y1 = o["box"]
        im[y0:y1, x0:x1][o["m"]] = i + 1
    return im
