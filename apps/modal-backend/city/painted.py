"""A painted place that the tools have read, for any painting: camera, map of areas, outlines of single things, 3D landmarks, and the ground from above.

Reads job.json, camera.json, plan.json, things.json, marks.json, the map of areas and the painting without its letters.
The ground is a grid of small squares: top() asks for each square which pixel of the painting shows it.
"""

import hashlib
import json
import math
from collections.abc import Sequence
from functools import cached_property
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union
from skimage import measure

from city.areas import AREAS, classes
from city.fit import Camera, load, place
from city.masks import K
from city.orders import result

CELL = 0.5  # metres of one square of the ground grid
NUMBER = {n: v[0] for n, v in AREAS.items()}
OUTSIDE = {
    "fields": "The fields",
    "sea": "The open sea",
    "forest": "The forest",
    "desert": "The desert",
    "bare paper": "The plains",
    "clouds": "The clouds",
}


def parts(shape: Any) -> list:
    """The polygons of a shape, largest first."""
    if shape.is_empty:
        return []
    got = getattr(shape, "geoms", [shape])
    return sorted(
        (p for p in got if p.geom_type == "Polygon" and p.area > 0), key=lambda p: -p.area
    )


def join(shapes: list) -> Any:
    return unary_union([s for s in shapes if not s.is_empty]) if shapes else MultiPolygon()


def raster(shape: Any, zero: Any, size: tuple, cell: float) -> np.ndarray:
    """The squares of a grid that lie in these polygons. zero: the corner of the first square."""
    im = Image.new("1", size[::-1])
    d = ImageDraw.Draw(im)

    def at(ring):
        return [tuple(q) for q in (np.array(ring.coords)[:, :2] - zero) / cell - 0.5]

    for p in parts(shape):
        d.polygon(at(p.exterior), fill=1)
        for hole in p.interiors:
            d.polygon(at(hole), fill=0)
    return np.asarray(im)


def called(name: str, own: str, most: int = 40) -> str:
    """The name of the whole place. The app may send the whole sentence that a person typed: the picture then has a better one."""
    best = name if name and len(name) <= most else own or name or "This place"
    return best[0].upper() + best[1:]


def title(look: str) -> str:
    """A name for a thing that has none in the painting: the first words of its look."""
    small = {"with", "beside", "at", "on", "in", "of", "and", "under", "behind", "for"}
    words = []
    for w in look.replace(",", " ").split():
        if w.lower() in small or len(words) == 4:
            break
        words.append(w.capitalize())
    return " ".join(words) or "Landmark"


def blind(label: np.ndarray, inner: Sequence[float], printed: Sequence[Sequence[float]]) -> Any:
    """Work pixels that show no place: the paper around the painted land, and what is printed over it (legend, compass). inner, printed: boxes in work pixels."""
    h, w = label.shape

    def cut(b):
        x0, y0, x1, y1 = (round(float(v)) for v in b)
        return slice(max(0, y0), min(h, y1)), slice(max(0, x0), min(w, x1))

    m = np.ones((h, w), bool)
    m[cut(inner)] = False
    for b in printed:
        # a box of half the picture is a frame, and not a legend
        if (b[2] - b[0]) * (b[3] - b[1]) < 0.25 * h * w:
            m[cut(b)] |= label[cut(b)] == NUMBER["outside"]
    # the pixels at its edge have the color of the paper and of the land
    return nd.distance_transform_edt(~m) <= max(2, 0.004 * w) if m.any() else m


def outline(folder: Path, i: int, box: Sequence[int], shape: tuple[int, int]) -> np.ndarray:
    """Work pixels of one thing that was cut out. shape: of the whole painting."""
    m, (x0, y0, x1, y1) = np.zeros(shape, bool), box
    alpha = Image.open(folder / "cut" / f"{i}.png").getchannel("A")
    m[y0:y1, x0:x1] = np.asarray(alpha.resize((x1 - x0, y1 - y0), Image.Resampling.BOX)) > 127
    return m


