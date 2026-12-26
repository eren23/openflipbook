"""A painted path that goes up a hill to a gate. The service that makes the 3D model sees only one side, so it often leaves such a path at the bottom.

Each point of the model moves only along its own line of sight to the painter: the painting stays the same, and the path rises evenly from the foot of the hill to the yard behind the gate.

marks.json, the models -> bodies/<name>-up.glb, marks.json with the new model
"""

import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
from scipy import ndimage as nd
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import spsolve
from skimage.graph import MCP_Geometric

from city import rim
from city.fit import Camera, load, pack, place, unpack
from city.masks import K
from city.painted import City
from city.relief import sample

FADE = 12.0  # metres on the surface after which the rock beside the path keeps its place


def centre(path: np.ndarray, foot: np.ndarray) -> tuple:
    """The middle line of a painted path, from its foot to the end that is farthest away: rows and columns."""
    deep = nd.distance_transform_edt(path)
    cost = np.where(path, 1 + 12 / np.maximum(deep, 1), -1)
    far, _ = MCP_Geometric(np.where(path, 1.0, -1)).find_costs(np.argwhere(foot))
    end = np.unravel_index(np.where(np.isfinite(far) & path, far, -1).argmax(), path.shape)
    find = MCP_Geometric(cost)
    find.find_costs(np.argwhere(foot))
    line = np.array(find.traceback(end), float)
    return nd.gaussian_filter1d(line, 6, axis=0, mode="nearest"), deep


def rise(cam: Camera, line: np.ndarray, low: float, high: float) -> tuple:
    """Heights along the line, so that the way has the same slope everywhere. Moving up also moves a place to the painter."""
    h = np.linspace(low, high, len(line))
    for _ in range(40):
        p = cam.ground(line[:, 1] / K + 0.25, line[:, 0] / K + 0.25, h)
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p[:, [0, 2]], axis=0).T))])
        h = 0.5 * h + 0.5 * (low + (high - low) * s / s[-1])
    return h, s[-1]


def lift(
    v: np.ndarray,
    f: np.ndarray,
    on: np.ndarray,
    to: np.ndarray,
    fixed: np.ndarray,
    fade: float = FADE,
) -> np.ndarray:
    """How far each point goes up. on: points of the path, to: their new heights, fixed: points that stay. The surface between them follows softly."""
    _, one, back = np.unique(
        np.round(v, 3), axis=0, return_index=True, return_inverse=True
    )  # the seams of the picture are no seams of the surface
    back = back.ravel()
    n, p = len(one), v[one]
    e = np.unique(
        np.sort(
            np.concatenate([back[f[:, [0, 1]]], back[f[:, [1, 2]]], back[f[:, [2, 0]]]]), axis=1
        ),
        axis=0,
    )
    e = e[e[:, 0] != e[:, 1]]
    k = 1 / np.maximum(np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1), 0.05) ** 2
    a = coo_matrix(
        (
            np.concatenate([k, k]),
            (np.concatenate([e[:, 0], e[:, 1]]), np.concatenate([e[:, 1], e[:, 0]])),
        ),
        (n, n),
    ).tocsr()
    total = np.asarray(a.sum(1)).ravel()
    known, want = np.zeros(n, bool), np.zeros(n)
    known[back[fixed]] = True
    known[back[on]] = True
    want[back[on]] = to - v[on, 1]
    m = diags(total + 4 / fade**2) - a
    free = ~known
    d = want.copy()
    d[free] = spsolve(m[free][:, free].tocsc(), a[free][:, known] @ want[known])
    return d[back]


