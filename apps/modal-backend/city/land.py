"""The ground of a painted city: river, bridges, the free space and the ways through it."""

import math
from typing import Any

import numpy as np
from scipy import ndimage as nd
from shapely.geometry import LineString, Point
from skimage.graph import MCP_Geometric
from skimage.morphology import medial_axis

from city.painted import CELL, City, join, parts


def river(
    w: City,
    inside: np.ndarray,
    shadow: np.ndarray,
    cover: np.ndarray,
    foot: np.ndarray,
    keep: np.ndarray,
) -> tuple:
    """Water as polygons in metres.

    A gap in the painted water below something that hides it (cover: work pixels) is closed. Where a landmark hides the river (shadow),
    its open ends are joined, or go on for one more width. keep: grid of the ground where the painting shows houses."""
    gin = w.grid(inside)
    wet = w.top(w.mask("water")) & gin
    r = round(11 / CELL)
    near = nd.distance_transform_edt(~wet)
    closed = nd.distance_transform_edt(near <= r) > r
    wet |= closed & nd.binary_dilation(w.top(cover), iterations=4) & gin
    wet = nd.binary_opening(wet, iterations=3)
    n = nd.label(wet)[0]
    wet &= np.isin(n, 1 + np.flatnonzero(np.bincount(n.ravel())[1:] > 150 / CELL**2))
    axis, deep = medial_axis(wet, return_distance=True, rng=0)
    usual = 2 * float(np.quantile(deep[axis], 0.75)) * CELL
    wet = join_pieces(w, wet, keep, usual)
    hidden = w.top(shadow) & gin & ~wet

    def grow(g, m):
        return nd.distance_transform_edt(~g) * CELL < m

    free = hidden & ~grow(foot, usual / 2) & ~grow(keep, usual / 2)
    ends = open_ends(wet, hidden, usual)
    lines, alone = join_ends(ends, free | nd.binary_dilation(wet, iterations=2), hidden, usual)
    for i in alone:  # it goes on below the landmark
        i0, j0 = ends[i][0]
        back = np.argwhere(wet[max(0, i0 - 30) : i0 + 31, max(0, j0 - 30) : j0 + 31]).mean(
            0
        ) + np.array([max(0, i0 - 30), max(0, j0 - 30)])
        d = np.array([i0, j0]) - back
        d = d / np.linalg.norm(d) * usual * 0.8 / CELL
        lines.append(np.array([back[::-1], [j0 + d[1], i0 + d[0]]]) + 0.5)
    for line in lines:
        wet |= w.grid(LineString(line * CELL + w.zero).simplify(1.5).buffer(usual / 2)) & (
            hidden | wet
        )
    shape = w.shapes(wet, smooth=2.0, least=150)
    return (
        join([p.buffer(-2).buffer(4).buffer(-2) for p in parts(shape)]),
        usual,
        [np.array(e[0])[::-1] * CELL + w.zero for e in ends],
        len(lines),
    )


def join_pieces(w: City, wet: np.ndarray, keep: np.ndarray, usual: float) -> np.ndarray:
    """One river that things in front of it cut into pieces becomes whole again. A small piece without a free way to the others goes away."""
    house = nd.binary_dilation(keep, iterations=2)
    while True:
        n, k = nd.label(wet)
        size = np.bincount(n.ravel())[1:]
        if k < 2:
            return wet
        i = int(size.argmin()) + 1
        near, at = nd.distance_transform_edt((n == 0) | (n == i), return_indices=True)
        a = np.array(np.unravel_index(np.where(n == i, near, np.inf).argmin(), n.shape))
        b = at[:, a[0], a[1]]
        gap = np.linalg.norm(a - b) * CELL
        d = (b - a) / max(1, np.linalg.norm(a - b)) * usual / 2 / CELL
        line = LineString(
            [
                ((p[1] + 0.5) * CELL + w.zero[0], (p[0] + 0.5) * CELL + w.zero[1])
                for p in (a - d, b + d)
            ]
        )
        way = w.grid(line.buffer(usual / 2 * 0.9)) & ~wet
        if gap > 2.4 * usual or (way & house).sum() > 0.35 * way.sum():
            wet = wet & (n != i)
        else:
            wet = wet | (way & ~house) | (n == -1)
            if nd.label(wet)[1] >= k:  # still apart: a house stands between them
                wet = wet & (n != i)


