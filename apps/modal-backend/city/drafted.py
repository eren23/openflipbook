"""The walk through a planned place. The plan knows where everything stands, so the painting is asked only for the colors.

files() writes what the steps of the usual way would find out, and Drafted builds from the plan.
"""

import json
import math
import shutil
from functools import cached_property
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage as nd
from shapely.geometry import LineString, Point, Polygon

from city import (
    blocks,
    coast,
    dressed,
    entrances,
    forms,
    grove,
    homes,
    kit,
    pictures,
    rim,
    small,
    wild,
    woods,
)
from city.areas import AREAS
from city.build import Build, plot
from city.drawn import SUN
from city.fit import Camera
from city.masks import K
from city.materials import bright, linear
from city.painted import CELL, City, join, parts
from city.planned import FOV, SIZE, TILT, Planned

OUTSIDE = {
    "sand": "desert",
    "forest": "forest",
    "firs": "forest",
}  # ground of the plan: what lies around the town
FOREST = {"forest": "mixed", "firs": "pointed"}
STEEPEST = 0.6  # meters up on one meter of a way
DIMMEST = 0.75  # a wall that is darker than this part of the usual one stands in a shadow
SUNNY = 0.2  # more of the sun than this is no shade
SPILL = 6.0  # meters: a painter draws a landmark wider than the plan, and the ground there has its colors


def planned(folder: Path) -> bool:
    return (Path(folder) / "draft.json").exists()


def read(folder: Path) -> Planned:
    """The plan, with the trees that the painter added (added.json)."""
    draft, more = json.loads((Path(folder) / "draft.json").read_text()), Path(folder) / "added.json"
    if more.exists():
        draft["trees"] = draft["trees"] + json.loads(more.read_text())
    return Planned(draft)


def main_wall(place: Planned) -> dict | None:
    """The wall around the town. Others stand in it or beside it."""

    def size(w: dict) -> float:
        return Polygon(w["line"]).buffer(0).area if w["closed"] else 0.0

    return max(place.walls, key=size, default=None)


def _box(own: np.ndarray, numbers: list[int]) -> list[int] | None:
    """The box around these things, in the thousandths of the picture that the reader uses."""
    ys, xs = np.nonzero(np.isin(own, numbers))
    if not len(ys):
        return None
    h, w = own.shape
    at = (xs.min() / w, ys.min() / h, (xs.max() + 1) / w, (ys.max() + 1) / h)
    return [round(1000 * float(v)) for v in at]


def _around(cam: Camera, shape: Any, up: float = 0) -> list[int]:
    """The box around a piece of ground."""
    c = np.array(shape.convex_hull.exterior.coords)
    s = cam.see(np.column_stack([c[:, 0], np.full(len(c), up), c[:, 1]]))[:, :2] / (cam.w, cam.h)
    return [round(1000 * float(v)) for v in np.clip([*s.min(0), *s.max(0)], 0, 1)]


def things(place: Planned, own: np.ndarray) -> list[dict]:
    """The list that a vision model would write about the painting (reader.py), from the plan. The landmarks come first."""
    named: dict = {}
    for i, t in enumerate(place.things):
        named.setdefault((t.kind, t.name), []).append(i)
    out: list[dict] = []

    def add(
        kind: str, box: list | None, name: str = "", look: str = "", style: str = "none"
    ) -> None:
        more = {"like": "none", "front": "down", "call": ""}
        out.append(
            {
                "kind": kind,
                "name": name,
                "look": look,
                "style": style,
                **more,
                "box": box or [0, 0, 1, 1],
            }
        )

    for i, m in enumerate(place.marks):
        add("landmark", _box(own, [i]), m["name"], m["look"])
    wall = main_wall(place)
    if wall:
        shape = "round" if wall["round"] else "square"
        for x, z, _, side, _ in wall["towers"]:
            foot = Point(x, z).buffer(side / 2)
            add(
                "wall tower",
                _around(place.cam, foot, float(place.height(x, z))),
                look=f"{shape} tower",
            )
        for g in wall["gates"]:
            add("gate", _box(own, named.get(("wall", g["name"]), [])), g["name"], wall["look"])
    for b in place.bridges:
        add("bridge", _box(own, named.get(("bridge", b["name"]), [])), b["name"], "stone bridge")
    for s in place.squares:
        add("square", _around(place.cam, s["shape"]), s["name"], "paved square")
    for d in place.parts:
        add("district", _around(place.cam, d["shape"], 3), d["name"], d["look"], d["style"])
    return out


