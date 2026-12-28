"""The built city -> its files for the page: city.json (all shapes in metres), the raw grids of the ground, and painting.jpg."""

import gzip
import json
import math
import shutil
from collections.abc import Sequence
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from shapely.geometry import LineString

from city import hills, houses, view, woods
from city.areas import AREAS
from city.finder import pen
from city.ground import ground_picture
from city.masks import K
from city.materials import CRAG, FLAGS, LEAVES, MEADOW, PLASTER, bright, hexa, linear
from city.painted import CELL, join, parts, raster
from city.wanted import wanted
from city.ways import streets

GROUND, SEABED, SUNK = (
    0.15,
    -4.2,
    2.0,
)  # metres, as the page has them: the streets, the bottom of the sea, and how deep an islet stands in the water


WALLS = (
    "timber beam",
    "stone",
    "brick",
    "plank board",
    "plaster stucco lime mud adobe",
)  # the page knows each material by its place in this list


def walls_of(style: dict, words: str) -> dict:
    """The walls that the plan names, in the mixture that is usual for a district. The others are rare."""
    named = np.array([any(k in words.lower() for k in n.split()) for n in WALLS])
    share = np.array([*style["walls"], 0, 0][:5], float)
    if named.any():
        share = np.where(named, np.maximum(share, 0.25), 0)
        share = np.where(named, share / share.sum(), 0.01)
    upper = style["upper"] if named[0] or not named.any() else 0  # an upper floor of timber
    return {**style, "walls": (share / share.sum()).round(3).tolist(), "upper": upper}


def of_mud(look: dict) -> dict:
    """A house with a flat roof in a hot, dry land: no beams and no burnt bricks, and its windows have a grid of thin bars but no glass."""
    timber, stone, brick, planks, plaster = [*look["walls"], 0][:5]
    walls = [0, stone, 0, planks, round(timber + brick + plaster, 3)]
    return {**look, "walls": walls, "upper": 0, "glass": 0, "ivy": 0, "frame": "wood"}


def planted(trees: list) -> list:
    """Trees as the page reads them: decimeters, percent, and the kind if it is known."""
    return [
        [round(x * 10), round(z * 10), round(s * 100), *([] if kind is None else [kind])]
        for x, z, s, kind in trees
    ]


def _raw(path: Path, numbers) -> None:
    """A browser may change the pixels of a picture that a page reads, so the page gets the raw numbers."""
    path.write_bytes(gzip.compress(np.asarray(numbers).tobytes(), 9, mtime=0))


