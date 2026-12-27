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


def streets(nodes: list, edges: list, names: list[str], least: float = 40.0) -> list[dict]:
    """The longest ways get a name each, the first name for the longest one. At a corner a street goes on along the edge that bends least."""
    lines = [np.array(e[3], float) for e in edges]
    ends: list = [[] for _ in nodes]
    for i, (e, line) in enumerate(zip(edges, lines, strict=True)):
        for k, p in ((0, line), (1, line[::-1])):
            far = p[min(len(p) - 1, 1 + int(np.linalg.norm(p[1] - p[0]) < 3))] - p[0]
            ends[e[k]].append((i, k, far / (np.linalg.norm(far) or 1)))
    on: dict = {}
    for around in ends:
        pairs = [(a[2] @ b[2], a[:2], b[:2]) for n, a in enumerate(around) for b in around[:n]]
        for bend, a, b in sorted(pairs):
            if bend < -0.8 and a not in on and b not in on and a[0] != b[0]:
                on[a], on[b] = b, a
    found, used = [], set()
    # a street starts at an end that nothing goes on from. What is left then are rings
    for i, k in sorted(((i, k) for i in range(len(edges)) for k in (0, 1)), key=lambda q: q in on):
        line, wide, at = [], [], (i, k)
        while at and at[0] not in used:
            used.add(at[0])
            line += lines[at[0]][:: -1 if at[1] else 1].tolist()[bool(line) :]
            wide.append(edges[at[0]][2])
            at = on.get((at[0], 1 - at[1]))
        if line:
            found.append((float(np.linalg.norm(np.diff(line, axis=0), axis=1).sum()), line, wide))
    found = sorted((f for f in found if f[0] >= least), key=lambda f: -f[0])
    return [
        {"name": n, "line": line, "wide": round(float(np.median(wide)), 1)}
        for n, (_, line, wide) in zip(names, found, strict=False)
    ]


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