def open_ends(wet: np.ndarray, hidden: np.ndarray, usual: float) -> list:
    """Places where the river goes on behind a landmark: middle (row, column) and width of the contact in metres."""
    edge = nd.binary_dilation(wet, iterations=2) & hidden
    n, k = nd.label(edge, np.ones((3, 3)))
    out = []
    for i in range(1, k + 1):
        p = np.argwhere(n == i)
        wide = np.linalg.norm(np.ptp(p, 0)) * CELL
        if wide > 0.45 * usual:
            out.append((p[np.linalg.norm(p - p.mean(0), axis=1).argmin()], wide))
    return out


def join_ends(ends: list, free: np.ndarray, hidden: np.ndarray, usual: float) -> tuple[list, list]:
    """Shortest ways between pairs of open ends through ground that nobody sees. Shorter pairs first, each end once."""
    far = nd.distance_transform_edt(free)
    cost = np.where(free, 1 + 6 / (1 + far), np.where(hidden, 40.0, 1e6))
    pairs = []
    for i, (a, _) in enumerate(ends):
        m = MCP_Geometric(cost)
        total, _ = m.find_costs([tuple(a)])
        for j in range(i + 1, len(ends)):
            b = tuple(ends[j][0])
            if total[b] < 1e6:
                pairs.append((total[b], i, j, np.array(m.traceback(b))[:, ::-1] + 0.5))
    used, out = set(), []
    for _, i, j, line in sorted(pairs, key=lambda p: p[0]):
        if i in used or j in used:
            continue
        near = math.dist(ends[i][0], ends[j][0]) * CELL
        if near < usual * 1.2:  # two contacts of the same bank, not two ends
            continue
        used |= {i, j}
        out.append(line)
    return out, [i for i in range(len(ends)) if i not in used]


def bridges(w: City, water: Any, up: float = 2.5) -> list:
    """Each bridge as a line from bank to bank with a width."""
    out = []
    for o in w.bridge_masks:
        m = np.zeros(w.size[::-1], bool)
        x0, y0, x1, y1 = o["box"]
        m[y0:y1, x0:x1] = o["m"]
        p = np.argwhere(w.top(m, up))[:, ::-1] * CELL + w.zero
        if len(p) < 40:
            continue
        c = p.mean(0)
        vec = np.linalg.eigh(np.cov((p - c).T))[1]
        best = None
        for d in (vec[:, 1], vec[:, 0]):
            s, t = (p - c) @ d, (p - c) @ np.array([-d[1], d[0]])
            reach = [
                next(
                    (k for k in np.arange(0, 60, 0.5) if not water.contains(Point(c + g * d * k))),
                    60.0,
                )
                for g in (-1, 1)
            ]
            long, wide = np.ptp(np.quantile(s, [0.02, 0.98])), np.ptp(np.quantile(t, [0.1, 0.9]))
            if (
                best is None or sum(reach) < best[0] * 0.8
            ):  # the way over the water is the short one
                best = (sum(reach), d, reach, long, wide)
        _, d, reach, long, wide = best
        a, b = c - d * max(long / 2, reach[0] + 2), c + d * max(long / 2, reach[1] + 2)
        out.append(
            {"i": o["i"], "line": [a.tolist(), b.tolist()], "wide": float(np.clip(wide, 3.4, 12))}
        )
    return out


def ways(free: np.ndarray, least: float = 0.9, seed: int = 0) -> list:
    """Middle lines of the free space as polylines (column, row in grid squares) with the free width of each in metres."""
    skel, dist = medial_axis(
        free, return_distance=True, rng=seed
    )  # it breaks ties by chance: without a seed each build gets another network
    skel &= dist * CELL >= least
    count = nd.convolve(skel.astype(int), np.ones((3, 3), int), mode="constant") - 1
    knots = skel & nd.binary_dilation(
        skel & (count > 2), np.ones((3, 3)), iterations=2
    )  # crossings within a metre of each other are one crossing
    n_knot, k_knot = nd.label(knots, np.ones((3, 3)))
    centre = (
        np.array(nd.center_of_mass(knots, n_knot, range(1, k_knot + 1)))
        if k_knot
        else np.zeros((0, 2))
    )
    n = nd.label(skel & ~knots, np.ones((3, 3)))[0]
    out = []
    for i, s in enumerate(nd.find_objects(n)):
        p = np.argwhere(n[s] == i + 1) + np.array([s[0].start, s[1].start])
        line = walk(p)
        near = [
            [
                int(v)
                for v in np.unique(n_knot[max(0, e[0] - 1) : e[0] + 2, max(0, e[1] - 1) : e[1] + 2])
                if v
            ]
            or [0]
            for e in (line[0], line[-1])
        ]
        ends = next(
            ((a, b) for a in near[0] for b in near[1] if a != b), (near[0][0], near[1][0])
        )  # a very short link touches both crossings with each end
        wide = 2 * float(np.median(dist[line[:, 0], line[:, 1]])) * CELL
        pts = [
            *([centre[ends[0] - 1]] if ends[0] else []),
            *line,
            *([centre[ends[1] - 1]] if ends[1] else []),
        ]
        out.append((np.array(pts, float)[:, ::-1] + 0.5, wide, bool(ends[0]) and bool(ends[1])))
    return out


