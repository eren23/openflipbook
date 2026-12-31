"""Any painted city -> the data of a walkable city. Nothing here knows which city it is.

Reads what the tools found (painted.py). The steps of Build are here, and export.py writes the files.
"""

import json
import math
import random
import re
import time
from collections.abc import Sequence
from functools import cached_property
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from city import blocks, doorways, hills, homes, houses, land, rim, ring, woods
from city.export import SUNK, Export
from city.fit import load
from city.marks import landmarks
from city.masks import K
from city.materials import bright, hexa, linear
from city.pack import pack
from city.painted import CELL, City, join, parts
from city.ways import cliffs, connected, ends_free, extend, graph

STOREY = 2.65
SKINS = {
    "wood": ("timber", "wood", "log", "plank", "board", "stick", "twig"),
    "brick": ("brick",),
    "plaster": (
        *("timber-frame", "timber frame", "half-timber"),  # the wall between the beams
        *("plaster", "stucco", "white", "cream", "clay", "mud", "color"),
    ),
    "stone": ("stone", "marble", "granite", "castle", "fort"),
    "cloth": ("bronze", "copper", "brass", "gold", "glass", "crystal", "tent", "canvas"),
}
TOPS = {
    "slate": ("blue", "grey", "gray", "green", "slate", "lead", "copper"),
    "straw": ("thatch", "straw", "reed"),
    "wood": ("shingle", "wood"),
    "tiles": ("tile", "red", "orange", "clay", "terracotta"),
}
UP = (
    0.0,
    1.6,
    3.2,
)  # heights in metres at which the painting must show houses above a place, so that a house stands there


def named(words: str, kinds: dict) -> str | None:
    """The kind whose word comes first in the text."""
    at = [(words.lower().find(k), n) for n, ks in kinds.items() for k in ks if k in words.lower()]
    return min(at)[1] if at else None


def skin(thing: dict, place: dict, on: Sequence[str] = ()) -> tuple[str, str, int]:
    """The surface of a 3D body up close, from the words of the plan: walls, roofs, and how much of it is rock (0, 1: it stands on a rock, 2: all of it)."""
    look = thing["look"].lower().split("roof")
    walls = (
        named(look[0].rsplit(" with ", 1)[0] if len(look) > 1 else look[0], SKINS)
        or named(re.sub(r" with [^.,:;]*", "", " ".join(look)), SKINS)  # nor "two brick chimneys"
        or named(place["house_walls"], SKINS)
        or "stone"
    )
    thatched = "straw" if "thatch" in look[0] else None  # this word needs no "roof" beside it
    tops = named(" ".join(look[0].split()[-4:]), TOPS) if len(look) > 1 else thatched
    return (
        walls,
        walls if walls == "cloth" else tops or named(place["house_roofs"], TOPS) or "tiles",
        2 if thing["kind"] == "hill" else int("hill" in on),
    )


def plot(field: list) -> Polygon:
    """The ground of a field: its middle, half sizes and turn."""
    x, z, wide, deep, turn = field[:5]
    return affinity.rotate(box(x - wide, z - deep, x + wide, z + deep), turn, use_radians=True)


def feet(t: dict) -> Any:
    """The ground that a small thing takes. An arch takes only the ground of its posts."""
    (x, z), a, (wide, deep) = t["at"], t["a"], t["size"][:2]
    ground = Polygon(homes.corners([x, z, a, deep, wide]))
    for p in t.get("parts", []):
        for i in range(p["n"] if p["shape"] == "arches" else 0):
            u = ((i + 0.5) / p["n"] - 0.5) * p["w"]
            middle = (x - math.sin(a) * u, z + math.cos(a) * u)
            ground = ground.difference(Polygon(homes.corners([*middle, a, deep + 1, p["open"]])))
    return ground


def usual(colors: np.ndarray, size: np.ndarray) -> np.ndarray:
    """The color in the middle. Each triangle counts as much as its size: a small flag can have more of them than a wall."""
    order = np.argsort(colors, axis=0)
    seen = np.cumsum(size[order], axis=0)
    at = (seen < seen[-1:] / 2).sum(0)
    return np.take_along_axis(colors, order, 0)[at, range(colors.shape[1])]


def walls_turn(path: Path | str, turn: float) -> tuple[float, str]:
    """The direction of most of its walls, from 0 to a right angle: the blocks and boards of its surface run along them. And their usual color."""
    v, f, color = load(path)
    a = v[f]
    n = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])
    size, t = np.linalg.norm(n, axis=1), math.radians(turn)
    m = np.abs(n[:, 1]) < 0.3 * size
    x, z = (
        n[m, 0] * math.cos(t) + n[m, 2] * math.sin(t),
        n[m, 2] * math.cos(t) - n[m, 0] * math.sin(t),
    )
    way = float(np.angle((size[m] * np.exp(4j * np.arctan2(z, x))).sum()) / 4)
    return round(way, 3), hexa(usual(color[f[m][:, 0]], size[m]) if m.any() else np.ones(3) * 255)


