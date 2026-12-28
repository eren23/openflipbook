"""Painted houses -> simple solids (box with a gable roof) that stand at exactly the painted place.

For each outline of a house the program searches place, turn, length, depth, height of the walls and height of the roof.
Seen from the painter's camera, the solid must cover the same pixels: roof on roof, walls on walls. Pixels that something in front hides do not count.
"""

import math
from collections.abc import Sequence

import numpy as np
from PIL import Image, ImageDraw
from scipy.optimize import minimize

from city.fit import Camera, workers

# usual sizes in meters: middle and width of the soft limits
EAVE, RISE, DEEP, LONG = (5.0, 0.7), (1.05, 0.2), (7.0, 2.2), (12.0, 9.0)


def hull(p: np.ndarray) -> list:
    p = sorted(map(tuple, p))
    up, lo = [], []
    for q in p:
        while (
            len(lo) > 1
            and (lo[-1][0] - lo[-2][0]) * (q[1] - lo[-2][1])
            - (lo[-1][1] - lo[-2][1]) * (q[0] - lo[-2][0])
            <= 0
        ):
            lo.pop()
        lo.append(q)
    for q in reversed(p):
        while (
            len(up) > 1
            and (up[-1][0] - up[-2][0]) * (q[1] - up[-2][1])
            - (up[-1][1] - up[-2][1]) * (q[0] - up[-2][0])
            <= 0
        ):
            up.pop()
        up.append(q)
    return lo[:-1] + up[:-1]


def corners(q: Sequence[float], over: float = 0.0) -> np.ndarray:
    """q = x, z, turn of the ridge, length along the ridge, depth, height of the walls, rise of the roof for each meter of half depth, and the height of the ground if it stands on a hill.
    Returns ground (4), top of the walls (4), edge of the roof (4), ridge (2)."""
    x, z, a, long, deep, e, k, *hill = q
    up = hill[0] if hill else 0.0
    c, s = math.cos(a), math.sin(a)
    r = deep / 2 * k

    def at(u, v, y):
        return x + c * u - s * v, up + y, z + s * u + c * v

    f = ((-1, -1), (1, -1), (1, 1), (-1, 1))
    lo = e - over * k
    return np.array(
        [at(i * long / 2, j * deep / 2, 0) for i, j in f]
        + [at(i * long / 2, j * deep / 2, e) for i, j in f]
        + [at(i * (long / 2 + over), j * (deep / 2 + over), lo) for i, j in f]
        + [at(-long / 2 - over, 0, e + r), at(long / 2 + over, 0, e + r)]
    )


def shapes(cam: Camera, q: Sequence[float], k: float) -> tuple[list, list]:
    """Outline of the solid, and the parts of the roof that look at the painter, in work pixels."""
    p = corners(q)
    s = cam.see(p)[:, :2] * k

    roof = []
    for i, j, m, n in ((8, 9, 13, 12), (11, 10, 13, 12)):
        o = np.cross(p[j] - p[i], p[m] - p[i])
        o = o if o[1] > 0 else -o
        if (cam.at - p[i]) @ o > 0:
            roof.append([tuple(s[t]) for t in (i, j, m, n)])
    return hull(s), roof


def draw(size: tuple, at: tuple, polys: list) -> np.ndarray:
    im = Image.new("1", size)
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([(x - at[0], y - at[1]) for x, y in p], fill=1)
    return np.asarray(im)


def _soft(v: float, limit: tuple) -> float:
    return ((v - limit[0]) / limit[1]) ** 2


def _loss(job: dict, q, parts: bool = False):
    """How badly one solid covers the outline of its house. parts: only the shares of the common area."""
    cam, k, (x0, y0, x1, y1), m, roof, other = (
        job[n] for n in ("cam", "k", "box", "m", "roof", "other")
    )
    long, deep, e, t = q[3], q[4], q[5], q[6]
    if not (3 < long < 60 and 2.5 < deep < 20 and 1.5 < e < 14 and (t == 0 or 0.35 < t < 2.2)):
        return 9.0
    size, free = (x1 - x0, y1 - y0), ~other
    out, tops = shapes(cam, q, k)
    r = draw(size, (x0, y0), tops) if tops else np.zeros(size[::-1], bool)
    v = 0.0
    got = []
    if m is not None:
        h = draw(size, (x0, y0), [out])
        i = (h & m).sum() / max(1, ((h & free) | m).sum())
        v += 1 - i
        got.append(i)
    if roof is not None and roof.sum():
        i = (r & roof).sum() / max(1, ((r & free) | roof).sum())
        v += (1 - i) * (0.8 if m is not None else 1.4)
        got.append(i)
    usual = 0.012 * (_soft(e, EAVE) + (_soft(t, RISE) if t else 0) + _soft(deep, DEEP))
    usual += 0.003 * _soft(long, LONG)
    v += usual + (0.15 * max(0, deep - long) / deep)
    return got if parts else v