def about(place: Planned) -> dict:
    """What the reader says about the whole picture, from the plan."""
    p, wall = place.plan, main_wall(place)
    kinds = [z["kind"] for z in p["zones"]]
    trees = next((k for k in kinds if k in FOREST), None)
    water = {w["kind"] for w in p["waters"]}
    roofs = [d["roof"] for d in place.parts]
    first, last = (place.parts[0], place.parts[-1]) if place.parts else ({}, {})
    return {
        "title": p["title"],
        "intro": p["intro"],
        "wall": wall["look"] if wall else "none",
        "water": "blue water" if water else "none",
        "house_walls": p.get("house_walls") or first.get("look", ""),
        "house_roofs": p.get("house_roofs") or last.get("look", ""),
        "streets": p.get("street_ground", "stone"),
        "view": "at an angle",
        "drawn": "painting",
        "wall_kind": "none"
        if wall is None
        else "closed ring"
        if wall["closed"]
        else "wall with open sides",
        "wall_top": "battlements" if wall and "battlement" in wall["look"].lower() else "plain",
        "water_kind": "none" if not water else "river" if water == {"river"} else "sea",
        "style": p.get("style", "old town"),
        "floors": round(float(np.mean([d["floors"] for d in place.parts] or [2]))),
        "roof_shape": "pitched" if roofs.count("pitched") * 2 >= len(roofs) else "flat",
        "street_ground": p.get("street_ground", "stone"),
        "outside": OUTSIDE.get(p["ground"]) or ("forest" if trees else "fields"),
        "inside": [0, 0, 1000, 1000],
        "tree_shape": "palms" if "palms" in kinds else "round",
        "forest_shape": FOREST.get(trees, "none"),
        "sun_from": "left",
        "hour": 15,  # then the sun of the page stands as high as the sun of the drawing
        "sun": SUN.round(3).tolist(),
    }


def patches(shape: Any) -> list:
    """The fields of an outline: middle, half sizes, turn. Each one lies inside it, so an outline that bends around a town is cut in two until its parts are straight."""
    out, todo = [], parts(shape)
    while todo:
        piece = todo.pop()
        if piece.area < 100:
            continue
        q = np.array(piece.minimum_rotated_rectangle.exterior.coords)[:4]
        if math.dist(q[0], q[1]) < math.dist(q[1], q[2]):
            q = np.roll(q, -1, 0)  # its long side first
        (a, b), long, wide = q[1] - q[0], math.dist(q[0], q[1]), math.dist(q[1], q[2])
        x, y = piece.centroid.coords[0]
        row = [round(v, 1) for v in (x, y, 0.42 * long, 0.42 * wide)] + [round(math.atan2(b, a), 2)]
        if piece.buffer(1).contains(plot(row)):
            out.append(row)
            continue
        m, n = (q[0] + q[1]) / 2, (q[2] + q[3]) / 2
        for half in ([q[0], m, n, q[3]], [m, q[1], q[2], n]):
            todo += parts(piece.intersection(Polygon(half)))
    return out


def _planted(folder: Path) -> tuple[Planned, np.ndarray, np.ndarray]:
    """The plan with the trees that the painter added, and what each pixel shows: the kind of area, and the thing."""
    (folder / "added.json").unlink(missing_ok=True)
    place = read(folder)
    label, own, _ = pictures.areas(place, K)
    art = Image.open(folder / "city-4x.png").convert("RGB").resize(SIZE, Image.Resampling.BOX)
    wet = label == AREAS["water"][0]
    more = grove.added(place, np.asarray(art), own[::K, ::K], wet[::K, ::K])
    if not more:
        return place, label, own
    (folder / "added.json").write_text(json.dumps(more))
    place = read(folder)
    return place, *pictures.areas(place, K)[:2]