class Build(Export):
    """One city on its way from the painting to the page. Each step reads what the steps before it wrote."""

    sink = 2.1  # meters that a landmark can go down
    hidden = 256.0  # meters that the colors of the painting reach into land that it does not show

    def __init__(self, folder: Path | str):
        self.w = City(folder)
        self.rng = random.Random(self.w.seed)
        self.t0 = time.time()

    def say(self, *a) -> None:
        print(f"{time.time() - self.t0:5.1f} s", *a, flush=True)

    # ---- 1. the land: all that the painting shows. A wall is a thing on it
    def edge(self) -> None:
        w = self.w
        self.land = rim.frame(w, 0.012)
        x0, z0, x1, z1 = self.land.bounds
        w.frame([math.floor(x0), math.floor(z0), math.ceil(x1), math.ceil(z1)])
        self.line, self.open, self.tall, self.thick, self.towers = self.ring()
        self.wall = Polygon(self.line).buffer(0)
        self.gates = self.passages()
        self.say(
            len(self.line),
            "points of the wall,",
            len(self.towers),
            "towers,",
            round(self.tall, 1),
            "m high,",
            len(self.open),
            "open pieces,",
            len(self.gates),
            "gates; land",
            [round(v) for v in self.land.bounds],
        )

    def ring(self) -> tuple:
        """The wall around the town: its line, the open pieces of it, its height and thickness, and its towers. Without a wall: the edge of the land."""
        w = self.w
        if len(w.things("wall tower")) > 3 and w.place["wall_kind"] != "none":
            return rim.edge(w)
        return np.array(self.land.exterior.coords[:-1]), [0, 1, 2, 3], 8.0, 3.0, []

    def passages(self) -> list:
        """The gates in the wall."""
        boxes = [b["box"] for b in self.w.things("gate")]
        return ring.gates(self.w.cam, self.line, boxes) if len(self.towers) else []

    def mountains(self) -> None:
        """The ground rises where the painting shows a mountain, but not below a painted house or at the water."""
        w = self.w
        s = np.array([w.w, w.h, w.w, w.h]) / 1000
        found = [hills.peak(w.cam, np.array(b) * s) for b in w.plan.get("mountains", [])]
        self.peaks, self.dice = [p for p in found if p], 0
        if not self.peaks:
            return
        self.dice = self.rng.getrandbits(16)
        self.level = nd.binary_opening(
            w.top(w.area("houses", "large", "wall", "bridge", "boats", "water")),
            iterations=round(2 / CELL),
        )
        rise = hills.heights(w.zero + CELL / 2, w.shape, CELL, self.peaks, self.dice)
        w.lift(hills.flat(rise, self.level, CELL))
        self.say(
            len(self.peaks), "of", len(found), "mountains, the highest", round(w.rise.max()), "m"
        )

    def strip(self) -> Any:
        """The ground that the wall and its towers stand on, open at the gates."""
        n = len(self.line)
        pieces = [
            LineString([self.line[i], self.line[(i + 1) % n]]).buffer(self.thick / 2 + 0.4)
            for i in range(n)
            if i not in self.open
        ]
        pieces += [
            Polygon(homes.corners([q[0], q[1], q[2], q[3] + 0.8, q[3] + 0.8])) for q in self.towers
        ]
        ways = [
            LineString(
                [
                    np.array(g["at"]) - np.array(g["out"]) * 9,
                    np.array(g["at"]) + np.array(g["out"]) * 9,
                ]
            ).buffer(min(g["wide"], 14) / 2, cap_style="flat")
            for g in self.gates
        ]
        return join(pieces).difference(join(ways))

    # ---- 2. buildings with their own 3D model
    def bodies(self) -> None:
        w = self.w
        self.high, shut, self.under, self.models = landmarks(w, self.sink)
        first, on = (
            {},
            lambda i: [
                w.plan["things"][k]["kind"] for k in w.lines.get(str(i), {}).get("with", ())
            ],
        )
        for m, mark in zip(self.models, w.data["landmarks"], strict=True):
            if mark["kit"]:
                continue
            m["file"] = first.setdefault(
                mark["model"], m["file"]
            )  # equal ones, like four statues, share one file
            slim = w.dir / "slim" / m["file"]
            m["skin"] = [
                *skin(w.plan["things"][mark["i"]], w.place, on(mark["i"])),
                *walls_turn(slim if slim.exists() else mark["model"], m["turn"]),
            ]
        self.shadow, foot = w.shadow()
        self.shut, self.foot = shut, foot | shut | (self.high > 0.05)
        self.part_wall(w.shapes(self.under, smooth=0.5, least=60))
        self.inside = self.land.buffer(-1).difference(self.strip())
        self.gin = w.grid(self.inside)
        self.say(
            len(self.models),
            "landmarks, sunk by",
            [round(-m["foot"], 1) for m in self.models],
            "m; floors above the ground",
            round((self.high > 0.05).sum() * CELL**2),
            "m2",
        )

    def part_wall(self, solid: Any) -> None:
        """A piece of the wall that runs through a landmark belongs to the landmark."""
        line, open_, n = [], [], len(self.line)
        for i, a in enumerate(self.line):
            b = self.line[(i + 1) % n]
            s = LineString([a, b])
            hit = s.intersection(solid.boundary)
            at = (
                sorted(
                    {
                        0.0,
                        1.0,
                        *(
                            s.project(Point(p.coords[0]), normalized=True)
                            for p in getattr(hit, "geoms", [hit])
                            if not p.is_empty
                        ),
                    }
                )
                if i not in self.open
                else [0.0, 1.0]
            )
            for t, u in pairwise(at):
                if (u - t) * s.length < 1 and len(at) > 2:
                    continue
                if i in self.open or solid.contains(s.interpolate((t + u) / 2, normalized=True)):
                    open_.append(len(line))
                line.append(np.array(a) + (np.array(b) - a) * t)
        self.line, self.open = np.array(line), open_

    # ---- 3. water
    def water(self) -> None:
        self.brook = np.zeros(self.w.shape, bool)
        w, kind = self.w, "river" if self.w.place["water_kind"] == "river" else "sea"
        cover = nd.binary_dilation(w.mask("bridge", "boats") | w.bodies, iterations=2)
        wet = w.top(w.mask("water"))
        if kind == "river":
            houses = w.top(w.area("houses", "large") & ~w.mask("bridge"))
            shape, usual, _, _ = land.river(
                w, self.land, np.zeros_like(cover), cover, np.zeros(w.shape, bool), houses
            )
        else:
            hidden = w.top(
                cover
            )  # nobody sees if there is water behind a hill or a ship: the nearest ground that one sees decides
            near = nd.distance_transform_edt(hidden, return_distances=False, return_indices=True)
            wet = np.where(hidden, wet[tuple(near)], wet) | (
                nd.binary_closing(wet, iterations=round(8 / CELL)) & hidden
            )
            self.brook = self.stream(wet)
            shape, usual = (
                w.shapes(nd.binary_opening(wet, iterations=2) | self.brook, smooth=1.0, least=60),
                30.0,
            )
        stand = join([w.shapes(self.foot & ~self.shut_water(shape), smooth=0.8, least=30)])
        shape = join(
            [
                p
                for p in parts(
                    rim.beyond(w, shape, usual, kind)
                    .difference(stand.buffer(0.8))
                    .buffer(-1.2)
                    .buffer(1.2)
                )
                if p.area > 60
            ]
        )
        self.water_, self.wide = shape.simplify(0.45).buffer(0), usual
        self.wet = w.grid(self.water_)
        self.isles = np.zeros(w.shape, bool)
        for m in self.models:
            if (
                kind != "river"
                and Point(m["at"]).buffer(0.7 * m["r"]).difference(self.water_).area
                < 0.3 * 1.54 * m["r"] ** 2
            ):
                m["foot"] = round(m["foot"] - SUNK, 2)
                self.isles |= w.grid(Point(m["at"]).buffer(1.1 * m["r"])) & self.under & self.wet
        self.say(
            kind,
            "about",
            round(usual, 1),
            "m wide,",
            round((self.wet & self.gin).sum() * CELL**2),
            "m2 of it in the painting",
        )

    def stream(self, wet: np.ndarray) -> np.ndarray:
        """Water that is only a few metres wide. It goes on under the wall and behind trees and houses."""
        wide = nd.binary_opening(wet, iterations=round(4 / CELL))
        thin = (
            wet
            & ~nd.binary_dilation(wide, iterations=round(3 / CELL))
            & nd.binary_opening(wet, iterations=1)
        )
        hidden = self.w.top(~self.w.area("ground", "outside", "water"))
        thin |= nd.binary_closing(thin, iterations=round(7 / CELL)) & nd.binary_dilation(
            hidden, iterations=2
        )
        n = nd.label(nd.binary_dilation(thin, iterations=2))[0]
        size = np.bincount(n.ravel(), weights=thin.ravel()) * CELL**2
        return thin & (size > 250)[n]

    def shut_water(self, shape: Any) -> np.ndarray:
        """Ground squares deep in the water: a landmark that reaches into them stands in the river, and the river stays."""
        w = self.w
        return w.grid(shape.buffer(-self.w.cam.at[1] * 0.004))

    def bridges(self) -> None:
        w = self.w
        local = self.water_.intersection(self.land)
        got = []
        for b in land.bridges(w, local):
            line = ends_free(b["line"], self.shut | (self.high > 0.05), w)
            got.append(
                {
                    "name": w.plan["things"][b["i"]]["name"] or "Bridge",
                    "line": line,
                    "wide": min(b["wide"], 11.0),
                }
            )
        self.spans = got
        self.over = join(
            [LineString(b["line"]).buffer(b["wide"] / 2 + 0.6, cap_style="flat") for b in got]
        )
        self.say(
            "bridges",
            [(b["name"], round(math.dist(*b["line"]), 1), round(b["wide"], 1)) for b in got],
        )

    # ---- 4. what the open ground is made of
    def shown(self) -> np.ndarray:
        """The pixels of the painting that show the color of open ground."""
        return self.w.area("outside", "ground", "green")

    def drawn(self, at: np.ndarray) -> np.ndarray:
        """The colors that a drawing has at these places (x, y, z). A painted map has no drawing: all the same."""
        return np.ones(at.shape)

    def bare(self, at: np.ndarray) -> np.ndarray:
        """How much of these places (x, y, z) is rock without grass, 0 to 1. A painted map does not tell it, so all high land is rock."""
        return hills.ease(0.5, 3.0, at[..., 1])

    def visible(self) -> np.ndarray:
        """The squares of the ground that the painting shows, without the shade beside a house."""
        w = self.w
        beside = w.top(
            nd.binary_dilation(w.area("houses", "large", "wall"), iterations=2 * K)
        )  # the painted shadow of a house is not the color of the ground
        seen = self.gin & ~self.wet & ~self.under & ~beside & w.top(self.shown())
        if self.peaks:
            high, (u, v, _) = w.rise > 1.5, w.pixels()
            shown = np.zeros(w.size[::-1], bool)
            shown[v[high], u[high]] = True
            sure = w.top(hills.sure(nd.binary_closing(shown, iterations=4)))
            foot = nd.binary_dilation(w.rise > 0.1, iterations=round(4 / CELL))
            seen &= hills.seen(w.cam, w.rise, w.zero + CELL / 2, CELL) & np.where(high, sure, ~foot)
        return seen

    def ground(self) -> None:
        w, place = self.w, self.w.place
        label, seen = w.top(w.label), self.visible()
        self.seen_ground = seen
        near = tuple(
            nd.distance_transform_edt(~seen, return_distances=False, return_indices=True)
        )  # what hides the ground stands on the same ground as beside it

        def most(m):
            return nd.gaussian_filter(m[near].astype(float), 0.7 / CELL) > 0.5

        self.tree = woods.usual(w)
        quay = np.any([q[0] for q in self.quays], 0)  # moss on its stones is no lawn
        hard = self.wet | self.under | quay
        self.woods = woods.ground(w, self.tree[1]) & self.gin & ~hard
        self.out = self.woods | self.gin & (
            ~w.grid(self.wall)
            if len(self.towers)
            else nd.binary_opening(most(label == 0), iterations=4)
        )  # land outside the town
        self.crag = (w.rise > 1.5) & self.gin & ~self.woods & ~self.wet & ~self.under
        self.meadow, self.fields = self.country()
        green, wild = most(label == 7), place["outside"] in ("fields", "forest")
        self.lawns = (
            self.woods | self.out & ~green & ~self.wet if wild else self.woods
        )  # it has its own color
        if not wild and "paper" not in place["drawn"]:
            green |= most(self.grassy() & (label < 2))
        self.green = nd.binary_opening(green & self.gin & ~hard & ~self.woods, iterations=1)
        self.sand = (
            ~self.green
            & ~self.lawns
            & ("paper" not in place["drawn"] and place["street_ground"] == "sand or earth")
        )
        self.squares = []
        for i in w.numbers("square"):
            t = w.plan["things"][i]
            x0, y0, x1, y1 = np.array(t["box"]) / 1000 * [w.w, w.h, w.w, w.h]
            c = (
                np.array(
                    [
                        ((x0 + x1) / 2, y0),
                        (x1, (y0 + y1) / 2),
                        ((x0 + x1) / 2, y1),
                        (x0, (y0 + y1) / 2),
                    ]
                )
                if "diamond" in t["look"]
                else np.array([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
            )
            shape = (
                Polygon(w.cam.ground(c[:, 0], c[:, 1])[:, [0, 2]])
                .buffer(0)
                .difference(self.water_.buffer(1.5))
                .intersection(self.inside)
            )
            if parts(shape):
                self.squares.append({"name": t["name"] or "Square", "shape": parts(shape)[0]})

    # ---- 5. houses
    def painted(self) -> list:
        """The houses that the finder saw one by one (houses.png), each as a solid at its painted place. n: its number in the picture."""
        w, file, cache = self.w, self.w.dir / "houses.png", self.w.dir / "houses-fit.json"
        self.which = (
            np.asarray(Image.open(file)).astype(int) if file.exists() else np.zeros((1, 1), int)
        )
        if self.which.max() < 12:
            return []
        other = w.bodies | w.mask("boats", "wall", "water") | self.boxes("field")
        items = [
            {
                "id": n - 1,
                "box": (b[1].start, b[0].start, b[1].stop, b[0].stop),
                "m": self.which[b] == n,
            }
            for n, b in enumerate(nd.find_objects(self.which), 1)
            if b
        ]
        items = [
            o
            for o in items
            if o["m"].sum() > 150
            and other[o["box"][1] : o["box"][3], o["box"][0] : o["box"][2]][o["m"]].mean() < 0.35
        ]
        key = [len(items), w.data["camera"], *["flat"] * w.flat]
        old = json.loads(cache.read_text()) if cache.exists() else {}
        if old.get("key") != key:
            old = {
                "key": key,
                "fits": houses.fit_all(
                    w.cam,
                    K,
                    items,
                    np.where((self.which == 0) & other, 99999, self.which),
                    flat=w.flat,
                ),
            }
            cache.write_text(json.dumps(old))

        def solid(q):
            return Polygon(homes.corners(q))

        bar = join(
            [
                self.strip().buffer(0.4),
                w.shapes(self.foot, smooth=0.5, least=20).buffer(0.4),
                self.over,
                self.water_.buffer(0.6),
            ]
        )
        rows = []
        for h in homes.tidy(
            [
                {"kind": "walls", "n": o["id"] + 1, **f}
                for o, f in zip(items, old["fits"], strict=True)
            ]
        ):
            q = self.clear(h["q"], bar)
            if q and self.land.contains(solid(q).centroid):
                rows.append(
                    {
                        "x": q[0],
                        "z": q[1],
                        "a": q[2] + math.pi / 2,
                        "front": q[3],
                        "deep": q[4],
                        "ridge": 1,
                        "tall": q[5],
                        "rise": q[6],
                        "n": h["n"],
                    }
                )
        self.say(len(rows), "houses are painted one by one")
        return rows

    @staticmethod
    def clear(q: list, bar: Any) -> list | None:
        """Takes metres away from one side of a house, until it stands free of the wall, the water and the landmarks."""

        def solid(h):
            return Polygon(homes.corners(h))

        if solid(q).intersection(bar).area < 0.3:
            return q
        tries = []
        for axis in (0, 1):
            for side in (1, -1):
                for by in np.arange(0.5, 0.6 * q[3 + axis], 0.5):
                    h = list(q)
                    homes.shorten(h, axis, side, by)
                    if solid(h).intersection(bar).area < 0.3:
                        tries.append((by * q[4 - axis], h))
                        break
        return min(tries)[1] if tries else None

    def homes(self) -> None:
        w, rows = self.w, self.painted()
        some, all_ = np.zeros(w.shape, bool), np.ones(w.shape, bool)
        hidden = w.bodies | w.mask("bridge")
        built = (
            w.area("houses")
            | (w.area("large") & ~nd.binary_dilation(w.bodies, iterations=4))
            | self.villages()
        )
        for up in UP:
            here, cover = w.top(built, up), w.top(hidden, up)
            some |= here
            all_ &= here | cover
        room = (
            some
            & all_
            & self.gin
            & ~self.wet
            & ~nd.binary_dilation(self.foot | self.under, iterations=round(1.5 / CELL))
            & ~w.grid(self.over, 1.5)
            & ~w.grid(self.water_, 2.2)
        )
        room &= ~w.grid(join([s["shape"] for s in self.squares])) & ~self.farmed(1)
        if rows:  # the rest of the painted blocks, where a whole house has room beside them
            room = nd.binary_opening(
                room
                & ~w.grid(
                    join(
                        [
                            Polygon(homes.corners([r["x"], r["z"], r["a"], r["deep"], r["front"]]))
                            for r in rows
                        ]
                    ),
                    1.6,
                ),
                iterations=round(2.6 / CELL),
            )
        room &= ~w.grid(
            join(
                [
                    LineString(
                        [
                            np.array(g["at"]) - np.array(g["out"]) * 9,
                            np.array(g["at"]) + np.array(g["out"]) * 3,
                        ]
                    ).buffer(min(g["wide"], 14) / 2 + 1, cap_style="flat")
                    for g in self.gates
                ]
            )
        )  # carts come through a gate
        block = w.shapes(
            nd.binary_closing(room, iterations=2) & (room | ~self.under),
            smooth=0.8,
            least=60 if rows else 22,
        )
        self.room = room
        for one in parts(block):
            solid = Polygon(one.exterior, [h for h in one.interiors if Polygon(h).area > 60])
            pieces = (
                blocks.cut(solid, self.rng, deep=26.0, lane=(2.2, 3.0))
                if solid.area > 1100
                else [solid]
            )
            rows += [
                {"x": x, "z": z, "a": a, "front": f, "deep": d}
                for p in pieces
                for x, z, a, f, d in pack(p, self.rng)
            ]
        self.rows = []
        for r in rows:  # the painted ones come first: the others take the color of the nearest wall
            self.rows.append(self.look(r))
        self.built = join(
            [
                Polygon(homes.corners([r["x"], r["z"], r["a"], r["deep"], r["front"]]))
                for r in self.rows
            ]
        )
        self.say(
            len(self.rows),
            "houses on",
            round(self.built.area),
            "m2, painted blocks",
            round(block.area),
            "m2",
        )

    def look(self, r: dict) -> dict:
        """Floors, roof and colors of one house: what the painting shows at its place."""
        w, rng = self.w, self.rng
        if "n" in r:
            floors = int(np.clip(round(r["tall"] / STOREY), 1, 5))
            r |= {
                "part": self.part(r["x"], r["z"]),
                "floors": floors,
                "eave": floors * STOREY + 0.14,
                "rise": 0.0
                if w.flat
                else float(np.clip(r["rise"], 0.6, 1.3)) * min(1, 6.4 / r["deep"]),
            }
            r["roof"], r["wall"] = self.inside_outline(r)
            return r
        floors = int(np.clip(round(w.place["floors"] + rng.choice((-1, 0, 0, 0, 1))), 1, 5))
        eave, rise = floors * STOREY + 0.14, rng.uniform(0.85, 1.25)
        r["part"], r["ridge"] = (
            self.part(r["x"], r["z"]),
            1 if r["front"] >= r["deep"] * 0.95 or rng.random() < 0.8 else 0,
        )  # in a row the roofs run along the street
        rise *= min(
            1, 6.4 / (r["deep"] if r["ridge"] else r["front"])
        )  # a deep house gets no roof like a tower
        rise *= not w.flat
        r["floors"], r["eave"], r["rise"] = floors, eave, rise
        r["roof"] = self.color(r, eave + 0.3 * rise * r["deep"], 0.34)
        known = [q for q in self.rows if "n" in q and q["wall"]]
        r["wall"] = (
            min(known, key=lambda q: math.dist((q["x"], q["z"]), (r["x"], r["z"])))["wall"]
            if known
            else self.color(r, eave * 0.5, 0.3, front=True)
        )
        return r

    @cached_property
    def outlines(self) -> list:
        """The box in the picture around each painted house."""
        return nd.find_objects(self.which)

    def inside_outline(self, r: dict) -> tuple:
        """The usual colors of the roof and of the walls of a house, inside its painted outline."""
        box = self.outlines[r["n"] - 1]
        y0, y1, x0, x1 = box[0].start, box[0].stop, box[1].start, box[1].stop
        m, top = (
            self.which[box] == r["n"],
            houses.draw((x1 - x0, y1 - y0), (x0, y0), [q for q, k in self.houses2d(r) if k == 2]),
        )
        k = self.w.big.width // self.w.size[0]
        m, top, sun = (np.repeat(np.repeat(g, k, 0), k, 1) for g in (m, top, self.sunny(box)))
        c = np.asarray(self.w.big.crop([int(v * k) for v in (x0, y0, x1, y1)]))
        wall = m & sun & ~nd.binary_dilation(top, iterations=2 * k)
        return tuple(
            bright(c[k], part).round().astype(int).tolist() if k.sum() > 30 else None
            for k, part in ((m & sun & nd.binary_erosion(top), 0.45), (wall, 0.7))
        )

    def sunny(self, box: tuple) -> np.ndarray:
        """Where in this part of the picture the houses stand in the sun. A painting alone does not tell it, so all of them count."""
        return np.ones(self.which[box].shape, bool)

    def lit(self) -> np.ndarray | None:
        """How much of the sun falls on the ground in the picture, if anybody knows it. No number: no ground."""
        return None

    def color(self, r: dict, up: float, size: float, front: bool = False) -> list | None:
        """The usual color around the place that shows the roof, or the wall, of a house."""
        w, c = self.w, np.array([r["x"], up, r["z"] + (r["deep"] / 2 if front else 0)])
        k = w.big.width / w.w
        u, v, far = w.cam.see(c)
        half = max(3, w.cam.f / far * size * min(r["front"], r["deep"]) * k)
        b = np.asarray(
            w.big.crop((int(u * k - half), int(v * k - half), int(u * k + half), int(v * k + half)))
        )
        return bright(b, 0.45).round().astype(int).tolist() if b.size else None

    def part(self, x: float, z: float) -> int:
        """The smallest district of the plan around a place."""
        w = self.w
        u, v, _ = w.cam.see(np.array([x, 3.0, z]))
        best = min(
            (
                (d["area"], i)
                for i, d in enumerate(self.parts)
                if d["box"] and d["box"][0] < u < d["box"][2] and d["box"][1] < v < d["box"][3]
            ),
            default=(0, 0),
        )
        return best[1]

    def districts(self) -> None:
        w = self.w
        self.parts = [{"name": w.name, "look": w.place["style"], "box": None, "area": 0}]
        for t in (*w.things("district"), *w.things("village")):
            b = t["box"]
            self.parts.append(
                {
                    "name": t["name"] or w.name,
                    "look": t["style"]
                    if t["style"] != "none"
                    else "cottages"
                    if t["kind"] == "village"
                    else w.place["style"],
                    "box": b,
                    "area": (b[2] - b[0]) * (b[3] - b[1]),
                }
            )

    # ---- the land outside the wall: fields and villages of the plan
    def country(self) -> tuple:
        """The usual color of the land, and the fields: middle, size, turn, color."""
        w = self.w
        out = Image.new("1", w.size, int(len(self.towers) > 0))
        ImageDraw.Draw(out).polygon(
            [tuple(q) for q in w.cam.see(np.array([(x, 0, z) for x, z in self.line]))[:, :2] * K],
            fill=int(len(self.towers) == 0),
        )
        meadow = bright(
            w.art[np.asarray(out)[::K, ::K] & np.isin(w.label[::K, ::K], (0, 1, 7))],
            0.4,
            (132, 148, 96),
        )
        free, fields = (
            self.land.buffer(-2)
            .difference(self.strip().buffer(3))
            .difference(self.water_.buffer(5)),
            [],
        )
        for t in w.things("field"):
            x0, y0, x1, y1 = t["box"]
            q = (
                Polygon(
                    w.cam.ground(np.array([x0, x1, x1, x0]), np.array([y0, y0, y1, y1]))[:, [0, 2]]
                )
                .buffer(0)
                .intersection(free)
            )
            if parts(q) and parts(q)[0].area > 60:
                a, b, c, d = parts(q)[0].bounds
                k = 0.42 if q.area > 0.7 * (c - a) * (d - b) else 0.34
                tint = linear(
                    bright(
                        np.asarray(
                            w.big.crop([int(v * w.big.width / w.w) for v in (x0, y0, x1, y1)])
                        ),
                        0.4,
                    )
                ) / linear(meadow)
                fields.append(
                    [
                        round((a + c) / 2, 1),
                        round((b + d) / 2, 1),
                        round((c - a) * k, 1),
                        round((d - b) * k, 1),
                        round(self.rng.uniform(-0.1, 0.1), 2),
                        tint.round(3).tolist(),
                    ]
                )
        return meadow, fields

    def farmed(self, grow: float = 0.0) -> np.ndarray:
        return self.w.grid(join([plot(f) for f in self.fields]), grow)

    def grassy(self) -> np.ndarray:
        """Squares of the ground whose color is nearer to the painted lawns than to the painted streets."""
        w, label = self.w, self.w.label[::K, ::K]
        c = np.dstack(
            [
                nd.gaussian_filter(nd.grey_closing(w.art[..., i], 3).astype(float), 1.2)
                for i in range(3)
            ]
        )
        lawn, street = (c[nd.binary_erosion(label == k, iterations=2)] for k in (7, 1))
        if min(len(lawn), len(street)) < 200:
            return np.zeros(w.shape, bool)
        near = np.linalg.norm(c - np.median(lawn, 0), axis=2) < np.linalg.norm(
            c - np.median(street, 0), axis=2
        )
        return w.top(np.repeat(np.repeat(near, K, 0), K, 1))

    def leafy(self, red: float = 1.02, blue: float = 1.12, dark: float = 1.0) -> np.ndarray:
        """Squares of the ground with the color of plants."""
        c = nd.gaussian_filter(self.w.art.astype(float), (1.2, 1.2, 0))
        g = c.sum(2)
        return self.w.top(
            np.repeat(
                np.repeat(
                    (c[..., 1] > c[..., 0] * red)
                    & (c[..., 1] > c[..., 2] * blue)
                    & (g <= np.quantile(g, dark)),
                    K,
                    0,
                ),
                K,
                1,
            )
        )

    def boxes(self, kind: str) -> np.ndarray:
        """Work pixels inside the boxes of these things of the plan."""
        place = np.zeros(self.w.size[::-1], bool)
        for t in self.w.things(kind):
            x0, y0, x1, y1 = (int(v * K) for v in t["box"])
            place[y0:y1, x0:x1] = True
        return place

    def villages(self) -> np.ndarray:
        """Work pixels of the houses in the villages of the plan: they have another color than the land. The map of areas can show them already."""
        w, place = self.w, self.boxes("village")
        if (w.area("houses") & place).sum() > 0.04 * place.sum():
            return np.zeros_like(place)
        art = np.dstack([nd.grey_closing(w.art[..., i], 3) for i in range(3)]).astype(float)
        dark = (
            nd.gaussian_filter(
                (np.abs(art - self.meadow).mean(2) > 0.13 * self.meadow.mean()).astype(float), 1.2
            )
            > 0.5
        )
        return (
            place
            & np.repeat(np.repeat(dark, K, 0), K, 1)[: place.shape[0], : place.shape[1]]
            & ~w.area("water", "boats", "wall", "green", "woods")
        )

    # ---- 6. small things: garden walls, trees, ships, piers
    def small(self) -> None:
        self.fences()
        w = self.w
        stop = (
            w.grid(self.built, 0.6)
            | w.grid(self.water_, 1.2)
            | self.shut
            | w.grid(self.over, 1)
            | self.fence
            | self.farmed(1)
            | ~self.gin
        )
        self.trees, self.forest = [], []
        self.found(stop | self.foot)
        self.seen_trees = self.trees[:]
        n = nd.label(self.green & ~stop & ~self.foot)[0]
        for i, b in enumerate(nd.find_objects(n), 1):
            m = np.pad(n[b] == i, 1)
            area = m.sum() * CELL**2
            if not 9 < area < 6000:
                continue
            if self.palms:
                continue
            deep = nd.distance_transform_edt(m) * CELL
            at = np.argwhere(deep > (0.7 if area < 160 else 1.6)) + np.array(
                [b[0].start - 1, b[1].start - 1]
            )
            self.plant(
                at,
                1 if area < 45 else max(2, round(area / 70)),
                5.5,
                (0.45, 0.75) if area < 160 else (0.7, 1.3),
                "tree_shape",
            )
        if self.palms:  # low bushes at the dark green places between the painted trees
            near = w.grid(join([Point(t[:2]).buffer(4) for t in self.trees]))
            self.plant(
                np.argwhere(self.leafy(1.0, 1.15, 0.3) & self.green & ~stop & ~self.foot & ~near),
                160,
                4.0,
                (0.28, 0.5),
            )
        elif (
            not self.woods.any()
        ):  # no single trees are known: the dark green places of the land outside the wall
            self.plant(
                np.argwhere(self.leafy(1.04, 1.15, 0.45) & self.out & ~stop & ~self.foot),
                1500,
                4.5,
                (0.7, 1.3),
                "tree_shape",
            )
        if self.woods.any():
            free, seed = self.woods & ~stop & ~self.foot, self.rng.getrandbits(32)
            there = self.trees + self.forest
            self.forest += woods.plant(w, free, self.tree, there, seed)
        self.piers = self.decks()
        self.boats = self.fleet()
        self.say(
            len(self.trees),
            "trees and",
            len(self.forest),
            "in the forest,",
            len(self.boats),
            "ships,",
            len(self.piers),
            "pieces of piers,",
            len(self.things),
            "garden walls,",
            len(self.fields),
            "fields",
        )

    def sort(self, shape: str) -> int | None:
        """What the page draws for one of these trees. None: it chooses itself."""
        which = woods.kinds(self.w, shape) or (None,)
        return which[0] if len(which) == 1 else self.rng.choice(which)

    def plant(self, at: np.ndarray, many: int, apart: float, size: tuple, shape: str = "") -> None:
        """Trees on some of these squares of the ground. Without a shape they are bushes."""
        for _ in range(min(many, len(at)) * 6):
            if many == 0:
                break
            z, x = at[self.rng.randrange(len(at))] * CELL + self.w.zero[::-1]
            if all(math.dist((x, z), t[:2]) > apart for t in self.trees):
                big = round(self.rng.uniform(*size), 2)
                kind = self.sort(shape) if shape else None
                self.trees.append([round(float(x), 1), round(float(z), 1), big, kind])
                many -= 1

    def found(self, stop: np.ndarray) -> None:
        """The painted trees, one by one (finder.py), where their foot stands on free ground."""
        w, file, dense = self.w, self.w.dir / "trees.json", self.w.area("woods")
        got = [t for t in json.loads(file.read_text()) if t[4] > 0.4] if file.exists() else []
        self.palms = len(got) > 5
        for u, v, wide, long, _ in got if self.palms else []:
            p = w.foot(np.array([u]), np.array([v]))[0]
            i, j = w.cell(p[0], p[2])
            if 0 <= i < w.shape[0] and 0 <= j < w.shape[1] and not stop[i, j]:
                metres = (
                    long
                    / (w.cam.f / w.cam.see(p)[2])
                    / math.cos(math.radians(w.data["camera"]["tilt"]))
                )
                around = [int(k * K) for k in (v - long, v, u - wide / 2, u + wide / 2)]
                deep = dense[max(0, around[0]) : around[1], max(0, around[2]) : around[3]]
                part = deep.size > 0 and deep.mean() > 0.5
                (self.forest if part else self.trees).append(
                    [
                        round(float(p[0]), 1),
                        round(float(p[2]), 1),
                        round(float(np.clip(metres / 6.3, 0.5, 1.7)), 2),
                        self.sort("forest_shape" if part else "tree_shape"),
                    ]
                )

    def fences(self) -> None:
        """Low walls inside the city, for example around a garden: thin pieces of wall that are not the wall around the city."""
        w, up = self.w, 1.6
        m = nd.binary_opening(
            w.area("wall") & ~nd.binary_dilation(w.bodies, iterations=3), iterations=1
        )
        g = w.top(m, up) & w.grid(self.wall.buffer(-self.thick / 2 - 14)) & ~self.under & ~self.wet
        n = nd.label(g, np.ones((3, 3)))[0]
        g &= (np.bincount(n.ravel()) * CELL**2)[n] > 14
        g &= n > 0
        self.things, self.fence = [], np.zeros(w.shape, bool)
        if not g.any():
            return
        color = hexa(bright(w.art[(w.label[::K, ::K] == 3)]))
        for p, wide, _ in land.ways(g, least=0.1):
            line = LineString(p * CELL + w.zero).simplify(1.2) if len(p) > 6 else None
            if line is None or wide > 9:
                continue
            for a, b in zip(line.coords, line.coords[1:], strict=False):
                long = math.dist(a, b)
                if long < 2.5:
                    continue
                turn = math.atan2(b[1] - a[1], b[0] - a[0])
                shape = LineString([a, b]).buffer(0.45, cap_style="square")
                if (
                    shape.intersects(self.over)
                    or shape.intersects(self.water_)
                    or shape.intersects(self.built)
                ):
                    continue
                self.fence |= w.grid(shape)
                mid = [round((a[0] + b[0]) / 2, 1), round((a[1] + b[1]) / 2, 1)]
                stone = {"on": "stone", "color": color}
                self.things.append(
                    {
                        "kind": "garden wall",
                        "at": mid,
                        "a": round(turn + math.pi / 2, 4),
                        "size": [round(long, 1), 1.2, 3],
                        "parts": [
                            {
                                "shape": "body",
                                "at": [0, 0],
                                "w": round(long + 0.5, 1),
                                "d": 0.8,
                                "h": 2.6,
                                "rows": 0,
                                "trim": False,
                                "wall": stone,
                                "lid": stone,
                            }
                        ],
                    }
                )

    def decks(self) -> list:
        """The piers as flat pieces: start, end, width, and 1 if they are of stone. Each one begins on the land when the land is near."""
        w, ground, out = self.w, self.land.difference(self.water_), []

        def reach(p: np.ndarray, way: np.ndarray) -> np.ndarray:
            far = (s for s in np.arange(0, 7, 0.5) if ground.contains(Point(p + way * s)))
            return p + way * (next(far, -1.2) + 1.2)

        for quay, stone, named_ in self.quays:
            at = np.argwhere(quay)[:, ::-1] * CELL + CELL / 2 + w.zero
            for a, b, wide in land.decks(at, least=16 if named_ else 40):
                if wide < 1.4 or math.dist(a, b) < 3:
                    continue
                here = LineString([a, b]).buffer(wide / 2, cap_style="flat")
                dry = here.intersection(self.water_).area < 0.4 * here.area
                if dry if stone else not named_ and here.distance(self.water_) > 4:
                    continue  # stone on dry land is a paved quay and needs no deck
                d = (b - a) / math.dist(a, b)
                if not (ground.contains(Point(a)) or ground.contains(Point(b))):
                    a, b = reach(a, -d), reach(b, d)
                ends = a.round(1).tolist(), b.round(1).tolist()
                out.append([*ends, round(max(wide, 2.2), 1), *([1] if stone else [])])
        return out

    def fleet(self) -> list:
        """Ships, each where its outline lies on the water, beside the piers and not in them."""
        w = self.w
        shore, inner, boats = (
            self.water_.intersection(self.land).boundary,
            self.water_.buffer(-1.0),
            [],
        )
        for i in w.numbers("boat"):
            y, x = np.nonzero(self.shape_of(i))
            if not len(y):
                continue
            low = y > y.max() - max(6, 0.35 * np.ptp(y))  # the hull, without mast and sails
            p = w.cam.ground(x[low] / K, y[low] / K)[:, [0, 2]]
            c, d = p.mean(0), np.linalg.eigh(np.cov(p.T))[1][:, 1]
            size = float(np.clip(np.ptp(np.quantile((p - c) @ d, (0.03, 0.97))) / 8.8, 0.6, 3.0))
            near = np.array(shore.interpolate(shore.project(Point(c))).coords[0])
            if not inner.contains(Point(c)) and np.linalg.norm(c - near) > 6:
                continue
            turn, solid = (
                math.atan2(d[1], d[0]),
                [LineString([a, b]).buffer(wide / 2 + 0.4) for a, b, wide, *_ in self.piers]
                + [
                    Polygon(homes.corners([q[0], q[1], q[2], 8.8 * q[3], 2.5 * q[3]]))
                    for q in boats
                ],
            )

            def hull(q, turn=turn, size=size):
                return Polygon(homes.corners([*q, turn, 8.8 * size, 2.5 * size]))

            free = [
                q
                for r in range(9)
                for q in c
                + r * np.array([(math.cos(a), math.sin(a)) for a in np.arange(12) * math.pi / 6])
                if inner.contains(hull(q)) and not any(hull(q).intersects(s) for s in solid)
            ]
            if not free:
                continue
            c = free[0]  # beside the pier, and not in it
            words = set(w.plan["things"][i]["look"].lower().replace(",", " ").split())
            mast = (
                0
                if not {"sail", "sails", "mast", "masts", "ship", "sailing"} & words
                else 2
                if {"sail", "sails"} & words and "furled" not in words
                else 1
            )
            boats.append(
                [*c.round(1).tolist(), round(math.atan2(d[1], d[0]), 2), round(size, 2), mast]
            )
        return boats

    @cached_property
    def quays(self) -> list[tuple[np.ndarray, bool, bool]]:
        """The ground squares of each pier, if it is of stone, and if somebody named it. The last one is what the map of areas shows as boats and piers and nobody named, like the wharf before a building."""
        w, got = self.w, []
        known = w.bodies.copy()
        for i in w.numbers("pier", "boat"):
            m, t = self.shape_of(i), w.plan["things"][i]
            known |= m
            if t["kind"] == "pier":
                got.append((m, named(t["look"], SKINS) in ("stone", "brick"), True))
        rest = w.ships & ~nd.binary_dilation(known, iterations=3)
        got.append((nd.binary_opening(rest, iterations=4), False, False))
        return [(w.top(m, 0.6) & ~self.shut, stone, named) for m, stone, named in got]

    def shape_of(self, i: int) -> np.ndarray:
        """Work pixels of a ship or a pier: its outline, else the area of its box."""
        w = self.w
        m = w.outline(i)
        if m is None:
            x0, y0, x1, y1 = (
                int(v * s)
                for v, s in zip(
                    np.array(w.plan["things"][i]["box"]) / 1000, (*w.size, *w.size), strict=True
                )
            )
            m = np.zeros(w.size[::-1], bool)
            m[y0:y1, x0:x1] = w.ships[y0:y1, x0:x1]
        return m

    # ---- 7. ways, and the place where the walk begins
    def ways(self) -> None:
        w = self.w
        blocked = np.zeros(w.shape, bool)
        for t in self.things:
            blocked |= w.grid(feet(t))
        walk = (
            self.gin & ~w.grid(self.water_, 1.5) & ~w.grid(self.built, 0.35) & ~self.shut & ~blocked
        )
        self.free = walk & ~self.farmed() & ~self.woods & self.easy()
        joints = [
            LineString([extend(b["line"], 1), extend(b["line"], 0)]).buffer(
                b["wide"] / 2 - 0.6, cap_style="flat"
            )
            for b in self.spans
        ]
        joints += [LineString([a, b]).buffer(wide / 2 - 0.5) for a, b, wide, *_ in self.piers]
        room = w.grid(join(joints)) | (self.free & ~cliffs(self.high))
        nodes, edges = graph(land.lanes(w, room))
        deep = nd.distance_transform_edt(room) * CELL
        for e in edges:  # a way is as wide as its narrow part, or people who keep to the side walk through a corner
            line = LineString(e[3])
            at = [
                w.cell(*line.interpolate(s).coords[0]) for s in np.arange(0, line.length + 0.5, 0.5)
            ]
            e[2] = round(
                float(
                    np.clip(
                        2
                        * np.quantile(
                            [
                                deep[min(i, deep.shape[0] - 1), min(j, deep.shape[1] - 1)]
                                for i, j in at
                            ],
                            0.08,
                        ),
                        1.2,
                        e[2],
                    )
                ),
                1,
            )
        self.nodes, self.edges, share = connected(nodes, edges)
        self.way = unary_union([LineString(e[3]) for e in self.edges])
        n = nd.label(walk)[0]
        near = np.unique(n[w.grid(self.way.buffer(0.6)) & walk])
        reach = walk & np.isin(n, near)  # on foot
        self.wild = self.lawns & reach
        ground = np.where(reach, w.rise + self.high, np.nan)
        self.say(doorways.add(w, self.models, ground), "landmarks got a door")
        self.rows, shut = homes.doors(self.rows, self.way), len(self.rows)
        self.say(shut - len(self.rows), "closed houses became yards")
        self.start = self.begin()
        self.say(
            len(self.nodes),
            "corners,",
            round(sum(LineString(e[3]).length for e in self.edges)),
            "m of ways, connected",
            f"{share:.1%}, start",
            self.start,
        )

    def easy(self) -> np.ndarray:
        """The squares of the ground where a way can lead."""
        return self.w.rise < 1

    def begin(self) -> list:
        """A place on open ground, with a free view of the first landmark, not too near and not too far."""
        m, best = self.models[0] if self.models else self.middle(), None
        c = np.array(m["at"])
        open_ = nd.distance_transform_edt(self.free & ~self.green) * CELL
        view = self.free | self.wet
        for turn in np.linspace(-1.9, 1.9, 77):  # 0: on the side of the painter
            d = np.array([math.sin(turn), math.cos(turn)])
            for r in np.arange(m["r"] + 14, m["r"] + 90, 3):
                p = c + d * r
                i, j = self.w.cell(*p)
                if not (0 <= i < view.shape[0] and 0 <= j < view.shape[1]) or open_[i, j] < 1.6:
                    continue
                line = [self.w.cell(*(c + d * s)) for s in np.arange(m["r"] + 1, r, 1.0)]
                clear = np.mean([view[q] for q in line])
                score = (
                    3 * clear
                    - abs(r - 1.25 * m["high"]) / 60
                    - 0.12 * abs(turn)
                    + 0.05 * min(open_[i, j], 8)
                )
                if best is None or score > best[0]:
                    best = (score, p, d)
        if best is None:  # no free view at all: the nearest corner of the ways
            p = min(np.array(self.nodes, float), key=lambda q: np.linalg.norm(q - c))
            best = 0, p, p - c
        _, p, d = best
        return [round(float(p[0]), 1), round(float(p[1]), 1), round(math.atan2(-d[0], d[1]), 3)]

    def middle(self) -> dict:
        """The middle of the houses, for a place without a large building."""
        at = np.mean([(r["x"], r["z"]) for r in self.rows] or [self.land.centroid.coords[0]], 0)
        return {"at": at, "r": 0, "high": 12}

    def check(self) -> dict:
        shapes = [
            Polygon(homes.corners([r["x"], r["z"], r["a"], r["deep"], r["front"]]))
            for r in self.rows
        ]
        doors = [
            Point(
                r["x"] + math.cos(r["a"]) * (r["deep"] / 2 + 0.9),
                r["z"] + math.sin(r["a"]) * (r["deep"] / 2 + 0.9),
            )
            for r in self.rows
        ]
        bad = {
            "in the water": sum(s.intersection(self.water_).area > 1 for s in shapes),
            "on a bridge": sum(s.intersects(self.over.buffer(-0.7)) for s in shapes),
            "outside": sum(not self.land.contains(s.centroid) for s in shapes),
            "door without a way": sum(p.distance(self.way) > 9 for p in doors),
        }
        self.say(
            "faults",
            bad,
            "| start to the nearest way",
            round(Point(self.start[:2]).distance(self.way), 1),
            "m",
        )
        return bad


def build(folder: Path | str, out: Path, kind: type[Build] = Build) -> dict:
    b = kind(folder)
    for step in (
        b.edge,
        b.mountains,
        b.bodies,
        b.water,
        b.bridges,
        b.ground,
        b.districts,
        b.homes,
        b.small,
        b.ways,
    ):
        step()
    data = b.files(out)
    b.check()
    return data