class City:
    """One painted place with its camera, masks and ground grid."""

    def __init__(self, folder: Path | str):
        self.dir = Path(folder).resolve()

        def read(n):
            return json.loads((self.dir / n).read_text())

        job, self.plan, marks = read("job.json"), read("plan.json"), read("marks.json")
        parts = read("apart.json") if (self.dir / "apart.json").exists() else {}
        self.place = self.plan["place"]
        self.flat = self.place.get("roof_shape") == "flat"
        self.places = job.get("places") or [] if (self.dir / "map.png").exists() else []
        self.name = called(job.get("name", ""), self.place["title"])
        self.outside = job.get("outside") or OUTSIDE[self.place["outside"]]
        self.seed = (
            job.get("seed") or hashlib.sha256((self.dir / "city.png").read_bytes()).hexdigest()[:16]
        )
        self.lines = {
            **read("things.json"),
            **(read("harbor.json") if (self.dir / "harbor.json").exists() else {}),
        }
        camera = read("camera.json")["camera"]
        self.cam = Camera(**camera)
        self.w, self.h = camera["width"], camera["height"]
        self.size = (self.w * K, self.h * K)
        clean = self.dir / "clean-4x.png"
        self.big = Image.open(clean if clean.exists() else self.dir / "city.png").convert("RGB")
        self.art = np.asarray(self.big.resize((self.w, self.h), Image.Resampling.BOX))
        self.label = classes(result(self.dir, "areas", "*.png"), self.size)
        self.inner = self.inside()
        self.blind = blind(
            self.label,
            [v * K for v in self.inner],
            [[v * K for v in t["box"]] for t in self.things("lettering")],
        )
        self.art, self.label = (
            a[tuple(nd.distance_transform_edt(m, return_distances=False, return_indices=True))]
            for a, m in ((self.art, self.blind[::K, ::K]), (self.label, self.blind))
        )  # the place goes on there as it is beside it
        marks = [{**m, **parts.get(str(m["i"]), {})} for m in marks]
        self.data = {"camera": camera, "landmarks": [self.mark(m) for m in marks]}
        self.frame([-10, -10, 10, 10])

    def frame(self, box: Sequence[float]) -> None:
        """The part of the ground that the grids show: x0, z0, x1, z1 in metres."""
        x0, z0, x1, z1 = (float(v) for v in box)
        self.zero = np.array([x0, z0])
        self.shape = (round((z1 - z0) / CELL), round((x1 - x0) / CELL))
        self.gx, self.gz = np.meshgrid(
            (np.arange(self.shape[1]) + 0.5) * CELL + x0,
            (np.arange(self.shape[0]) + 0.5) * CELL + z0,
        )
        self.lift(np.zeros(self.shape))

    def lift(self, rise: np.ndarray) -> None:
        """The ground is not flat: meters above the flat ground for each square."""
        self.rise = rise
        self._at: dict = {}

    # ---- plan of the vision model
    def things(self, kind: str) -> list[dict]:
        """All things of one kind: look, box in pixels of the painting."""
        s = np.array([self.w, self.h, self.w, self.h]) / 1000
        return [
            {**t, "box": (np.array(t["box"]) * s).tolist()}
            for t in self.plan["things"]
            if t["kind"] == kind
        ]

    def inside(self) -> list[float]:
        """The part of the painting that shows the place, without a painted frame: left, top, right, bottom in pixels."""
        b = np.clip(self.place.get("inside") or [0, 0, 1000, 1000], 0, 1000)
        if min(b[2] - b[0], b[3] - b[1]) < 500:  # nobody paints a frame that wide
            b = np.array([0, 0, 1000, 1000])
        return (b / 1000 * [self.w, self.h, self.w, self.h]).tolist()

    def numbers(self, *kinds: str) -> list[int]:
        return [i for i, t in enumerate(self.plan["things"]) if t["kind"] in kinds]

    def mark(self, m: dict) -> dict:
        t = self.plan["things"][m["i"]]
        return {
            "key": f"m{m['i']}",
            "i": m["i"],
            "name": t["name"] or title(t["look"]),
            "look": t["look"],
            "kind": t["kind"],
            "model": m["model"],
            "q": list(m["q"]),
            "kit": m.get("kit"),  # its parts, if the page builds it itself (apart.py)
        }

    # ---- what belongs to which area of the painting
    def area(self, *names: str) -> np.ndarray:
        """Work pixels of these kinds of area."""
        return np.isin(self.label, [NUMBER[n] for n in names])

    def mask(self, *names: str) -> np.ndarray:
        """The same, but "boats" are only the real ships and piers."""
        m = self.area(*(n for n in names if n != "boats"))
        return m | self.ships if "boats" in names else m

    def outline(self, i: int) -> np.ndarray | None:
        """Work pixels of one thing of the plan, or nothing."""
        o = self.lines.get(str(i))
        return outline(self.dir, i, o["box"], self.size[::-1]) if o else None

    @cached_property
    def bodies(self) -> np.ndarray:
        """Work pixels of all things that have their own 3D model."""
        return np.any(
            [self.outline(m["i"]) for m in self.data["landmarks"]]
            or [np.zeros(self.size[::-1], bool)],
            0,
        )

    @cached_property
    def ships(self) -> np.ndarray:
        """Work pixels of boats and piers: pieces of some size that touch the water, not dirt at the edge of the paper."""
        n, k = nd.label(nd.binary_opening(self.area("boats"), iterations=2))
        size, near = np.bincount(n.ravel()), nd.binary_dilation(self.area("water"), iterations=6)
        keep = [i for i in range(1, k + 1) if size[i] > 150]
        keep = [
            i
            for i, b in enumerate(nd.find_objects(n), 1)
            if i in keep
            and near[b][n[b] == i].any()
            and b[1].start > 0.02 * self.size[0]
            and b[0].stop < 0.985 * self.size[1]
        ]
        return np.isin(n, keep)

    @cached_property
    def bridge_masks(self) -> list[dict]:
        """One mask for each bridge: its area inside its box, without the statues on it."""
        out = []
        s = np.array([*self.size, *self.size]) / 1000
        for i in self.numbers("bridge"):
            x0, y0, x1, y1 = (int(v) for v in np.array(self.plan["things"][i]["box"]) * s)
            m = np.zeros(self.size[::-1], bool)
            m[y0:y1, x0:x1] = (self.area("bridge") & ~self.bodies)[y0:y1, x0:x1]
            n, k = nd.label(nd.binary_closing(m, iterations=2))
            if k:
                m = n == 1 + np.bincount(n.ravel())[1:].argmax()
                ys, xs = np.flatnonzero(m.any(1)), np.flatnonzero(m.any(0))
                b = (int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1)
                out.append({"i": i, "box": b, "m": m[b[1] : b[3], b[0] : b[2]], "score": 1.0})
        return out

    # ---- ground
    def pixels(self, up: float = 0.0) -> tuple:
        """Work pixel that shows each square of the ground, when the ground lies "up" metres higher."""
        if up not in self._at:
            s = self.cam.see(np.stack([self.gx, self.rise + up, self.gz], -1)) * K
            u, v = s[..., 0].astype(int), s[..., 1].astype(int)
            ok = (u >= 0) & (v >= 0) & (u < self.size[0]) & (v < self.size[1])
            self._at[up] = np.where(ok, u, 0), np.where(ok, v, 0), ok
        return self._at[up]

    def top(self, picture: np.ndarray, up: float = 0.0) -> np.ndarray:
        """A picture in work pixels, seen from above."""
        u, v, ok = self.pixels(up)
        got = picture[v, u]
        got[~ok] = 0
        return got

    def cell(self, x: float, z: float) -> tuple[int, int]:
        return int((z - self.zero[1]) / CELL), int((x - self.zero[0]) / CELL)

    def height(self, p: np.ndarray) -> np.ndarray:
        """Meters of the ground at these places (x, y, z), 0 outside the grid."""
        i, j = (((p[..., k] - self.zero[n]) / CELL).astype(int) for k, n in ((2, 1), (0, 0)))
        ok = (i >= 0) & (j >= 0) & (i < self.shape[0]) & (j < self.shape[1])
        return np.where(ok, self.rise[np.where(ok, i, 0), np.where(ok, j, 0)], 0.0)

    def foot(self, u: np.ndarray, v: np.ndarray) -> np.ndarray:
        """The places on the ground (x, y, z) that these pixels of the painting show, also on a mountain."""
        p = self.cam.ground(u, v)
        most = float(self.rise.max())
        for up in np.linspace(0, most, min(48, math.ceil(most)) + 1)[1:]:
            q = self.cam.ground(u, v, up)
            on = self.height(q) >= up  # the last one is the nearest one to the painter
            p[on] = q[on]
        return p

    def shapes(
        self, grid: np.ndarray, smooth: float = 1.0, least: float = 12.0, simple: float = 0.4
    ) -> Any:
        """A grid of the ground -> polygons in metres, with holes."""
        g = nd.gaussian_filter(np.pad(grid.astype(float), 2), smooth / CELL)
        rings = [r for r in measure.find_contours(g, 0.5) if len(r) > 3]
        solid = [Polygon((r[:, ::-1] - 1.5) * CELL + self.zero).buffer(0) for r in rings]
        out = Polygon()
        for p in sorted((p for p in solid if p.area > least), key=lambda p: -p.area):
            out = out.symmetric_difference(p)  # a ring in a ring is a hole
        return out.buffer(0).simplify(simple).buffer(0)

    def grid(self, shape: Any, grow: float = 0.0) -> np.ndarray:
        """Polygons in metres -> grid of the ground."""
        return raster(shape.buffer(grow) if grow else shape, self.zero, self.shape, CELL)

    # ---- landmarks
    def landmarks(self) -> list[dict]:
        """Name, model file and place (x, z, turn in degrees, size, height factor, foot) of each 3D landmark. One with a "kit" is built by the page, and its model only tells the floors."""
        return self.data["landmarks"]

    def points(self, mark: dict) -> np.ndarray:
        """Corner points and triangle middles of a landmark at its place."""
        v, f, _ = load(mark["model"])
        p = place(v, mark["q"])
        return np.concatenate([p, p[f].mean(1)])

    def shown(self, mark: dict) -> np.ndarray:
        """Work pixels that show this landmark."""
        s = (self.cam.see(self.points(mark))[:, :2] * K).astype(int)
        ok = (s >= 0).all(1) & (s[:, 0] < self.size[0]) & (s[:, 1] < self.size[1])
        m = np.zeros(self.size[::-1], bool)
        m[s[ok, 1], s[ok, 0]] = True
        return nd.binary_closing(m, iterations=3)

    def shadow(self) -> tuple[np.ndarray, np.ndarray]:
        """Work pixels that show a landmark, and squares of the ground where one stands (up to 2.5 m high)."""
        seen, foot = np.zeros(self.size[::-1], bool), np.zeros(self.shape, bool)
        for mark in self.landmarks():
            p = self.points(mark)
            seen |= self.shown(mark)
            low = p[p[:, 1] < mark["q"][5] + 2.5]
            i, j = (
                ((low[:, 2] - self.zero[1]) / CELL).astype(int),
                ((low[:, 0] - self.zero[0]) / CELL).astype(int),
            )
            g = np.zeros_like(foot)
            g[np.clip(i, 0, self.shape[0] - 1), np.clip(j, 0, self.shape[1] - 1)] = True
            foot |= nd.binary_fill_holes(nd.binary_closing(g, iterations=3))
        return seen, foot