def seen(w: City, p: np.ndarray, f: np.ndarray) -> tuple:
    """The points of the model that the painter sees, with their work pixels."""
    s = w.cam.see(p)
    u, t = (
        (s[:, 0] * K).astype(int).clip(0, w.size[0] - 1),
        (s[:, 1] * K).astype(int).clip(0, w.size[1] - 1),
    )
    mid = np.concatenate(
        [p, p[f].mean(1), *(p[f[:, [a, b]]].mean(1) for a, b in ((0, 1), (1, 2), (2, 0)))]
    )
    q = w.cam.see(mid)
    near = np.full(w.size[::-1], np.inf)
    np.minimum.at(
        near,
        (
            (q[:, 1] * K).astype(int).clip(0, w.size[1] - 1),
            (q[:, 0] * K).astype(int).clip(0, w.size[0] - 1),
        ),
        q[:, 2],
    )
    near = nd.minimum_filter(near, 5)
    return u, t, s[:, 2] < near[t, u] + 1.5


def plan(w: City, mark: dict, p: np.ndarray, f: np.ndarray) -> dict | None:
    """What the painting says about the way up: its pixels, its middle line, and the height of the yard at its end. Nothing if there is no such way."""
    out, ground = w.outline(mark["i"]), w.area("ground")
    n, _ = nd.label(ground, np.ones((3, 3)))
    outside = np.bincount(n[~out], minlength=n.max() + 1)
    outside[0] = 0
    path = (n == outside.argmax()) & out
    foot = path & nd.binary_dilation((n == outside.argmax()) & ~out, iterations=2)
    m, k = nd.label(path, np.ones((3, 3)))
    if not k or not foot.any():
        return None
    path = m == 1 + np.bincount(m[foot], minlength=k + 1)[1:].argmax()
    foot &= path
    line, deep = centre(path, foot)
    u, t, ok = seen(w, p, f)
    yard = ok & ((ground & out & ~path)[t, u])
    near = np.hypot(u - line[-1][1], t - line[-1][0]) < 90 * K / 2
    if len(line) < 20 * K or (yard & near).sum() < 12:
        return None
    return {
        "path": path,
        "court": ground & out & ~path,
        "line": line,
        "deep": deep,
        "yard": float(np.median(p[yard & near, 1])),
        "u": u,
        "t": t,
        "ok": ok,
    }


def turned(end: np.ndarray, d: np.ndarray, level: float) -> tuple:
    """Changes places to (along the way d, across, height above the yard), and the matrix for the way back."""
    m = np.array([[d[0], 0, d[1]], [d[1], 0, -d[0]], [0, 1, 0]])
    zero = m @ np.array([end[0], level, end[1]])
    return (lambda p: p @ m.T - zero), m


def gate(
    p: np.ndarray, f: np.ndarray, end: np.ndarray, yard: np.ndarray, level: float, wide: float
) -> tuple:
    """The opening in the wall: near the end of the path, the line into the yard with the least stone in it. Returns its start and its direction."""
    c = yard[np.hypot(*(yard[:, [0, 2]] - end).T) > 4][:, [0, 2]].mean(0)
    d = (c - end) / np.linalg.norm(c - end)
    near = np.hypot(*(p[f].mean(1)[:, [0, 2]] - end).T) < 16
    s, _ = sample(p, f[near], 40)
    s = s[(s[:, 1] > level + 0.4) & (s[:, 1] < level + 2.4)]
    best = None
    for side in np.arange(-4, 4.1, 0.4):
        for turn in np.radians(np.arange(-48, 49, 8)):
            way = np.array(
                [
                    d[0] * np.cos(turn) - d[1] * np.sin(turn),
                    d[0] * np.sin(turn) + d[1] * np.cos(turn),
                ]
            )
            start = end + side * np.array([d[1], -d[0]])
            q = turned(start, way, level)[0](s)
            stone = int(((q[:, 0] > -3) & (q[:, 0] < 6) & (np.abs(q[:, 1]) < wide / 2)).sum())
            score = stone + 6 * abs(side) + 40 * abs(turn)
            if best is None or score < best[0]:
                best = (score, start, way, side, np.degrees(turn))
    return best