def walk(p: np.ndarray) -> np.ndarray:
    """Pixels of one branch in the order from end to end."""
    left = {tuple(q) for q in p}
    around = [(i, j) for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j]
    around.sort(key=lambda d: abs(d[0]) + abs(d[1]))
    start = min(left, key=lambda q: sum((q[0] + i, q[1] + j) in left for i, j in around))
    line = [start]
    left.discard(start)
    while True:
        q = line[-1]
        step = next(((q[0] + i, q[1] + j) for i, j in around if (q[0] + i, q[1] + j) in left), None)
        if step is None:
            return np.array(line)
        line.append(step)
        left.discard(step)


def lanes(w: City, free: np.ndarray, least: float = 1.0, spur: float = 7.0) -> list:
    """Streets and lanes in metres: [LineString, width]. Short dead ends go away."""
    got = [[p * CELL + w.zero, wide, both] for p, wide, both in ways(free, least)]
    out = []
    for p, wide, both in got:
        line = LineString(p) if len(p) > 1 else None
        if line is None or (not both and line.length < max(spur, wide * 0.9)):
            continue
        out.append([line.simplify(0.8), min(wide, 14.0)])
    return out


def largest(m: np.ndarray) -> tuple:
    """The largest full rectangle of a picture: area, first row, first column, height, width."""
    best, high = (0, 0, 0, 0, 0), np.zeros(m.shape[1] + 1, int)
    for i, row in enumerate(m):
        high[:-1] = np.where(row, high[:-1] + 1, 0)
        stack = []
        for j, h in enumerate(high):
            first = j
            while stack and stack[-1][1] >= h:
                first, tall = stack.pop()
                if tall * (j - first) > best[0]:
                    best = (tall * (j - first), i - tall + 1, first, tall, j - first)
            stack.append((first, h))
    return best


def decks(points: np.ndarray, cell: float = 0.5, least: float = 16.0, turns: int = 24) -> list:
    """A flat shape as a few long rectangles, again and again the largest one that fits. points: middles of its squares in metres. Returns [start, end, width]."""
    p, out = np.asarray(points, float), []
    for _ in range(8):
        best = None
        for a in np.arange(turns) * math.pi / 2 / turns if len(p) * cell**2 > least else ():
            c, s = math.cos(a), math.sin(a)
            q = p @ np.array([[c, -s], [s, c]])
            zero = q.min(0) - cell
            m = np.zeros(tuple(((np.ptp(q, 0) + 3 * cell) / cell).astype(int)), bool)
            m[tuple(((q - zero) / cell).astype(int).T)] = True
            m = nd.binary_closing(m, iterations=1)
            area, i, j, h, w = largest(m)
            if best is None or area > best[0]:
                lo, hi = zero + np.array([i, j]) * cell, zero + np.array([i + h, j + w]) * cell
                best = (
                    area,
                    lo,
                    hi,
                    np.array([[c, s], [-s, c]]),
                    ((q > lo - cell) & (q < hi + cell)).all(1),
                )
        if best is None or best[0] * cell**2 < least:
            break
        _, lo, hi, back, gone = best
        (x0, y0), (x1, y1) = lo, hi
        long = x1 - x0 >= y1 - y0
        ends = [
            ((x0, (y0 + y1) / 2), (x1, (y0 + y1) / 2)),
            (((x0 + x1) / 2, y0), ((x0 + x1) / 2, y1)),
        ][int(not long)]
        out.append([*(np.array(e) @ back for e in ends), float(min(x1 - x0, y1 - y0))])
        p = p[~gone]
    return out