def _starts(job: dict) -> list:
    """First guesses, the best first: the long side of the outline on the ground gives the ridge, and all other directions in steps."""
    cam, k, (x0, y0), m = job["cam"], job["k"], job["box"][:2], job["m"]
    full = m is not None
    main = m if full else job["roof"]
    ys, xs = np.nonzero(main)
    cx, cy = xs.mean() + x0, ys.mean() + y0
    h = 3.6 if full else 7.0
    g = cam.ground(cx / k, cy / k, h)
    px = cam.f * k / cam.see(g[None])[0, 2]
    area = main.sum() / px**2 / (0.98 if full else 0.75)
    flat = cam.ground((xs + x0) / k, (ys + y0) / k, h)[:, [0, 2]]
    cov = np.cov((flat - flat.mean(0)).T)
    lead = math.atan2(*np.linalg.eigh(cov)[1][:, 1][::-1])
    tries = []
    for a in [lead + i * math.pi / 8 for i in range(8)]:
        for ratio in (1.15, 2.0):
            deep = min(12, max(3, math.sqrt(area / ratio)))
            q = [g[0], g[2], a, max(deep, area / deep), deep, EAVE[0], 0.0 if job["flat"] else 1.0]
            tries.append((_loss(job, q), q))
    tries.sort(key=lambda t: t[0])
    return [q for _, q in tries[:3]]


def fit(job: dict) -> dict:
    """One house. job: camera, k, box, m (whole outline or None), roof (outline of the roof or None), other (pixels that belong to something else), flat (the roof has no ridge)"""
    n = 6 if job["flat"] else 7  # a flat roof stays flat: nobody searches its rise
    step = np.array([1.2, 1.2, 0.16, 2.0, 1.2, 0.8, 0.15])[:n]

    def whole(p):
        return p if n == 7 else [*p, 0.0]

    best = None
    for q in _starts(job):
        q = q[:n]
        simplex = np.array([q] + [np.array(q) + step * (np.arange(n) == i) for i in range(n)])
        s = minimize(
            lambda p: _loss(job, whole(p)),
            q,
            method="Nelder-Mead",
            options={"maxfev": 420, "xatol": 0.03, "fatol": 2e-4, "initial_simplex": simplex},
        )
        if best is None or s.fun < best.fun:
            best = s
    q = [float(v) for v in whole(best.x)]
    got = _loss(job, q, True)
    q[2] %= math.pi
    return {
        "q": q,
        "loss": float(best.fun),
        "same": [float(v) for v in got] if isinstance(got, list) else [],
    }


def _job(cam: Camera, k: float, i: int, o: dict, label: np.ndarray, margin: int) -> dict:
    height, width = label.shape
    x0, y0, x1, y1 = o["box"]
    left, top, right, low = (
        max(0, x0 - margin),
        max(0, y0 - margin),
        min(width, x1 + margin),
        min(height, y1 + margin),
    )
    big = {}
    for n in ("m", "roof"):
        if o.get(n) is None:
            big[n] = None
            continue
        g = np.zeros((low - top, right - left), bool)
        g[y0 - top : y1 - top, x0 - left : x1 - left] = o[n]
        big[n] = g
    part = label[top:low, left:right]
    return {
        "cam": cam,
        "k": k,
        "box": (left, top, right, low),
        "other": (part > 0) & (part != i + 1),
        **big,
    }


def fit_all(
    cam: Camera,
    k: float,
    items: list[dict],
    label: np.ndarray,
    margin: int = 26,
    flat: bool = False,
) -> list[dict]:
    """items: list of dict(box, m, roof). label: picture with the number of the item (from 1) at each work pixel, larger numbers for everything else that hides houses. flat: the houses of this place have flat roofs."""
    jobs = [
        _job(cam, k, o.get("id", i), o, label, margin) | {"flat": flat} for i, o in enumerate(items)
    ]
    with workers() as pool:
        return list(pool.map(fit, jobs, chunksize=4))