def divide(
    p: np.ndarray,
    t: np.ndarray,
    f: np.ndarray,
    local: Callable,
    lo: np.ndarray,
    hi: np.ndarray,
    small: float = 0.6,
) -> tuple:
    """Big triangles that touch the box become four small ones, again and again."""
    for _ in range(9):
        q = local(p)[f]
        big = (
            (q.min(1) < hi).all(1)
            & (q.max(1) > lo).all(1)
            & (np.linalg.norm(p[f] - p[np.roll(f, -1, 1)], axis=2).max(1) > small)
        )
        if not big.any():
            break
        a, b, c = f[big].T
        n, k = len(p), int(big.sum())
        ab, bc, ca = n + np.arange(k), n + k + np.arange(k), n + 2 * k + np.arange(k)
        p, t = (
            np.concatenate([x, (x[a] + x[b]) / 2, (x[b] + x[c]) / 2, (x[c] + x[a]) / 2])
            for x in (p, t)
        )
        f = np.concatenate(
            [
                f[~big],
                np.stack([a, ab, ca], 1),
                np.stack([ab, b, bc], 1),
                np.stack([ca, bc, c], 1),
                np.stack([ab, bc, ca], 1),
            ]
        )
    return p, t, f


def ribbon(line: np.ndarray, half: float, foot: float = 2.6) -> tuple:
    """A way with sides of stone. line: middle points (x, y, z). Returns the corners, and the triangles of each piece of the top and of the sides."""
    line = np.asarray(line, float)
    along = np.gradient(line[:, [0, 2]], axis=0)
    across = np.stack([along[:, 1], -along[:, 0]], 1) / np.linalg.norm(along, axis=1)[:, None]
    out = np.insert(across * half, 1, 0, axis=1)
    p, f, k = [], [], []
    for i in range(len(line) - 1):
        a, b, c, d = (
            line[i] - out[i],
            line[i] + out[i],
            line[i + 1] + out[i + 1],
            line[i + 1] - out[i + 1],
        )
        down = np.array([0, foot, 0])
        for kind, q in (
            (i, (a, b, c, d)),
            (-1, (a - down, a, d, d - down)),
            (-1, (b, b - down, c - down, c)),
        ):
            n = 4 * len(p)
            p.append(q)
            f += [(n, n + 1, n + 2), (n, n + 2, n + 3)]
            k += [kind] * 4
    return np.concatenate(p), np.array(f), np.array(k)


def usual(p: np.ndarray, color: np.ndarray, k: np.ndarray, at: np.ndarray, reach: float = 5) -> int:
    """The point with the usual color of its neighborhood: a pen line is not the material."""
    k = k[k < len(color)]
    k = k[np.argsort(np.hypot(*(p[k][:, [0, 2]] - at).T))]
    k = k[: max(5, int((np.hypot(*(p[k][:, [0, 2]] - at).T) < reach).sum()))]
    return k[np.abs(color[k] - np.median(color[k], 0)).sum(1).argmin()]


