"""The network of ways: corners and streets, and where the ground lets nobody pass."""

import math

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely.geometry import LineString

from city.painted import City


def ends_free(line: list, block: np.ndarray, w: City) -> list:
    """A bridge ends where a landmark begins: takes the closed ends off the line."""
    a, b = (np.array(p, float) for p in (line[0], line[-1]))
    n = max(2, int(math.dist(a, b) / 0.5))
    ok = [t for t in np.linspace(0, 1, n) if not block[w.cell(*(a + (b - a) * t))]]
    return (
        [(a + (b - a) * ok[0]).tolist(), (a + (b - a) * ok[-1]).tolist()]
        if ok
        else [a.tolist(), b.tolist()]
    )


def graph(ways: list) -> tuple[list, list]:
    """Corners and streets."""
    nodes, edges = {}, []

    def node(p):
        return nodes.setdefault((round(p[0]), round(p[1])), len(nodes))

    for line, wide in ways:
        c = [(round(x, 1), round(z, 1)) for x, z in line.coords]
        a, b = node(c[0]), node(c[-1])
        if a != b or line.length > 6:
            edges.append([a, b, round(wide, 1), [list(p) for p in c]])
    return list(nodes), edges


def extend(line: list, end: int, by: float = 2.0) -> np.ndarray:
    """One end of a bridge, a little farther on the ground."""
    a, b = np.array(line[1 - end], float), np.array(line[end], float)
    return b + (b - a) / np.linalg.norm(b - a) * by


def cliffs(high: np.ndarray, most: float = 0.95) -> np.ndarray:
    """Grid squares beside a jump of the ground that nobody can climb: the rule for a walker (0.9 m at your shoulders), on squares of half a metre."""
    out = np.zeros(high.shape, bool)
    for a in (0, 1):
        jump = np.abs(np.diff(high, axis=a)) > most
        out |= np.pad(jump, [(0, 1), (0, 0)] if a == 0 else [(0, 0), (0, 1)]) | np.pad(
            jump, [(1, 0), (0, 0)] if a == 0 else [(0, 0), (1, 0)]
        )
    return out


def connected(nodes: list, edges: list) -> tuple[list, list, float]:
    """Keeps the largest part that hangs together. Returns it and its share of the length."""
    a = np.array([e[:2] for e in edges])
    _, part = connected_components(
        coo_matrix((np.ones(len(a)), (a[:, 0], a[:, 1])), (len(nodes),) * 2), directed=False
    )
    long = np.array([LineString(e[3]).length for e in edges])
    top = np.bincount(part[a[:, 0]], long).argmax()
    keep = [e for e in edges if part[e[0]] == top]
    used = sorted({i for e in keep for i in e[:2]})
    new = {o: i for i, o in enumerate(used)}
    return (
        [list(nodes[i]) for i in used],
        [[new[e[0]], new[e[1]], *e[2:]] for e in keep],
        float(long[part[a[:, 0]] == top].sum() / long.sum()),
    )
