"""A small made-up harbor town with a ready answer for each order: the real steps build it, and nobody is asked or paid.

The town is a list of things made of four-cornered faces, in meters. Drawn from above at an angle they are the painting.
The same faces give what the services would answer: the outlines, the map of colors and the 3D models.
"""

import json
from collections.abc import Iterable
from pathlib import Path
from typing import NamedTuple

import cv2
import numpy as np

from city.areas import AREAS
from city.finder import MASKS, SIDE, across, pieces
from city.fit import Camera, place
from city.slim import write as glb

TILT, FOV, FAR = 34.0, 26.0, 396.0  # degrees, degrees, meters: where the painter stands
SIZE, BIG = (896, 512), 4  # pixels of the painting, and how much larger it is drawn
SUN = np.array([-0.55, 0.72, 0.42])
SAND, STONE, CREAM, DARK = (226, 208, 172), (150, 146, 138), (238, 226, 198), (74, 58, 48)
WALLS = ((236, 222, 190), (226, 205, 165), (240, 232, 214), (214, 188, 150))
ROOFS = ((178, 84, 58), (164, 72, 52), (192, 102, 66), (150, 78, 62))
GREENS = ((92, 128, 66), (108, 142, 74), (80, 116, 62))
FIRS = ((60, 96, 70), (70, 108, 74), (52, 86, 66))
PAPER = (232, 214, 176)
WOOD = [  # a closed forest: its outline on the ground
    (-150, -58),
    (-142, -100),
    (-100, -135),
    (-40, -140),
    (10, -165),
    (0, -244),
    (-239, -244),
    (-178, -58),
]
AREA = {
    "landmark": "large",
    "house": "houses",
    "tree": "green",
    "fir": "woods",
    "pier": "boats",
    "boat": "boats",
    "wharf": "boats",
}

Faces = tuple[np.ndarray, np.ndarray]  # (n, 4, 3) corners and (n, 3) colors, back parts first
PART = "what", "form", "on", "color", "count", "at", "size", "up", "turn"
SAID = {  # what a vision model would say about two of the buildings below (apart.py)
    1: [
        ("shaft", "cylinder", "plaster", "#f0ece2", 1, (0, 0), (9.4, 9.4, 9), 0, 0),
        ("red band", "cylinder", "plaster", "#ba3a2e", 1, (0, 0), (8.3, 8.3, 7), 9, 0),
        ("upper shaft", "cylinder", "plaster", "#f0ece2", 1, (0, 0), (7.3, 7.3, 7), 16, 0),
        ("balcony", "cylinder", "stone", "#96928a", 1, (0, 0), (10, 10, 1.2), 23, 0),
        ("lantern", "cylinder", "plaster", "#f6d678", 1, (0, 0), (5.2, 5.2, 4.2), 24.2, 0),
        ("cap", "cone", "metal", "#ba3a2e", 1, (0, 0), (6.8, 6.8, 3.6), 28.4, 0),
        ("door", "door", "planks", "#4a3a30", 1, (0, -4.7), (2.2, 0.3, 3.6), 0, 0),
    ],
    2: [
        ("hall", "box", "plaster", "#e8c460", 1, (0, 0), (36, 15, 7), 0, 12),
        ("roof", "gable", "slate", "#54688a", 1, (0, 0), (36.6, 15.6, 6), 7, 12),
        ("front arches", "door", "planks", "#4a3a30", 7, (1.6, -7.3), (35, 0.3, 4.6), 0, 12),
        ("back arches", "door", "planks", "#4a3a30", 7, (-1.6, 7.3), (35, 0.3, 4.6), 0, 192),
        ("right arches", "door", "planks", "#4a3a30", 3, (17.6, 3.7), (12, 0.3, 4.6), 0, 102),
        ("left arches", "door", "planks", "#4a3a30", 3, (-17.6, -3.7), (12, 0.3, 4.6), 0, -78),
    ],
}


class Thing(NamedTuple):
    kind: str
    at: tuple[float, float]
    turn: float
    faces: Faces
    name: str = ""
    look: str = ""
    like: str = "none"