def through(
    p: np.ndarray,
    t: np.ndarray,
    f: np.ndarray,
    color: np.ndarray,
    line: np.ndarray,
    on: np.ndarray,
    yard: np.ndarray,
    level: float,
    tall: float = 2.7,
) -> tuple:
    """Opens the gate, and lays a ramp from the path to the yard, because no painting shows the floor below a wall.

    line: the middle of the path in metres. on, yard: the points of the path and of the yard."""
    end = np.array([line[-1][0], line[-1][2]])
    _, start, d, side, turn = gate(p, f, end, p[yard], level, 2.6)
    local, m = turned(start, d, level)
    s, up = sample(p, f[np.hypot(*(p[f].mean(1)[:, [0, 2]] - start).T) < 16], 40)
    q = local(s)
    stone = q[(q[:, 2] > 1.2) & (q[:, 2] < 2.0) & (q[:, 0] > -3) & (q[:, 0] < 4)]
    half = min(
        2.4,
        *(
            np.quantile(e, 0.02) if len(e := np.abs(stone[k, 1])) > 20 else 9
            for k in (stone[:, 1] > 0, stone[:, 1] < 0)
        ),
    )  # as wide as the opening of the painter
    half = max(1.3, half - 0.1)
    q = q[(up > 0.6) & (np.abs(q[:, 1]) < 1) & (q[:, 2] > -1.4) & (q[:, 2] < 0.3)]
    floor = [
        np.quantile(h, 0.9) if len(h := q[np.abs(q[:, 0] - a) < 0.3, 2]) > 8 else np.nan
        for a in np.arange(0, 14, 0.5)
    ]
    long = next(
        (k for k in range(5, 24) if np.isfinite(floor[k : k + 4]).all()), 23
    )  # behind the wall the model has its own floor again
    deep = floor[long] if np.isfinite(floor[long]) else 0.0
    long = long / 2 + 0.4
    s = np.cumsum(np.hypot(*np.diff(line[::-1][:, [0, 2]], axis=0).T))
    first = line[::-1][np.searchsorted(s, 5.0)]

    def back(a, y):
        return np.array([a, 0, y]) @ m + np.array([start[0], level, start[1]])

    ramp, faces, kind = ribbon(
        [first + np.array([0, 0.05, 0]), back(-1.2, -0.12), back(long, deep + 0.04)], half
    )

    def slope(a):
        return np.interp(a, [-1.2, long], [-0.12, deep + 0.04])

    lo, hi = np.array([-3.0, -half, -1.4]), np.array([long + 1, half, tall])
    p, t, f = divide(p, t, f, local, lo, hi)
    c = local(p[f].mean(1))
    shut = ((c > lo) & (c < hi)).all(1) & (c[:, 2] > slope(c[:, 0]) + 0.1)
    q = local(p)
    wall = np.flatnonzero(
        (q[:, 2] > 0.8)
        & (q[:, 2] < 3)
        & (np.abs(q[:, 1]) > half + 0.4)
        & (np.abs(q[:, 1]) < half + 3)
        & (np.abs(q[:, 0]) < 3)
    )
    on, yard = np.flatnonzero(on), np.flatnonzero(yard)
    look = t[
        [
            usual(p, color, on, first[[0, 2]]),
            usual(p, color, yard, start, 12),
            usual(p, color, wall if len(wall) else on, start),
        ]
    ]
    print(
        f"  the gate at {start.round(1).tolist()}, {side:+.1f} m beside the end of the path, turned by {turn:.0f} degrees, {2 * half:.1f} m wide: {shut.sum()} small triangles stood in it; the ramp ends {long:.1f} m behind it at {deep:+.1f} m"
    )
    return (
        np.concatenate([p, ramp]),
        np.concatenate([t, look[kind]]),
        np.concatenate([f[~shut], faces + len(p)]),
    )


def solid(
    p: np.ndarray, f: np.ndarray, floor: np.ndarray, cell: float = 0.5, gap: float = 0.8
) -> np.ndarray:
    """Without the triangles that lie in the rock below a floor. A service often closes a hill at the bottom of its yard, and then one could walk inside the hill."""
    s, _ = sample(p, f[floor[f].all(1)], 40)
    lo = p.min(0)[[0, 2]] - 2
    shape = tuple(((p.max(0)[[0, 2]] + 2 - lo) / cell).astype(int) + 1)

    def at(q):
        return tuple(((q[:, [0, 2]] - lo) / cell).astype(int).T)

    high = np.full(shape, -np.inf)
    np.maximum.at(high, at(s), s[:, 1])
    known = nd.binary_closing(np.isfinite(high), iterations=2)
    high = np.where(nd.binary_erosion(known, iterations=2), nd.grey_dilation(high, 3), -np.inf)
    m = p[f].mean(1)
    return f[m[:, 1] > high[at(m)] - gap]