def files(folder: Path) -> None:
    """The painting is there. Writes the plan in the form of the reader, the areas, the camera and the 3D models."""
    folder = Path(folder)
    shutil.copy(folder / "city-4x.png", folder / "clean-4x.png")
    place, label, own = _planted(folder)
    code = np.zeros((10, 3), np.uint8)
    for n, color, *_ in AREAS.values():
        code[n] = forms.rgb(color)
    (folder / "orders" / "areas").mkdir(parents=True, exist_ok=True)
    (folder / "orders" / "areas" / "areas.png").write_bytes(small.coded(code[label]))
    camera = {
        "tilt": TILT,
        "fov": FOV,
        "width": place.cam.w,
        "height": place.cam.h,
        "distance": place.distance,
    }
    (folder / "camera.json").write_text(json.dumps({"camera": camera}))
    (folder / "slim").mkdir(exist_ok=True)
    marks = []
    for i, m in enumerate(dressed.models(place, Image.open(folder / "clean-4x.png"))):
        file = folder / "slim" / f"m{i}.glb"
        file.write_bytes(m.glb)
        foot = float(place.things[i].q[..., 1].min())
        marks.append(
            {
                "i": i,
                "model": str(file),
                "q": [float(m.middle[0]), float(m.middle[2]), 0, m.half, 1, foot],
            }
        )
    (folder / "marks.json").write_text(json.dumps(marks))
    (folder / "things.json").write_text("{}")
    plan = {"things": things(place, own), "circles": [], "houses": [], "trees": [], "mountains": []}
    names = place.plan["names"]
    (folder / "plan.json").write_text(
        json.dumps({**plan, "place": about(place), "names": names}, indent=1)
    )


class Sketch(City):
    """A painted place whose drawing is known: which pixel shows which thing, and which walls stand in the sun."""

    def __init__(self, folder: Path | str, place: Planned):
        super().__init__(folder)
        self.known = place
        _, self.own, view = pictures.areas(place, K)
        self.light = view.light

    @cached_property
    def bodies(self) -> np.ndarray:
        return (self.own >= 0) & (self.own < len(self.known.marks))

    def shown(self, mark: dict) -> np.ndarray:
        return self.own == mark["i"]

    def shadow(self) -> tuple[np.ndarray, np.ndarray]:
        return self.bodies, self.grid(self.known.feet)