def faces(corners: Iterable, color: tuple, middle: tuple | None = None) -> Faces:
    """Faces that look away from the middle."""
    q = np.array(list(corners), float).reshape(-1, 4, 3)
    middle = q.reshape(-1, 3).mean(0) if middle is None else middle
    out = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    back = (out * (q.mean(1) - middle)).sum(1) < 0
    q[back] = q[back, ::-1]
    return q, np.tile(np.array(color, float), (len(q), 1))


def join(*parts: Faces) -> Faces:
    return np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts])


def turned(part: Faces, turn: float, x: float = 0, z: float = 0, up: float = 0) -> Faces:
    q = place(part[0].reshape(-1, 3), (x, z, turn, 1, 1, up + part[0][..., 1].min()))
    return q.reshape(part[0].shape), part[1]


def box(w: float, d: float, low: float, high: float, color: tuple) -> Faces:
    c = [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
    sides = [
        [(x, low, z), (u, low, v), (u, high, v), (x, high, z)]
        for (x, z), (u, v) in zip(c, c[1:] + c[:1], strict=True)
    ]
    return faces([*sides, [(x, high, z) for x, z in c]], color)


def ring(n: int, low: float, high: float, wide: float, top: float, color: tuple) -> Faces:
    """The side of a body with n corners. A cone has a top of 0, a flat ring has low = high."""
    a = (np.arange(n + 1) + 0.5) / n * 2 * np.pi
    c = np.stack([np.sin(a), 0 * a, np.cos(a)], 1)
    b, t = c * wide + [0, low, 0], c * top + [0, high, 0]
    middle = (0, (low + high) / 2 - (low == high), 0)
    return faces(np.stack([b[:-1], b[1:], t[1:], t[:-1]], 1), color, middle)


def dome(n: int, low: float, high: float, wide: float, color: tuple) -> Faces:
    a = np.linspace(0, np.pi / 2, 7)
    y, r = low + (high - low) * np.sin(a), wide * np.cos(a)
    return join(*(ring(n, y[i], y[i + 1], r[i], r[i + 1], color) for i in range(6)))


def gable(w: float, d: float, high: float, rise: float, wall: tuple, roof: tuple) -> Faces:
    """A house with its ridge along x."""
    x, z, e, top = w / 2, d / 2, 0.5, high + rise
    ends = [[(s, high, -z), (s, high, z), (s, top, 0), (s, top, 0)] for s in (-x, x)]
    low, x = high - e * rise / z, x + e
    sides = [
        [(-x, low, s), (x, low, s), (x, top + 0.1, 0), (-x, top + 0.1, 0)] for s in (-z - e, z + e)
    ]
    return join(
        box(w, d, 0, high, wall), faces(ends, wall, (0, high, 0)), faces(sides, roof, (0, 0, 0))
    )


def panes(at: Iterable[tuple[float, float]], w: float, h: float, z: float, color: tuple) -> Faces:
    """Doors and windows on the side that looks to +z. at: middle and foot of each one."""
    return faces(
        [
            [(x - w / 2, y, z), (x + w / 2, y, z), (x + w / 2, y + h, z), (x - w / 2, y + h, z)]
            for x, y in at
        ],
        color,
        (0, 0, 0),
    )


def dome_hall() -> Faces:
    windows = [
        turned(panes([(0, 4)], 2.6, 5, 12.98, (52, 74, 110)), 45 * k, up=4) for k in range(8)
    ]
    return join(
        ring(8, 0, 11, 14, 14, (214, 176, 108)),
        *windows,
        ring(8, 10.9, 11, 14, 15, CREAM),
        ring(8, 11, 12.4, 15, 15, CREAM),
        ring(8, 12.4, 12.4, 15, 9, CREAM),
        ring(16, 12.4, 16, 9.8, 9.8, CREAM),
        dome(16, 16, 25, 9.8, (92, 150, 120)),
        ring(8, 25, 28, 1.5, 0, (212, 170, 70)),
        turned(gable(6, 9, 6, 2.4, CREAM, (92, 150, 120)), 90, 0, 14.5),
        panes([(0, 0)], 3.4, 4.8, 17.6, (44, 62, 120)),
    )


def lighthouse() -> Faces:
    white, red = (240, 236, 226), (186, 58, 46)
    return join(
        ring(16, 0, 9, 5, 4.4, white),
        panes([(0, 0)], 2.2, 3.6, 4.95, DARK),
        ring(16, 9, 16, 4.4, 3.9, red),
        ring(16, 16, 23, 3.9, 3.4, white),
        ring(16, 23, 24.2, 5, 5, STONE),
        ring(16, 24.2, 24.2, 5, 2.6, STONE),
        ring(12, 24.2, 28.4, 2.6, 2.6, (246, 214, 120)),
        ring(12, 28.4, 32, 3.4, 0, red),
    )


def market_hall() -> Faces:
    arches = panes([(x, 0) for x in range(-15, 16, 5)], 3, 4.6, 7.55, DARK)
    ends = panes([(x, 0) for x in (-4, 0, 4)], 2.6, 4.6, 18.05, DARK)
    return join(
        gable(36, 15, 7, 6, (232, 196, 96), (84, 104, 138)),
        arches,
        turned(arches, 180),
        turned(ends, 90),
        turned(ends, 270),
    )


def fountain() -> Faces:
    return join(
        ring(12, 0, 1.1, 3.4, 3.4, STONE),
        ring(12, 1.1, 1.1, 3.4, 2.8, STONE),
        ring(12, 0.9, 0.9, 2.8, 0, (96, 160, 176)),
        ring(8, 0.9, 3, 0.7, 0.4, STONE),
        ring(12, 3, 3.6, 0.5, 1.8, STONE),
        ring(12, 3.6, 3.6, 1.8, 0, (96, 160, 176)),
    )


def house(rng: np.random.Generator) -> Faces:
    w, d, high = rng.uniform(8.5, 10.5), rng.uniform(6.5, 7.6), rng.uniform(4.8, 7.2)
    front = panes([(x * w, high * 0.55) for x in (-0.3, 0, 0.3)], 1.1, 1.5, d / 2 + 0.05, DARK)
    door = panes([(w * 0.15, 0)], 1.3, 2.3, d / 2 + 0.05, DARK)
    side = panes([(x * d, high * 0.55) for x in (-0.22, 0.22)], 1, 1.4, w / 2 + 0.05, (96, 82, 70))
    body = gable(w, d, high, rng.uniform(2.6, 3.4), WALLS[rng.integers(4)], ROOFS[rng.integers(4)])
    return join(
        body, front, door, turned(side, 90, up=high * 0.55), turned(side, 270, up=high * 0.55)
    )


def tree(rng: np.random.Generator) -> Faces:
    r, color = rng.uniform(2.6, 3.6), GREENS[rng.integers(3)]
    return join(
        ring(6, 0, 3, 0.45, 0.35, DARK),
        ring(10, 2.2, 2.2 + r, 0.5 * r, r, color),
        dome(10, 2.2 + r, 2.2 + 2.2 * r, r, color),
    )


def fir(rng: np.random.Generator) -> Faces:
    r, high, color = rng.uniform(2.5, 3.2), rng.uniform(9, 12), FIRS[rng.integers(3)]
    skirts = [(0.12, 0.55, 1, 0.4), (0.4, 0.8, 0.74, 0.2), (0.66, 1, 0.5, 0)]
    return join(
        ring(5, 0, 2, 0.4, 0.3, DARK),
        *(ring(7, a * high, b * high, c * r, d * r, color) for a, b, c, d in skirts),
    )


def mountains() -> list[Thing]:
    return [
        Thing("mountain", at, 0, ring(9, 0, high, wide, 0, (150, 142, 132)))
        for at, high, wide in (((152, -160), 27, 30), ((101, -152), 19, 22))
    ]


def forest(rng: np.random.Generator) -> list[Thing]:
    edge = np.array(WOOD, np.float32)
    at = [(x + 2.8 * (n % 2), -242 + 5 * n) for n in range(40) for x in np.arange(-240, 12, 5.6)]
    at = [p for p in at if cv2.pointPolygonTest(edge, (float(p[0]), float(p[1])), False) > 0]
    near = rng.uniform(-0.9, 0.9, (len(at), 2)) + at
    return [Thing("fir", (float(x), float(z)), 0, fir(rng)) for x, z in near]


def boat() -> Faces:
    hull = faces(
        [[(-4.5, 0, s), (4.5, 0, s), (5.5, 1.6, s * 1.4), (-5, 1.6, s * 1.4)] for s in (-1.1, 1.1)]
        + [[(4.5, 0, -1.1), (4.5, 0, 1.1), (5.5, 1.6, 1.5), (5.5, 1.6, -1.5)]]
        + [[(-5, 1.5, -1.5), (5.5, 1.5, -1.5), (5.5, 1.5, 1.5), (-5, 1.5, 1.5)]],
        (128, 84, 52),
        (0, 0, 0),
    )
    cloth = [[(-3, 2.6, 0), (2, 2.6, 0), (0.4, 9, 0), (0.4, 9, 0)]]
    return join(hull, *(faces(cloth, CREAM, (0, 5, side)) for side in (-1, 1)))


def shore(x: float) -> float:
    return 50 + 7 * float(np.sin(x / 45))


def free(x: float, z: float) -> bool:
    """No house stands on the squares, in the lanes, in the park or in a landmark."""
    taken = (
        (-25, 25, -66, 24),
        (-102, -48, -8, 34),
        (52, 108, -62, -10),
        (74, 112, 20, 60),
        (-49, -41, -200, 60),
        (39, 47, -200, 60),
    )
    return z < shore(x) - 12 and not any(
        a - 5 < x < b + 5 and c - 4 < z < d + 4 for a, b, c, d in taken
    )


def town() -> list[Thing]:
    """The large things first, in the order of the plan."""
    rng = np.random.default_rng(7)
    out = [
        Thing(
            "landmark",
            (0, -42),
            0,
            dome_hall(),
            "Dome Hall",
            "eight-sided sand-colored hall with a green copper dome",
            "dome hall",
        ),
        Thing(
            "landmark",
            (94, 38),
            0,
            lighthouse(),
            "Old Lighthouse",
            "round white lighthouse with a red band and a yellow lantern",
            "lighthouse",
        ),
        Thing(
            "landmark",
            (-75, 13),
            12,
            market_hall(),
            "Market Hall",
            "long yellow hall with dark arches and a blue slate roof",
            "market hall",
        ),
        Thing(
            "small building",
            (0, 4),
            0,
            fountain(),
            "Fountain",
            "round stone fountain with a bowl",
            "fountain",
        ),
    ]
    for x, long in ((-18, 40), (30, 26)):
        out.append(
            Thing(
                "pier",
                (x, shore(x) + long / 2 - 3),
                0,
                box(4.5, long, 0, 1.3, (150, 112, 76)),
                look="wooden pier",
            )
        )
    out.append(
        Thing(
            "pier",
            (-78, shore(-78) + 16),
            0,
            box(7, 38, 0, 1.3, (142, 140, 134)),
            look="long mole of grey stone blocks with a wooden post",
        )
    )
    for x, z, turn in ((-42, 80, 20), (8, 86, 160), (56, 74, -15)):
        out.append(Thing("boat", (x, z), turn, boat(), look="small sailing boat"))
    for z in (-104, -88, -64, -48, -24, -8, 14, 30):
        for x in np.arange(-112, 113, 14.0):
            at = (float(x + rng.uniform(-1, 1)), float(z + rng.uniform(-0.8, 0.8)))
            turn = float(rng.choice([0, 0, 180, 90]) + rng.uniform(-4, 4))
            body = house(rng)
            if free(*at):
                out.append(Thing("house", at, turn, body))
    for x, z in rng.uniform((58, -56), (102, -16), (16, 2)):
        out.append(Thing("tree", (float(x), float(z)), 0, tree(rng)))
    out.append(Thing("wharf", (76, shore(76) + 3), 0, box(18, 16, 0, 1.3, (140, 104, 72))))
    return out + forest(rng) + mountains()


def world(t: Thing) -> np.ndarray:
    return turned(t.faces, t.turn, *t.at)[0]


def land() -> list[tuple[str, tuple, list]]:
    """What lies on the ground, the lowest first: kind of area, color, outline."""
    x = np.arange(-600.0, 601, 10)
    coast = [(float(v), shore(v)) for v in x]
    return [
        (
            "outside",
            (150, 168, 104),
            [(-700.0, -900.0), (700.0, -900.0), (700.0, 200.0), (-700.0, 200.0)],
        ),
        ("woods", (74, 98, 64), WOOD),
        (
            "ground",
            SAND,
            [(-128, 80), (-126, -80), (-90, -116), (90, -116), (126, -80), (128, 80)],
        ),
        ("green", (128, 156, 88), [(54, -60), (106, -60), (106, -12), (54, -12)]),
        ("water", (74, 142, 150), [*coast, (600.0, 220.0), (-600.0, 220.0)]),
    ]


def shade(q: np.ndarray) -> np.ndarray:
    """How bright the sun makes each face."""
    out = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    return 0.68 + 0.4 * np.maximum(0, out @ (SUN / np.linalg.norm(SUN)))


def grain(shape: tuple, rng: np.random.Generator) -> np.ndarray:
    """Large soft spots and small ones, like on painted paper."""
    h, w = shape
    spots = [
        cv2.resize(
            rng.normal(0, s, (h // k, w // k)).astype(np.float32),
            (w, h),
            interpolation=cv2.INTER_CUBIC,
        )
        for k, s in ((160, 0.035), (24, 0.03), (4, 0.03))
    ]
    return 1 + sum(spots)


def draw(things: list[Thing], areas: list) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The painting in its large size, the number of the thing (from 1) and the kind of area at each of its pixels."""
    w, h = SIZE[0] * BIG, SIZE[1] * BIG
    cam, rng = Camera(TILT, FOV, w, h, FAR), np.random.default_rng(3)
    picture, area, number = (
        np.zeros((h, w, 3), np.uint8),
        np.zeros((h, w), np.uint8),
        np.zeros((h, w), np.int32),
    )

    def flat(points: np.ndarray) -> np.ndarray:
        return np.round(cam.see(points)[..., :2]).astype(np.int32)

    for kind, color, line in areas:
        q = flat(np.array([(x, 0, z) for x, z in line], float))
        cv2.fillPoly(picture, [q], color, cv2.LINE_AA)
        cv2.fillPoly(area, [q], AREAS[kind][0])
    dark = np.zeros((h, w), np.uint8)
    for t in things:
        p = world(t).reshape(-1, 3)
        p = p - SUN * (p[:, 1:2] / SUN[1])
        cv2.fillConvexPoly(dark, cv2.convexHull(flat(p)), 255)
    soft = cv2.GaussianBlur(dark, (0, 0), 5)[..., None] / 255
    picture = (picture * (1 - 0.34 * soft)).astype(np.uint8)
    for i, t in sorted(enumerate(things, 1), key=lambda v: v[1].at[1]):
        q = world(t)
        out = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
        seen = (out * (cam.at - q.mean(1))).sum(1) > 0
        color = np.clip(t.faces[1] * shade(q)[:, None], 0, 255)
        for corners, c in zip(flat(q[seen]), color[seen], strict=True):
            cv2.fillPoly(picture, [corners], c.tolist(), cv2.LINE_AA)
            cv2.fillPoly(number, [corners], i)
            if t.kind in AREA:
                cv2.fillPoly(area, [corners], AREAS[AREA[t.kind]][0])
    return np.clip(picture * grain((h, w), rng)[..., None], 0, 255).astype(np.uint8), number, area


def model(t: Thing, turn: float) -> bytes:
    """The thing as a service sends it: turned by chance, about one unit long, in small triangles, with one picture for its colors."""
    q = turned(t.faces, turn)[0]
    long = float((q.reshape(-1, 3).max(0) - q.reshape(-1, 3).min(0)).max())
    colors, which = np.unique(t.faces[1], axis=0, return_inverse=True)
    corners, ways, spots = [], [], []
    for c, k in zip(q / long, which.ravel(), strict=True):
        u, v = (
            max(1, int(np.ceil(np.linalg.norm(c[a] - c[b], axis=1).max() * 45)))
            for a, b in (([1, 2], [0, 3]), ([3, 2], [0, 1]))
        )
        s, r = np.meshgrid(np.arange(u + 1) / u, np.arange(v + 1) / v, indexing="ij")
        grid = sum(
            f[..., None] * p
            for f, p in zip(((1 - s) * (1 - r), s * (1 - r), s * r, (1 - s) * r), c, strict=True)
        )
        tiles = np.stack([grid[:-1, :-1], grid[1:, :-1], grid[1:, 1:], grid[:-1, 1:]], 2)
        out = np.cross(c[2] - c[0], c[3] - c[1])
        corners.append(tiles.reshape(-1, 3))
        ways.append(np.tile(out / np.linalg.norm(out), (u * v * 4, 1)))
        spots.append(np.tile((k % 8 + 0.5, k // 8 + 0.5), (u * v * 4, 1)) / 8)
    p = np.concatenate(corners)
    first = np.arange(0, len(p), 4)[:, None]
    table = np.zeros((8, 8, 3), np.uint8)
    table[np.arange(len(colors)) // 8, np.arange(len(colors)) % 8] = colors
    body = {
        "P": p,
        "N": np.concatenate(ways),
        "T": np.concatenate(spots),
        "X": np.add(first, [[0, 1, 2, 0, 2, 3]]).ravel(),
    }
    return glb(body, coded(np.kron(table, np.ones((32, 32, 1), np.uint8)), ".jpg"))


def coded(picture: np.ndarray, kind: str = ".png") -> bytes:
    return cv2.imencode(kind, picture[..., ::-1] if picture.ndim == 3 else picture)[1].tobytes()


def answer(folder: Path, name: str, body: dict, files: dict[str, bytes]) -> None:
    out = folder / "orders" / name
    out.mkdir(parents=True, exist_ok=True)
    (out / "answer.json").write_text(json.dumps(body))
    for file, data in files.items():
        (out / file).write_bytes(data)
    (folder / "orders" / f"{name}.done").write_text('{"cost": "0"}')


def outlines(folder: Path, name: str, number: np.ndarray, which: Iterable[int]) -> None:
    """The answer of the mask service: one black and white picture for each thing that can be seen, at most as many as we ask for."""
    size = np.bincount(number.ravel(), minlength=1)
    seen = [i for i in which if i < len(size) and size[i] > 60]
    seen = sorted(sorted(seen, key=lambda i: -size[i])[:MASKS])
    files = {f"{i}.png": coded((number == i).astype(np.uint8) * 255) for i in seen}
    body = {"masks": [{"file_name": f} for f in files], "scores": [0.9] * len(files)}
    answer(folder, name, body, files)


def box_of(number: np.ndarray, i: int) -> list[int]:
    """left, top, right, bottom in thousandths of the picture"""
    y, x = np.nonzero(number == i)
    h, w = number.shape
    return [
        round(1000 * v) for v in (x.min() / w, y.min() / h, (x.max() + 1) / w, (y.max() + 1) / h)
    ]


def plan(things: list[Thing], number: np.ndarray) -> dict:
    listed = [
        {
            "kind": t.kind,
            "name": t.name,
            "look": t.look,
            "like": t.like,
            "style": "none",
            "front": "down",
            "call": "Sand Quay" if t.kind == "square" else "",
            "box": box_of(number, i),
        }
        for i, t in enumerate(things, 1)
        if t.kind not in ("house", "tree", "fir", "mountain", "wharf")
    ]
    size = np.bincount(number.ravel())

    def largest(kind: str) -> list[int]:
        found = [i for i, t in enumerate(things, 1) if t.kind == kind and i < len(size) and size[i]]
        return sorted(found, key=lambda i: -size[i])

    houses, trees = largest("house"), largest("fir") or largest("tree")
    return {
        "things": listed,
        "circles": [],
        "houses": [box_of(number, i) for i in houses[:: max(1, len(houses) // 10)][:10]],
        "trees": [box_of(number, i) for i in trees[:6]],
        "mountains": [box_of(number, i) for i, t in enumerate(things, 1) if t.kind == "mountain"],
        "place": {
            "title": "Small Harbor",
            "intro": "A small harbor town with a white lighthouse waits for the next ship.",
            "wall": "none",
            "water": "blue-green sea",
            "house_walls": "cream plaster",
            "house_roofs": "red clay tiles",
            "streets": "pale sand-colored paving",
            "view": "at an angle",
            "drawn": "painting",
            "wall_kind": "none",
            "wall_top": "none",
            "water_kind": "sea",
            "style": "harbor",
            "floors": 2,
            "roof_shape": "pitched",
            "street_ground": "stone",
            "outside": "fields",
            "inside": [0, 0, 1000, 1000],
            "tree_shape": "round" if largest("tree") else "none",
            "forest_shape": "pointed" if largest("fir") else "none",
            "sun_from": "left",
            "hour": 13,
        },
        "names": {
            "first": ["Anka", "Bero", "Cilla", "Dag", "Elin", "Finn", "Gita", "Hauk"],
            "last": ["Reed", "Sandby", "Tarn", "Holm", "Kvist", "Strand"],
            "streets": ["Harbor Street", "Net Lane", "Salt Lane", "Tar Lane"],
            "trades": [
                {"name": n, "like": k}
                for n, k in (
                    ("net mender", "tailor"),
                    ("fish smoker", "butcher"),
                    ("tar boiler", "chandler"),
                    ("ship's baker", "baker"),
                    ("sail maker", "tailor"),
                )
            ],
            "talk": [
                "The tide is late today.",
                "Salt gets into everything here, also into the bread.",
                "Nobody whistles on the long pier. You will see why.",
            ],
        },
    }


def printed(picture: np.ndarray, number: np.ndarray, area: np.ndarray, share: float) -> tuple:
    """Turns the painting into a printed map: a paper frame of this share of its size, and a compass on the sea. Returns the boxes of the place and of the compass."""
    h, w = area.shape
    x, y, r = round(share * w), round(share * h), round(0.06 * h)
    paper, middle = np.ones((h, w), np.uint8), (w - x - 2 * r, h - y - round(1.5 * r))
    paper[y : h - y, x : w - x] = 0
    cv2.circle(paper, middle, r, 1, -1)
    m = paper > 0
    picture[m], number[m], area[m] = PAPER, 0, AREAS["outside"][0]
    compass = np.add(np.tile(middle, 2), (-r, -r, r, r)) / np.tile((w, h), 2)
    boxes = ([share, share, 1 - share, 1 - share], compass)
    return tuple([round(1000 * float(v)) for v in b] for b in boxes)


def write(
    folder: Path, things: list[Thing] | None = None, areas: list | None = None, paper: float = 0
) -> None:
    """city.png and an answer for each order that the steps will ask for. paper: the share of a paper frame around the painting."""
    things = things or town()
    picture, number, area = draw(things, areas or land())
    inside, compass = printed(picture, number, area, paper) if paper else (None, None)
    small = cv2.resize(picture, SIZE, interpolation=cv2.INTER_AREA)
    (folder / "city.png").write_bytes(coded(small))
    answer(folder, "big", {}, {"big.png": coded(picture)})
    text = plan(things, number)
    if inside:
        text["place"]["inside"] = inside
        look = {"name": "", "look": "round compass", "like": "none", "style": "none"}
        more = {"front": "unclear", "call": "", "box": compass}
        text["things"].append({"kind": "lettering", **look, **more})
    parts = {
        f"parts-{i}": {"parts": [dict(zip(PART, p, strict=True)) for p in got]}
        for i, got in SAID.items()
    }
    for name, said in {"look": {"kind": "landscape"}, "plan": text, **parts}.items():
        (folder / "orders" / f"{name}.txt").write_text(json.dumps(said))
        (folder / "orders" / f"{name}.done").write_text('{"cost": "0"}')
    code = np.zeros((10, 3), np.uint8)
    for n, color, *_ in AREAS.values():
        code[n] = [int(color[i : i + 2], 16) for i in (1, 3, 5)]
    answer(folder, "areas", {}, {"areas.png": coded(code[area[::2, ::2]])})

    def of(*kinds: str) -> list[int]:
        return [i for i, t in enumerate(things, 1) if t.kind in kinds]

    half = number[::2, ::2]
    outlines(folder, "boxes", half, of("landmark", "small building"))
    outlines(folder, "harbor", half, of("pier", "boat"))
    h, w = number.shape
    for kind, which, n in (
        ("house", of("house"), across(text, SIZE[0])),
        ("tree", of("tree", "fir"), 3),
    ):
        for i, (x0, y0, x1, y1) in enumerate(pieces(w, h, n)):
            size = (SIDE, round(SIDE * (y1 - y0) / (x1 - x0)))
            part = number[y0:y1, x0:x1].astype(np.float32)
            part = cv2.resize(part, size, interpolation=cv2.INTER_NEAREST).astype(int)
            outlines(folder, f"{kind}-{i}", part, which)
    for i in of("landmark", "small building"):
        for service, turn in (("sam", 40.0 * i), ("tripo", -65.0 * i)):
            if service == "sam" or i == 1:
                file = {"model.glb": model(things[i - 1], turn)}
                answer(folder, f"3d-{service}-{i - 1}", {}, file)