def climb(w: City, mark: dict) -> tuple | None:
    """The new points of the model in metres, their places in the picture, and the triangles. Nothing when the painting shows no way up."""
    v, f, t = load(mark["model"], raw=True)
    p = place(v, mark["q"])
    way = plan(w, mark, p, f)
    if way is None:
        return None
    on = way["ok"] & way["path"][way["t"], way["u"]]
    d = np.hypot(
        way["line"][None, :, 0] - way["t"][on][:, None],
        way["line"][None, :, 1] - way["u"][on][:, None],
    ).argmin(1)
    low = max(
        0.0,
        float(np.median(p[on][d < 0.06 * len(way["line"]), 1]))
        if (d < 0.06 * len(way["line"])).any()
        else 0.0,
    )
    h, long = rise(w.cam, way["line"], low, way["yard"] - 0.15)
    was = p[on, 1]
    print(
        f"  the way up: {long:.0f} m long, from {low:.1f} to {way['yard']:.1f} m, slope {(way['yard'] - low) / long:.0%}; the model has its end at {np.median(was[d > 0.92 * len(h)]):.1f} m"
    )
    fixed = p[:, 1] > way["yard"] - 1.2
    index = np.flatnonzero(on)
    keep = ~fixed[index]
    up = lift(p, f, index[keep], h[d][keep], fixed)
    up = np.where(
        fixed, 0, np.minimum(up, np.maximum(0, way["yard"] - 0.35 - p[:, 1]))
    )  # nothing comes up through the floor of the yard
    ray = w.cam.at - p
    new = p + ray * (up / ray[:, 1])[:, None]
    yard = way["ok"] & way["court"][way["t"], way["u"]] & (np.abs(new[:, 1] - way["yard"]) < 1)
    f = solid(new, f, yard)
    line = w.cam.ground(way["line"][:, 1] / K, way["line"][:, 0] / K, h)
    return through(new, t, f, load(mark["model"])[2], line, on, yard, way["yard"])


def write(mark: dict, p: np.ndarray, t: np.ndarray, f: np.ndarray, path: Path) -> None:
    """The model file with other points, places in the picture and triangles. p: in metres at their place in the city."""
    j, data = unpack(Path(mark["model"]).read_bytes())
    q, v = mark["q"], load(mark["model"], raw=True)[0]
    c, s = np.cos(np.radians(q[2])), np.sin(np.radians(q[2]))
    x, z = (p[:, 0] - q[0]) / q[3], (p[:, 2] - q[1]) / q[3]
    new = np.stack(
        [x * c - z * s, (p[:, 1] - q[5]) / (q[3] * q[4]) + v[:, 1].min(), x * s + z * c], 1
    )
    prim = j["meshes"][0]["primitives"][0]
    prim["attributes"] = {}  # slim.py makes the directions of the surface new
    for name, a, kind in (
        ("POSITION", new.astype(np.float32), "VEC3"),
        ("TEXCOORD_0", t.astype(np.float32), "VEC2"),
        ("", f.astype(np.uint32), "SCALAR"),
    ):
        data += b"\0" * (-len(data) % 4)
        j["bufferViews"].append({"buffer": 0, "byteOffset": len(data), "byteLength": a.nbytes})
        j["accessors"].append(
            {
                "bufferView": len(j["bufferViews"]) - 1,
                "componentType": 5126 if name else 5125,
                "count": len(a) if name else a.size,
                "type": kind,
            }
        )
        if name == "POSITION":
            j["accessors"][-1].update(min=a.min(0).tolist(), max=a.max(0).tolist())
        if name:
            prim["attributes"][name] = len(j["accessors"]) - 1
        else:
            prim["indices"] = len(j["accessors"]) - 1
        data += a.tobytes()
    Path(path).write_bytes(pack(j, data))


def world(folder: Path) -> None:
    w = City(folder)
    w.frame(rim.frame(w, 0).bounds)
    marks = json.loads((w.dir / "marks.json").read_text())
    for m in marks:
        if w.plan["things"][m["i"]]["kind"] != "hill" and "with" not in w.lines[str(m["i"])]:
            continue
        m["model"] = m.get("before", m["model"])
        got = climb(w, m)
        if got is None:
            continue
        to = Path(m["model"]).with_name(Path(m["model"]).stem + "-up.glb")
        write(m, *got, to)
        m["before"], m["model"] = m["model"], str(to)
        print(m["i"], "->", to.name)
    (w.dir / "marks.json").write_text(json.dumps(marks))