class Export:
    """What Build needs to write its result. Each method reads what the steps of Build made."""

    # ---- 8. the files
    def scene(self) -> tuple[dict, str]:
        w, place = self.w, self.w.place

        def color(kind, **none):
            return bright(w.art[w.label[::K, ::K] == AREAS[kind][0]], **none)

        edge = np.concatenate(
            [
                w.art[: w.h // 12].reshape(-1, 3),
                w.art[: w.h // 3, : w.w // 10].reshape(-1, 3),
                w.art[: w.h // 3, -w.w // 10 :].reshape(-1, 3),
            ]
        )
        far = bright(edge, 0.3)
        scene = {
            "hour": place["hour"],
            "water": hexa(color("water", none=(96, 132, 138))),
            "scum": 0.4 if place["water_kind"] == "river" else 0,
            "damp": 0.3,
            "haze": 1.0,
            "mist": hexa(far),
            "fields": 30,
            "dry": int(place["outside"] == "desert"),
        }
        a, b = self.two(("water",))
        if np.abs(a - b).mean() > 9:
            scene |= {"water": hexa(a), "streaks": hexa(b)}
        if self.shore():
            scene |= {"beach": 1, "damp": 0.1}
        self.cobbled = int(self.sand.sum() <= 0.5 * (self.gin & ~self.green & ~self.lawns).sum())
        if not self.cobbled:
            scene |= {"cobbles": 0}
        if place["outside"] == "sea":
            del scene["mist"]
        if pen(place):  # the page draws the city with a pen too
            c = w.art[np.isin(w.label[::K, ::K], (1, 3, 4, 5))].astype(float)
            g = c.sum(1)
            scene |= {
                "ink": {
                    "paper": hexa(np.median(c[g > np.quantile(g, 0.7)], 0)),
                    "pen": hexa(np.median(c[g < np.quantile(g, 0.04)], 0)),
                    "wash": 0.72,
                    "lift": 0.65,
                },
                "damp": 0,
                "scum": 0,
                "haze": 0.3,
                "sky": {"amb": "#f4e4cb"},
                "soft": 2.4,
            }  # on paper the shade has no color of its own
            scene.pop("mist", None)
        return scene, hexa(color("wall"))

    def shore(self) -> bool:
        """Does the land go down to the water without a wall? Then the ground at the water is outside the town, or it is sand."""
        near = nd.binary_dilation(self.wet, iterations=round(6 / CELL)) & self.gin & ~self.wet
        return (
            self.w.place["water_kind"] not in ("river", "none")
            and (near & self.sand & self.out).sum() > 0.4 * near.sum()
        )

    def two(self, names: Sequence[str]) -> tuple:
        """The two colors of an area of the painting: the one that lies more at its edge first. Without the thin lines of a pen, and not from far away, where the air is painted too."""
        w = self.w
        m = (w.area(*names) & ~w.blind)[::K, ::K]
        y, x = np.nonzero(m)
        far = np.linalg.norm(w.cam.ground(x, y) - w.cam.at, axis=-1)
        m[y, x] = far < 1.5 * (far.min() if len(far) else 0)
        m &= ~nd.binary_dilation(w.mask("bridge", "boats")[::K, ::K], iterations=4)
        deep = nd.distance_transform_edt(m)
        c = np.dstack(
            [
                nd.gaussian_filter(nd.grey_closing(w.art[..., i], 5).astype(float), 1.5)
                for i in range(3)
            ]
        )[deep > 2]
        far = deep[deep > 2]
        if len(c) < 200:
            return (bright(c),) * 2
        way = np.linalg.eigh(np.cov(c.T))[1][:, -1]
        s = (c - c.mean(0)) @ way
        a, b = s <= np.quantile(s, 0.4), s >= np.quantile(s, 0.6)
        first, second = np.median(c[a], 0), np.median(c[b], 0)
        return (first, second) if far[a].mean() <= far[b].mean() else (second, first)

    def tops(self) -> dict:
        """The usual color of the pointed roofs of the wall towers."""
        w, got = self.w, []
        for t in w.things("wall tower"):
            if {"pointed", "conical"} & set(t["look"].lower().replace("-", " ").split()):
                x0, y0, x1, y1 = np.array(t["box"]) * w.big.width / w.w
                got.append(
                    bright(
                        np.asarray(
                            w.big.crop(
                                [
                                    int(v)
                                    for v in (
                                        x0 + (x1 - x0) * 0.3,
                                        y0 + (y1 - y0) * 0.08,
                                        x1 - (x1 - x0) * 0.3,
                                        y0 + (y1 - y0) * 0.3,
                                    )
                                ]
                            )
                        ),
                        0.5,
                    )
                )
        return {"tops": hexa(np.median(got, 0))} if got else {}

    def files(self, out: Path | str) -> dict:
        w = self.w
        out = Path(out)
        out.mkdir(parents=True, exist_ok=True)
        x0, z0, x1, z1 = self.land.bounds
        frame = [
            math.floor(x0 - 30),
            math.floor(z0 - 30),
            math.ceil(x1 - x0 + 60),
            math.ceil(z1 - z0 + 60),
        ]
        self.paved = (
            w.grid(join([LineString(e[3]).buffer(min(e[2], 6) / 2) for e in self.edges]))
            & self.gin
            & ~self.out
        )
        near = tuple(
            nd.distance_transform_edt(~self.gin, return_distances=False, return_indices=True)
        )  # the ground below a wall is like the ground beside it
        self.lawn = (self.green & ~self.paved)[near]
        wild = self.lawns[near]
        stone = ~self.lawn & ~wild & (~self.sand | self.paved)[near]
        flags = w.grid(join([s["shape"] for s in self.squares])) & stone
        ground, large = ground_picture(
            w,
            frame,
            stone & ~self.wet,
            self.wet & ~self.isles,
            self.lawn | wild,
            flags | wild,
            4.0 * nd.binary_dilation(self.brook, iterations=3),
        )
        _raw(out / "ground.bin", ground)
        if (flags | wild).any():
            _raw(out / "flags.bin", large)
        self.tinted = self.tint(
            frame,
            [
                k & self.seen_ground & self.gin
                for k in (
                    *(
                        k & ~self.crag
                        for k in (
                            stone & ~flags,
                            flags & ~wild,
                            self.lawn,
                            wild,
                            ~stone & ~self.lawn & ~wild,
                        )
                    ),
                    self.crag,
                )
            ],
            out / "tint.bin",
        )
        self.stone, tenth = stone, np.round(self.floors() * 10).astype(int).clip(0, 32000)
        _raw(
            out / "relief.bin",
            np.dstack([tenth & 255, np.where(self.shut, 255, tenth >> 8), 64 * self.wild]).astype(
                np.uint8
            ),
        )

        def r1(pts):
            return [[round(float(x), 1), round(float(y), 1)] for x, y in pts]

        scene, walls = self.scene()
        c, usual = w.data["camera"], self.usual()

        def calm(v, part):
            u = usual.get(part, usual[None])
            return v and [int(k) for k in (u * (np.maximum(v, 1) / u) ** 0.7).round()]

        def line(r):
            return [
                round(r["x"] * 10),
                round(r["z"] * 10),
                round(r["a"] * 1000),
                round(r["front"] * 100),
                round(r["deep"] * 100),
                r["floors"],
                r["part"],
                0,
                r["ridge"],
                round(r["eave"] * 100),
                round(r["rise"] * 100),
                calm(r["roof"], r["part"]),
                r["wall"],
            ]

        looks = {"round": 1, "pointed": 2, "conical": 2}
        kinds = [
            max([looks.get(k, 0) for k in t["look"].lower().replace("-", " ").split()] + [0])
            for t in w.things("wall tower")
        ]
        at = np.array(
            [
                w.cam.ground(np.array([(t["box"][0] + t["box"][2]) / 2]), np.array([t["box"][3]]))[
                    0
                ][[0, 2]]
                for t in w.things("wall tower")
            ]
        )

        def kind(q):
            return kinds[int(np.hypot(*(at - q[:2]).T).argmin())]

        styles = json.loads(Path(__file__).with_name("styles.json").read_text())

        def style(n, flat=w.flat, words=w.place["house_walls"]):
            look = walls_of({**styles["plain"], **styles.get(n, styles["old town"])}, words)
            if not flat:
                return look
            return (of_mud(look) if scene["dry"] else look) | {"pitch": [0, 0], "flat": True}

        names = w.plan.get("names", {})

        data = {
            "name": w.name,
            "intro": w.place["intro"],
            "outside": w.outside,
            "start": self.start,
            "ground": frame,
            "hills": [],
            "districts": [
                {
                    "name": p["name"],
                    "look": {**style(p["look"], *p.get("own", ())), "bright": 0, "thatch": 0},
                }
                for p in self.parts
            ],
            "country": style("country"),
            "colors": {"walls": walls, **self.tops()},
            "scene": scene,
            "life": {"names": {k: names[k] for k in ("first", "last")}}
            if min(len(names.get(k, [])) for k in ("first", "last")) >= 5
            else {},
            "edge": r1(self.land.exterior.coords[:-1]),
            "wall": r1(self.line),
            "open": self.open,
            "ring": {
                "tall": round(self.tall, 1),
                "thick": round(self.thick, 1),
                "smooth": w.place["wall_top"] != "battlements",
                "towers": [
                    [round(float(v), 2) for v in (q[0], q[1], q[2], q[3], q[3], q[4])] + [kind(q)]
                    for q in self.towers
                ],
            },
            "gates": [
                {
                    "name": t["name"] or "Gate",
                    "at": r1([g["at"]])[0],
                    "out": [round(v, 3) for v in g["out"]],
                    "wide": round(min(g["wide"], 14), 1),
                    "high": round(min(g["high"], self.tall), 1),
                }
                for g, t in zip(self.gates, w.things("gate"), strict=True)
            ],
            "towers": [],
            "water": [
                r1(q.coords[:-1]) for p in parts(self.water_) for q in (p.exterior, *p.interiors)
            ],
            "stream": None,
            "bridges": [
                {
                    "name": b["name"],
                    "kind": "stone",
                    "wide": round(b["wide"], 1),
                    "line": r1(b["line"]),
                }
                for b in self.spans
            ],
            "piers": self.piers,
            "boats": self.boats,
            "sails": [],
            "streets": self.streets(names.get("streets", [])),
            "squares": [
                {"name": s["name"], "line": r1(s["shape"].exterior.coords[:-1])}
                for s in self.squares
            ],
            "places": [],
            "statues": [],
            "nodes": self.nodes,
            "edges": self.edges,
            "houses": [line(r) for r in self.rows],
            "painted": {
                "area": r1(self.land.exterior.coords[:-1]),
                "fields": self.fields,
                "houses": [],
                "trees": [],
            },
            "trees": planted(self.trees),
            "forest": {
                **woods.beyond(w, self.land.exterior, self.woods, self.tree, self.seen_trees),
                "trees": planted(self.forest),
            }
            if self.forest
            else None,
            "things": self.things,
            "terraces": [],
            "flights": [],
            "flags": bool((flags | wild).any()),
            "tint": self.tinted,
            "terrain": self.terrain(out),
            "models": self.files_of(out),
            "relief": {
                "x": float(w.zero[0]),
                "z": float(w.zero[1]),
                "cell": CELL,
                "step": 0.1,
                "wide": w.shape[1],
            },
            "painting": {k: c[k] for k in ("tilt", "fov", "width", "height", "distance")},
            "moved": view.moved(w.places, w.plan["things"]),
        }
        w.big.resize((w.w * 3, w.h * 3), Image.Resampling.LANCZOS).save(
            out / "painting.jpg", quality=88, optimize=True
        )
        floor, art = self.floor(flags), np.asarray(w.big.resize(w.size, Image.Resampling.BOX))
        data["painting"]["want"], seen = wanted(
            w.cam,
            art,
            np.asarray(self.classes(floor)),
            np.asarray(self.classes3d(floor)),
            [self.ridge(r) for r in self.rows if "n" in r],
            K,
            scene.get("ink"),
            self.lit(),
        )
        _raw(out / "seen.bin", seen)
        (out / "city.json").write_text(json.dumps(data, separators=(",", ":")))
        return data

    def usual(self) -> dict:
        """The usual color of the roofs, for each district with enough houses, and for the whole place."""
        got: dict = {None: [r["roof"] for r in self.rows if r["roof"]]}
        for r in self.rows:
            if r["roof"]:
                got.setdefault(r["part"], []).append(r["roof"])
        return {k: np.median(v, 0) for k, v in got.items() if k is None or len(v) > 5}

    def streets(self, names: list) -> list:
        """The streets that have a name."""
        return streets(self.nodes, self.edges, names)

    def terrain(self, out: Path) -> dict | None:
        """The heights of the mountains, for the painted land and for the land around it. The page adds them to its ground."""
        if not self.peaks:
            return None
        cell, (x0, z0, x1, z1) = hills.STEP, self.land.bounds
        zero = [math.floor((v - hills.ROOM) / cell) * cell for v in (x0, z0)]
        shape = tuple(
            math.ceil((b + hills.ROOM - a) / cell)
            for a, b in zip(zero[::-1], (z1, x1), strict=True)
        )
        _raw(out / "terrain.bin", np.round(self.rises(zero, shape, cell) * 10).astype("<i2"))
        return {"x": zero[0], "z": zero[1], "cell": cell, "step": 0.1, "wide": shape[1]}

    def rises(self, zero: list, shape: tuple, cell: float) -> np.ndarray:
        """Meters above the flat ground for each point of this grid."""
        more = hills.behind(self.land, self.peaks, np.random.default_rng(self.dice))
        level = self.w.shapes(self.level | self.under | self.fence, smooth=0.5, least=4)
        keep = join([level, self.water_, self.built, self.over, self.way.buffer(3)])
        rise = hills.heights(zero, shape, cell, [*self.peaks, *more], self.dice)
        fine = raster(keep, np.subtract(zero, cell / 2), (shape[0] * 4, shape[1] * 4), cell / 4)
        return hills.flat(rise, fine.reshape(shape[0], 4, shape[1], 4).any((1, 3)), cell)

    def floors(self) -> np.ndarray:
        """Heights above the ground of the page. At a beach the ground goes down, and an islet stands in the water."""
        base = np.full(self.w.shape, GROUND)
        if self.shore():
            r = (nd.distance_transform_edt(~self.wet) - nd.distance_transform_edt(self.wet)) * CELL
            t = np.clip((r + 9) / 19, 0, 1)
            base = SEABED + (GROUND - SEABED) * t * t * (3 - 2 * t)
        return np.where(
            self.high > 0.05, np.maximum(self.high + GROUND - SUNK * self.isles - base, 0), 0
        )

    def tint(self, frame: list, kinds: list, file: Path) -> int:
        """The painted color of the ground against the usual color of its kind (128 is equal), one point for 2 m. What hides the ground gets the color beside it."""
        w = self.w
        if "paper" in w.place["drawn"]:
            return 0
        art = np.dstack(
            [nd.grey_closing(w.art[..., i], 3) for i in range(3)]
        )  # without the thin dark lines
        c = linear(w.top(np.repeat(np.repeat(art, K, 0), K, 1)))
        got, seen = np.ones(c.shape), np.zeros(w.shape, bool)
        for m in kinds:
            m = nd.binary_erosion(m, iterations=1)
            if m.sum() * CELL**2 > 40:
                got[m], seen = c[m] / np.median(c[m], 0), seen | m
        if self.woods.any():  # nobody sees the ground of a forest: it gets the color of the trees
            m = self.woods
            got[m], seen = c[m] / np.median(c[kinds[3] if kinds[3].any() else m], 0), seen | m
        away, at = nd.distance_transform_edt(~seen, return_indices=True)
        got = 1 + (got[tuple(at)] - 1) * np.exp(-away * CELL / 5)[..., None]
        soft = np.dstack(
            [nd.gaussian_filter(np.clip(got[..., i], 0.35, 1.9), 1.0 / CELL) for i in range(3)]
        )
        gx, gz = np.meshgrid(
            np.arange(0.5, frame[2] / 2) * 2 + frame[0], np.arange(0.5, frame[3] / 2) * 2 + frame[1]
        )
        at = [(gz - w.zero[1]) / CELL - 0.5, (gx - w.zero[0]) / CELL - 0.5]
        _raw(
            file,
            np.dstack(
                [
                    nd.map_coordinates(soft[..., i], at, order=1, mode="nearest") * 128
                    for i in range(3)
                ]
            )
            .clip(0, 255)
            .astype(np.uint8),
        )
        return gx.shape[1]

    def files_of(self, out: Path) -> list:
        for mark, m in zip(self.w.data["landmarks"], self.models, strict=True):
            src = mark["model"]
            slim = self.w.dir / "slim" / m["file"]
            if not (out / m["file"]).exists():
                shutil.copy(slim if slim.exists() else src, out / m["file"])
        return self.models

    def floor(self, flags: np.ndarray) -> np.ndarray:
        """The ground of the 3D city as the painter sees it: a number for each work pixel, as wanted.py counts them."""
        w = self.w
        kinds = np.where(
            self.stone & (self.cobbled > 0),
            3,
            np.where(self.lawn, 4, np.where(self.lawns, MEADOW, 5)),
        ).astype(np.uint8)
        kinds[flags] = FLAGS
        kinds[~self.free & ~self.wet] = 0
        kinds[self.wet] = 6
        kinds[self.crag] = CRAG
        u, v = np.meshgrid((np.arange(w.size[0]) + 0.5) / K, (np.arange(w.size[1]) + 0.5) / K)
        p = w.foot(u, v)
        i, j = (((p[..., k] - w.zero[1 - n]) / CELL).astype(int) for n, k in enumerate((2, 0)))
        ok = (i >= 0) & (j >= 0) & (i < w.shape[0]) & (j < w.shape[1])
        out = np.zeros(w.size[::-1], np.uint8)
        out[ok] = kinds[i[ok], j[ok]]
        return out

    @staticmethod
    def ridge(r: dict) -> list:
        """A house as houses.py counts it: x, z, turn of the ridge, length, depth, height of the walls, rise."""
        turn, long, deep = (
            (r["a"] + math.pi / 2, r["front"], r["deep"])
            if r["ridge"]
            else (r["a"], r["deep"], r["front"])
        )
        return [float(v) for v in (r["x"], r["z"], turn, long, deep, r["eave"], r["rise"])]

    def houses2d(self, r: dict) -> list:
        solid, tops = houses.shapes(self.w.cam, self.ridge(r), K)
        return [(solid, PLASTER), *((q, 2) for q in tops)]

    def classes(self, floor: np.ndarray) -> Image.Image:
        """What each work pixel of the painting shows. The place of roofs and walls comes from our own houses, and the kind of ground from floor()."""
        w = self.w
        land_ = w.area("ground", "outside") & ~nd.binary_dilation(
            w.area("wall", "houses", "large", "bridge", "boats"), iterations=2
        )
        out = np.where(land_ & np.isin(floor, (3, 5, MEADOW, FLAGS, CRAG)), floor, 0).astype(
            np.uint8
        )
        for name, k in (("water", 6), ("wall", 1), ("green", 4), ("woods", LEAVES)):
            out[w.area(name)] = k
        im = Image.fromarray(out)
        pen = ImageDraw.Draw(im)
        for t in self.seen_trees:
            pen.polygon(woods.outline(w, t), fill=0 if self.forest else LEAVES)
        for r in sorted(self.rows, key=lambda r: r["z"]):
            for polygon, k in self.houses2d(r):
                pen.polygon([tuple(q) for q in polygon], fill=k)
        a = np.asarray(im).copy()
        a[w.mask("bridge", "boats") | (~w.area("houses") & np.isin(a, (2, PLASTER)))] = 0
        for n, mark in enumerate(w.landmarks()):
            a[w.shown(mark) & self.shadow] = 7 + n
        a[w.blind] = 0
        return Image.fromarray(a)

    def classes3d(self, floor: np.ndarray) -> Image.Image:
        """What each work pixel of the 3D city shows from the painter's place, with the same numbers."""
        w = self.w
        im = Image.fromarray(floor)
        pen = ImageDraw.Draw(im)
        todo = []
        for n, (a, b) in enumerate(zip(self.line, np.roll(self.line, -1, 0), strict=True)):
            if n not in self.open:
                quad = (
                    w.cam.see(
                        np.array(
                            [
                                (a[0], 0, a[1]),
                                (b[0], 0, b[1]),
                                (b[0], self.tall, b[1]),
                                (a[0], self.tall, a[1]),
                            ]
                        )
                    )[:, :2]
                    * K
                )
                todo.append(((a[1] + b[1]) / 2, [(quad, 1)]))
        todo += [(r["z"], self.houses2d(r)) for r in self.rows]
        todo += [(t[1], [(woods.outline(w, t), 0)]) for t in self.trees if self.forest]
        todo += [(t[1], [(woods.outline(w, t), LEAVES)]) for t in self.forest or self.trees]
        todo += [(m["at"][1], 7 + n) for n, m in enumerate(self.models)]
        marks = w.landmarks()
        for _, what in sorted(todo, key=lambda t: t[0]):
            if isinstance(what, int):
                a = np.asarray(im).copy()
                a[w.shown(marks[what - 7])] = what
                im = Image.fromarray(a)
                pen = ImageDraw.Draw(im)
            else:
                for polygon, k in what:
                    pen.polygon([tuple(q) for q in polygon], fill=k)
        a = np.asarray(im).copy()
        a[w.blind] = 0
        return Image.fromarray(a)
