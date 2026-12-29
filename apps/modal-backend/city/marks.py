"""The 3D landmarks on the ground of the built city."""

import numpy as np
from scipy import ndimage as nd

from city import entrances, relief
from city.fit import load, place
from city.painted import CELL, City


def landmarks(w: City, most: float = 2.1) -> tuple:
    """Sinks each model until its stairs begin at the ground, at most so many meters. Returns the grids of floors, closed places, and all ground below a model."""
    high, shut, under, models = (
        np.zeros(w.shape),
        np.zeros(w.shape, bool),
        np.zeros(w.shape, bool),
        [],
    )
    for m in w.landmarks():
        v, f, _ = load(m["model"])
        base = float(w.height(np.array([m["q"][0], 0, m["q"][1]])))  # of the ground, on a hill
        p = place(v, m["q"])
        c = w.cam.at - p.mean(0)
        p[:, 1] -= (
            w.height(p) if m["kit"] else base
        )  # a stone of a planned landmark can stand on a slope
        view = (-c[0] / c[1], -c[2] / c[1])
        deep = 0.1 if m["kit"] else most  # its parts stand on the ground
        s, hi, sh = relief.settle(p, f, w.zero, w.shape, CELL, view, deep)
        q = [m["q"][0] + view[0] * s, m["q"][1] + view[1] * s, *m["q"][2:5], m["q"][5] - s]
        high, shut = np.maximum(high, np.where(hi > 0.05, hi, 0)), shut | sh
        P = np.concatenate(
            [place(np.concatenate([v, v[f].mean(1)]), q), relief.sample(place(v, q), f, 6)[0]]
        )
        i, j = (
            ((P[:, 2] - w.zero[1]) / CELL).astype(int),
            ((P[:, 0] - w.zero[0]) / CELL).astype(int),
        )
        g = np.zeros(w.shape, bool)
        g[np.clip(i, 0, w.shape[0] - 1), np.clip(j, 0, w.shape[1] - 1)] = True
        under |= nd.binary_closing(g, iterations=4)
        r = np.quantile(np.hypot(P[:, 0] - q[0], P[:, 2] - q[1]), 0.99)
        size = {"size": float(f"{q[3]:.5g}"), "tall": round(q[4], 4)}
        doors = entrances.carried((m["kit"] or {}).get("doors", []), q[:2], base + q[5])
        models.append(
            {
                "name": m["name"],
                **({} if m["kit"] else {"file": m["key"] + ".glb"}),
                "at": [round(q[0], 2), round(q[1], 2)],
                "turn": round(q[2], 3),
                **(m["kit"] or size),
                "foot": round(q[5], 2),
                "r": round(float(r), 1),
                "high": round(float(P[:, 1].max()), 1),
                **({"doors": doors} if doors else {}),
            }
        )
        m["q"] = q
    return high, shut & (high < 0.05), under, models
