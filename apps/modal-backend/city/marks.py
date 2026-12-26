"""The 3D landmarks on the ground of the built city."""

import numpy as np
from scipy import ndimage as nd

from city import relief
from city.fit import load, place
from city.painted import CELL, City


def landmarks(w: City) -> tuple:
    """Sinks each model until its stairs begin at the ground. Returns the grids of floors, closed places, and all ground below a model."""
    high, shut, under, models = (
        np.zeros(w.shape),
        np.zeros(w.shape, bool),
        np.zeros(w.shape, bool),
        [],
    )
    for m in w.landmarks():
        v, f, _ = load(m["model"])
        p = place(v, m["q"])
        c = w.cam.at - p.mean(0)
        view = (-c[0] / c[1], -c[2] / c[1])
        s, hi, sh = relief.settle(p, f, w.zero, w.shape, CELL, view)
        q = [m["q"][0] + view[0] * s, m["q"][1] + view[1] * s, *m["q"][2:5], m["q"][5] - s]
        high, shut = np.maximum(high, np.where(hi > 0.05, hi, 0)), shut | sh
        P = place(np.concatenate([v, v[f].mean(1)]), q)
        i, j = (
            ((P[:, 2] - w.zero[1]) / CELL).astype(int),
            ((P[:, 0] - w.zero[0]) / CELL).astype(int),
        )
        g = np.zeros(w.shape, bool)
        g[np.clip(i, 0, w.shape[0] - 1), np.clip(j, 0, w.shape[1] - 1)] = True
        under |= nd.binary_closing(g, iterations=4)
        r = np.quantile(np.hypot(P[:, 0] - q[0], P[:, 2] - q[1]), 0.99)
        models.append(
            {
                "name": m["name"],
                "file": m["key"] + ".glb",
                "at": [round(q[0], 2), round(q[1], 2)],
                "turn": round(q[2], 3),
                "size": float(f"{q[3]:.5g}"),
                "tall": round(q[4], 4),
                "foot": round(q[5], 2),
                "r": round(float(r), 1),
                "high": round(float(P[:, 1].max()), 1),
            }
        )
        m["q"] = q
    return high, shut & (high < 0.05), under, models