class Drafted(Build):
    sink = 0.1  # the plan says how high a landmark stands
    hidden = 16.0

    def __init__(self, folder: Path | str):
        super().__init__(folder)
        self.place = read(Path(folder))
        self.w = Sketch(folder, self.place)

    # ---- the wall and the land
    def ring(self) -> tuple:
        wall = main_wall(self.place)
        if wall is None:
            return super().ring()
        line = np.array(wall["line"])
        return (
            line,
            [] if wall["closed"] else [len(line) - 1],
            wall["high"],
            wall["thick"],
            wall["towers"],
        )

    def passages(self) -> list:
        """The page makes the opening smaller than its number: 0.72 of it."""
        wall = main_wall(self.place)
        gates = wall["gates"] if wall else []
        return [{**g, "wide": g["wide"] / 0.72, "high": 1.15 * wall["high"]} for g in gates]

    def mountains(self) -> None:
        w = self.w
        w.lift(self.place.height(w.gx, w.gz))
        self.peaks = [True] if w.rise.max() > 0.3 else []
        self.say("the highest ground is", round(float(w.rise.max())), "m high")

    def rises(self, zero: list, shape: tuple, cell: float) -> np.ndarray:
        x, z = np.meshgrid(
            np.arange(shape[1]) * cell + zero[0], np.arange(shape[0]) * cell + zero[1]
        )
        return self.place.height(x, z)

    def easy(self) -> np.ndarray:
        return np.hypot(*np.gradient(nd.uniform_filter(self.w.rise, 5), CELL)) < STEEPEST

    def bodies(self) -> None:
        super().bodies()
        for model, mark, thing in zip(
            self.models, self.place.marks, self.place.things, strict=False
        ):
            body = mark["body"]
            light = body.on == wild.LIGHT
            lamps = [thing.q[light & (body.part == n)] for n in np.unique(body.part[light])]
            if lamps:
                model["lamps"] = [q.mean((0, 1)).round(1).tolist() for q in lamps]
            if doors := entrances.of(mark):
                model |= {"doors": doors, "words": mark["look"]}

    # ---- water
    def water(self) -> None:
        w, p = self.w, self.place
        self.part_wall(p.water)
        self.brook = self.isles = np.zeros(w.shape, bool)
        wide = [float(v["wide"]) for v in p.plan["waters"] if v["kind"] == "river"]
        self.wide = max(wide, default=30.0)
        got = [
            rim.beyond(w, shape, usual, kind, p.sheet)
            for shape, usual, kind in ((p.still, 30.0, "sea"), (p.rivers, self.wide, "river"))
            if not shape.is_empty
        ]
        self.water_ = join(got).simplify(0.3).buffer(0)
        self.wet = w.grid(self.water_)
        self.shored()

    def shored(self) -> None:
        """The shore moves to where the painter drew it, but not where the town needs the shore of the plan."""
        w, p = self.w, self.place
        rows = [[r[k] for k in ("x", "z", "a", "deep", "front")] for r in p.rows]
        crossed = [LineString(v["line"]).buffer(v["wide"] / 2 + 2) for v in p.bridges + p.piers]
        moored = [Point(s["at"]).buffer(s["long"] / 2) for s in p.ships]
        houses = [Polygon(homes.corners(r)) for r in rows]
        firm = [p.street, p.square, p.feet, p.ramparts(0), *houses, *crossed, *moored]
        room = nd.distance_transform_edt(self.gin & ~w.grid(join(firm))) * CELL
        tree = np.array([*(t.kind == "woods" for t in p.things), False])[w.own]
        seen = (w.art, (w.own >= 0) & ~tree, tree)
        art, hidden, leaves = (w.top(np.repeat(np.repeat(m, K, 0), K, 1)) for m in seen)
        got = coast.painted(art, self.wet, hidden | ~self.gin, leaves, room)
        got = np.where(self.gin, got, self.wet)
        self.say(round((got != self.wet).sum() * CELL**2), "m2 of the shore as painted")
        drawn = w.shapes(got, least=coast.SPECK).intersection(self.inside)
        self.water_ = join([self.water_.difference(self.inside), drawn]).buffer(0.3).buffer(-0.3)
        self.wet = w.grid(self.water_)

    def bridges(self) -> None:
        self.spans = [b for b in self.place.bridges if self.land.contains(LineString(b["line"]))]
        self.over = join(
            [
                LineString(b["line"]).buffer(b["wide"] / 2 + 0.6, cap_style="flat")
                for b in self.spans
            ]
        )

    # ---- the ground
    def ground(self) -> None:
        w, p = self.w, self.place
        self.seen_ground = self.visible() & ~w.grid(p.feet, SPILL)
        free = self.gin & ~self.wet & ~self.under

        def zones(*kinds: str) -> np.ndarray:
            return w.grid(join([z["shape"] for z in p.zones if z["kind"] in kinds])) & free

        self.squares = [
            {"name": s["name"], "shape": max(blocks.pieces(shape), key=lambda q: q.area)}
            for s in p.squares
            if (shape := s["shape"].intersection(self.inside)).area > 20
        ]
        forest = [t for t in p.trees if t[4]]
        size = float(np.mean([t[2] * woods.HIGH[t[3]] for t in forest])) if forest else 9.0
        self.tree = 6.4 / 0.85, size
        self.woods = zones("forest", "firs")
        town = join(
            [
                *(Polygon(k["line"]).buffer(0) for k in p.walls if k["closed"]),
                *(d["shape"] for d in p.parts),
                p.square,
            ]
        )
        around = p.plan["ground"] in ("grass", "forest", "garden")
        self.out = self.woods | (free & ~w.grid(town))
        self.green = zones("garden", "palms", "grass") & ~w.grid(p.street, 0.5)
        self.lawns = self.woods | (self.out & ~self.green & free if around else self.woods)
        self.crag = (self.bare(np.stack([w.gx, w.rise, w.gz], -1)) > 0.5) & free & ~self.woods
        streets = w.place["street_ground"] == "sand or earth"
        self.sand = ~self.green & ~self.lawns & (streets | self.out)
        self.meadow, self.fields = self.country()

    def drawn(self, at: np.ndarray) -> np.ndarray:
        return linear(self.place.ground.look(at[..., 0], at[..., 2]))

    def bare(self, at: np.ndarray) -> np.ndarray:
        """The rock of the drawing."""
        return self.place.ground.look(at[..., 0], at[..., 2], self.place.bare) / 255

    def shown(self) -> np.ndarray:
        """The page makes its own shadows, so the ground gets its colors from where the sun shines."""
        return super().shown() & (self.w.light > SUNNY)

    def country(self) -> tuple:
        """The usual color of the open land, and the fields of the plan as the page draws them: middle, half sizes, turn, color."""
        w, art = self.w, self.w.top(np.repeat(np.repeat(self.w.art, K, 0), K, 1))
        seen = self.seen_ground
        meadow = bright(art[seen & self.out], 0.4, (132, 148, 96))
        fields = []
        land = self.land.buffer(-3).difference(self.water_.buffer(5))
        for z in self.place.zones:
            if z["kind"] != "field":
                continue
            for row in patches(z["shape"].intersection(land)):
                tint = linear(bright(art[seen & w.grid(plot(row))], 0.4)) / linear(meadow)
                fields.append([*row, tint.round(3).tolist()])
        return meadow, fields

    # ---- houses
    def districts(self) -> None:
        w = self.w
        self.parts = [{"name": w.name, "look": w.place["style"], "box": None, "area": 0}]
        self.parts += [
            {
                "name": d["name"] or w.name,
                "look": d["style"],
                "own": (d["roof"] != "pitched", d["walls"]),
            }
            for d in self.place.parts
        ]

    def homes(self) -> None:
        p = self.place
        first = len(p.things) - len(p.trees) - len(p.rows)
        self.which = np.where(
            (self.w.own >= first) & (self.w.own < first + len(p.rows)), self.w.own - first + 1, 0
        )
        self.seen_by = np.bincount(self.which.ravel(), minlength=len(p.rows) + 1)
        self.rows = [
            self.home(n, r)
            for n, r in enumerate(p.rows, 1)
            if self.land.contains(Point(r["x"], r["z"]))
        ]
        for n, d in enumerate(p.parts, 1):
            rows = [r for r in self.rows if r["part"] == n]
            self.colored(rows, "wall", forms.rgb(d["wall_color"]))
            self.colored(rows, "roof", forms.rgb(d["roof_color"]))
        self.built = join(
            [
                Polygon(homes.corners([r["x"], r["z"], r["a"], r["deep"], r["front"]]))
                for r in self.rows
            ]
        )
        self.say(len(self.rows), "houses of the plan")

    def colored(self, rows: list, what: str, plan: tuple) -> None:
        """The colors of the walls or of the roofs of one district. The painter shows some only in the shade, so they get the usual color of the others."""
        known = [r[what] for r in rows if r[what]]
        usual = np.median(known, 0) if len(known) > 5 else np.array(plan, float)
        for r in rows:
            c = np.array(r[what] or np.minimum(255, usual * r["light"]))
            c = c * max(1, DIMMEST * usual.sum() / max(c.sum(), 1))
            r[what] = c.clip(0, 255).round().astype(int).tolist()

    def sunny(self, box: tuple) -> np.ndarray:
        return self.w.light[box] > SUNNY

    def lit(self) -> np.ndarray:
        return np.where(self.w.own < 0, self.w.light, np.nan)

    def home(self, n: int, r: dict) -> dict:
        row = {**r, "n": n, "part": r["part"] + 1, "ridge": 1}
        seen = self.seen_by[n] > 60  # else other houses hide it
        roof, wall = self.inside_outline(row) if seen else (None, None)
        return {**row, "roof": roof, "wall": wall}

    # ---- small things
    def small(self) -> None:
        p, here = self.place, self.land.buffer(-1)
        self.things = [t for t in (*self.walls(), *self.domes()) if here.contains(Point(t["at"]))]
        self.fence = np.zeros(self.w.shape, bool)
        dry = here.difference(self.water_)
        trees = [t for t in p.trees if dry.contains(Point(t[:2]))]
        self.trees = [t[:4] for t in trees if not t[4]]
        self.forest = [t[:4] for t in trees if t[4]]
        self.seen_trees = self.trees[:]
        self.piers = [
            [*(np.round(e, 1).tolist() for e in q["line"]), round(q["wide"], 1)]
            for q in p.piers
            if here.contains(LineString(q["line"]))
        ]
        self.boats = [
            [
                round(s["at"][0], 1),
                round(s["at"][1], 1),
                round(-math.radians(s["turn"]), 2),
                round(s["long"] / 8.8, 2),
                2,
            ]
            for s in p.ships
            if here.contains(Point(s["at"]))
        ]

    def walls(self) -> list:
        """All walls but the main one, in pieces."""
        out, first = [], main_wall(self.place)
        for w in self.place.walls:
            if w is first:
                continue
            stuff = {"on": "stone", "color": w["color"]}
            body = {
                "shape": "body",
                "at": [0, 0],
                "h": w["high"],
                "rows": 0,
                "trim": False,
                "wall": stuff,
                "lid": stuff,
            }
            for piece in self.place.pieces(w):
                a, b = np.array(piece.coords[0]), np.array(piece.coords[-1])
                turn, long = math.atan2(*(b - a)[::-1]) + math.pi / 2, round(piece.length, 1)
                part = {**body, "w": long, "d": w["thick"]}
                out.append(
                    _small("garden wall", (a + b) / 2, turn, [long, w["thick"], w["high"]], part)
                )
            for x, z, a, side, tall in w["towers"]:
                part = {**body, "w": side, "d": side, "h": tall} | (
                    {"sides": 16, "r": side / 2} if w["round"] else {}
                )
                out.append(_small("garden wall", (x, z), a, [side, side, tall], part))
            out += [_gate(g, w, stuff) for g in w["gates"]]
        return out

    def domes(self) -> list:
        """The domes on the flat roofs of ordinary houses."""
        out = []
        for r in self.rows:
            if r["roof"] is not None and self.place.rows[r["n"] - 1]["roof"] == "dome":
                size = 0.36 * min(r["front"], r["deep"])
                part = {
                    "shape": "dome",
                    "at": [0, 0],
                    "r": size,
                    "h": size,
                    "y": r["eave"],
                    "color": _code(r["roof"]),
                }
                out.append(
                    _small("dome", (r["x"], r["z"]), r["a"], [2 * size, 2 * size, size], part)
                )
        return out

    # ---- streets
    def streets(self, names: list) -> list:
        """The streets of the plan with their names. Then the other long ways get one."""
        out, lines = [], []
        for s in self.place.streets:
            line = s["line"].intersection(self.land)
            if s["name"] and line.length > 10:
                line = max(blocks.pieces(line, "LineString"), key=lambda q: q.length)
                points = [[round(float(v), 1) for v in q] for q in line.segmentize(12).coords]
                out.append({"name": s["name"], "line": points, "wide": round(s["wide"], 1)})
                lines.append(line.buffer(9))
        known, free = join(lines), [n for n in names if n not in {s["name"] for s in out}]
        more = super().streets([str(i) for i in range(len(self.edges))])
        more = [
            s
            for s in more
            if (q := LineString(s["line"])).difference(known).length > 0.7 * q.length
        ]
        return out + [{**s, "name": n} for s, n in zip(more, free, strict=False)]


def _code(color: Any) -> str:
    return "#" + "".join(f"{int(v):02x}" for v in color)


def _gate(g: dict, wall: dict, stuff: dict) -> dict:
    """An arch in a wall, as large as in the drawing for the painter (Planned.wall_bodies)."""
    size = [g["wide"] + 2.4, 2 * wall["thick"], 1.15 * wall["high"]]
    part = kit.SHAPES["arch"]({"size": size, "count": 1}, kit.Look(stuff, stuff, None))
    turn = math.atan2(g["along"][1], g["along"][0]) + math.pi / 2
    return _small("garden wall", g["at"], turn, size, {**part, "at": [0, 0]})


def _small(kind: str, at: Any, turn: float, size: list, part: dict) -> dict:
    return {
        "kind": kind,
        "at": [round(float(v), 1) for v in at],
        "a": round(float(turn), 4),
        "size": [round(float(v), 1) for v in size],
        "parts": [{k: round(v, 2) if isinstance(v, float) else v for k, v in part.items()}],
    }
