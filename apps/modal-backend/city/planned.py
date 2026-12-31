"""A plan (layout.py) -> where everything stands, in meters. The map from above, the picture for the painter and the walk all come from these numbers.

A language model makes small mistakes: a tower stands in the river, a street ends before the square, a bridge is missing. Each of them has one general repair here.

World: x to the east, y up, z to the south (fit.Camera). The plan counts y to the north.
"""

import math
import random
import re
from collections.abc import Callable, Sequence
from itertools import pairwise
from typing import Any

import cv2
import numpy as np
import shapely
from scipy import ndimage as nd
from shapely import affinity
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import nearest_points

from city import blocks, crafts, entrances, forms, kit, pictures, small, woods
from city.areas import AREAS
from city.drawn import Ground
from city.fit import Camera
from city.homes import corners, doors
from city.layout import GROUNDS, STEEP
from city.pack import pack
from city.painted import join, parts, raster

TILT, FOV, SIZE = 38.0, 24.0, (1664, 928)  # the painter's camera and the size of the picture
FAR = (
    529.3  # usual meters from the painter to the middle of the picture. It then is 400 m wide there
)
EDGE = 0.035  # share of the picture that stays free at each side of all that people built
ZERO, SPAN = (
    np.array([-468.0, -702.0]),
    (936.0, 1092.0),
)  # the land that is drawn: x and z of its corner, width and depth
SHEET = [(-400, -300), (400, -300), (400, 600), (-400, 600)]  # what a plan shows (layout.py)
STEP, SCALE = (
    3.0,
    4,
)  # meters from one height to the next one, pixels of the ground picture for each meter
STOREY, LARGE = (
    2.65,
    1.2,
)  # meters of a floor, and how much larger the houses are than the usual ones of pack.py
SPANNED = 60.0  # meters of water that a street can cross on a bridge
CLIMB, BANK = 0.2, 1.1  # meters up on each meter of a street, and of the bank beside it
HOUSE_SLOPE = 0.3
HOLD = 0.55  # meters up on one meter: grass grows on this, and snow stays on more
LANE = 2.5  # meters: people walk where it is this wide
PLANTS = {  # ground: meters between the trees, what grows there, its size, and if it is a closed forest
    "forest": (6.4, (woods.ROUND, woods.ROUND, woods.FIR), (1.2, 1.9), True),
    "firs": (5.6, (woods.FIR,), (1.1, 1.7), True),
    "palms": (9.0, (woods.PALM,), (0.9, 1.4), False),
    "garden": (12.0, (woods.ROUND, woods.SLIM), (0.6, 1.0), False),
}
GREEN = (*PLANTS, "field")  # no houses stand on this ground
SHUT = ("forest", "firs", "field")  # and nobody walks on this ground
WATER, STREET, SQUARE = (74, 132, 150), (222, 205, 170), (232, 216, 184)
KIND = {n: v[0] for n, v in AREAS.items()}
WOODS = {"forest": "woods", "firs": "woods", "garden": "green", "palms": "green"}


def camera(distance: float, k: int = 1) -> Camera:
    return Camera(TILT, FOV, SIZE[0] * k, SIZE[1] * k, distance)


def unit(v: Any) -> np.ndarray:
    return np.asarray(v, float) / max(1e-9, float(np.linalg.norm(v)))


def dye(thing: dict, usual: tuple) -> tuple:
    """The color of a thing in the plan. An older plan has none."""
    return forms.rgb(thing["color"]) if thing.get("color") else usual


def metal(look: str) -> bool:
    """Is the bridge itself of metal? A stone bridge with brass lamps is not."""
    of = rf"(?:{crafts.METAL.pattern}|\b(?:iron|steel)\b)"
    span = r"(?:\w*bridge|span|arches|deck)"
    return bool(
        re.search(
            rf"{of}(?: arch(?:ed)?)? {span}\b|\b{span} (?:made )?of (?:\w+ )?{of}|^(?:\w+ )?{of}$",
            look.lower(),
        )
    )


def lines(shape: Any) -> list:
    return blocks.pieces(
        shapely.line_merge(shape) if shape.geom_type == "MultiLineString" else shape, "LineString"
    )


def grid_of(shape: Any, step: float = STEP) -> np.ndarray:
    """Which points of the land lie in this shape."""
    size = (round(SPAN[1] / step) + 1, round(SPAN[0] / step) + 1)
    return raster(shape, ZERO - step / 2, size, step)


def shape_of(grid: np.ndarray) -> Any:
    """Points of the land -> a shape around them."""
    found, tree = cv2.findContours(grid.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    out, holes = [], []
    for line, (_, _, _, inside) in zip(found, tree[0] if len(found) else [], strict=False):
        p = line[:, 0] * STEP + ZERO
        one = Polygon(p).buffer(0) if len(p) > 3 else MultiPoint(p).convex_hull
        (out if inside < 0 else holes).append(one.buffer(STEP / 2 * (1 if inside < 0 else -1)))
    return join(out).difference(join(holes))


def gentle(s: np.ndarray, h: np.ndarray, fixed: np.ndarray, most: float = CLIMB) -> np.ndarray:
    """The heights of a street: near to the land, and nowhere steeper than most. s: meters along it. fixed: places that keep their height. When these leave no other way it is as steep as it must be."""
    away, a = np.abs(s[:, None] - s[None]), np.flatnonzero(fixed)
    up, far = np.abs(h[a][:, None] - h[a][None]), away[np.ix_(a, a)]
    k = max(most, float(np.max(up[far > 0] / far[far > 0], initial=0)))
    calm = ((h - k * away).max(1) + (h + k * away).min(1)) / 2
    return np.clip(calm, (h[a] - k * away[:, a]).max(1), (h[a] + k * away[:, a]).min(1))


def framed(points: np.ndarray) -> tuple[float, list[float]]:
    """How far away the painter hangs, and by how much the place moves (x, z), so that these points fill the picture."""
    move, far, size = np.zeros(2), FAR, np.array(SIZE)
    for _ in range(40):
        cam = camera(far)
        s = cam.see(np.add(points, (move[0], 0, move[1])))[:, :2]
        off = (s.min(0) + s.max(0)) / 2 - size / 2
        move -= off * far / cam.f / (1, math.sin(math.radians(TILT)))
        full = float((np.ptp(s, 0) / size).max() / (1 - 2 * EDGE))
        far = float(np.clip(far * full**0.7, 0.45 * FAR, 1.6 * FAR))
    return round(far, 1), (np.round(move / STEP) * STEP).tolist()


class Planned:
    """One planned place. Each step reads what the steps before it wrote."""

    def __init__(self, draft: dict):
        self.plan, self.move = draft["plan"], np.array(draft.get("move", (0, 0)), float)
        self.distance = float(draft.get("distance", FAR))
        self.cam = camera(self.distance)
        self.rng, self.dice = random.Random(1), np.random.default_rng(1)
        self.land()
        self.fortify()
        self.stand()
        self.moor()
        self.network()
        self.grade()
        self.quarters()
        self.rows = draft["houses"] if "houses" in draft else self.settle()
        self.trees = draft["trees"] if "trees" in draft else self.grow()
        self.paint()
        self.things = self.bodies()

    # ---- the plan in this world
    def xz(self, line: Sequence) -> list[tuple[float, float]]:
        return [
            (float(p[0]) + self.move[0], self.move[1] - float(p[1])) for p in line if len(p) > 1
        ]

    def area(self, line: Sequence) -> Any:
        p = self.xz(line)
        return Polygon(p).buffer(0) if len(p) > 2 else Polygon()

    def height(self, x: Any, z: Any) -> np.ndarray:
        """Meters of the ground at these places."""
        z, x = np.broadcast_arrays(np.asarray(z, float), np.asarray(x, float))
        at = np.stack([z.ravel() - ZERO[1], x.ravel() - ZERO[0]]) / STEP
        return nd.map_coordinates(self.rise, at, order=1, mode="nearest").reshape(x.shape)

    # ---- 1. land and water
    def land(self) -> None:
        p = self.plan
        self.sheet = self.area(SHEET)
        hills = join([self.area(h["outline"]) for h in p["hills"]])
        seas = [w for w in p["waters"] if w["kind"] != "river"]
        rivers = [w for w in p["waters"] if w["kind"] == "river" and len(w["line"]) > 1]
        lakes = [self.area(w["line"]).difference(hills) for w in seas]  # an island is a hill
        flows = [LineString(self.xz(w["line"])).buffer(max(4.0, w["wide"]) / 2) for w in rivers]
        still = join(lakes)
        self.still, self.rivers = still, join(flows)
        self.dyed = [(q, dye(w, WATER)) for q, w in zip(lakes + flows, seas + rivers, strict=True)]
        self.water = join([still, *flows])
        self.zones = [{**z, "shape": self.area(z["outline"])} for z in p["zones"]]
        self.squares = [
            {"name": s["name"], "shape": self.area(s["outline"]).difference(self.water.buffer(1))}
            for s in p["squares"]
        ]
        self.squares = [s for s in self.squares if s["shape"].area > 30]
        self.streets = [
            {
                "name": s["name"],
                "line": LineString(self.xz(s["line"])),
                "wide": float(np.clip(s["wide"], 4, 14)),
            }
            for s in p["streets"]
            if len(s["line"]) > 1
        ]
        self.rise = self.heights()

    def heights(self) -> np.ndarray:
        """Meters above the flat ground at each point of the land."""
        shape = grid_of(Polygon()).shape
        rise = np.zeros(shape)
        ribs = 0.72 + 0.45 * (1 - np.abs(self.noise(shape, 26))) + 0.12 * self.noise(shape, 9)
        tops = 0.85 + 0.2 * self.noise(shape, 50)
        for h in self.plan["hills"]:
            high = float(np.clip(h["high"], 1, 200))
            inside = np.pad(grid_of(self.area(h["outline"])), 1)
            slope = nd.distance_transform_edt(inside)[1:-1, 1:-1] * STEP * STEEP[h["side"]]
            if (
                high > 45 and h["side"] != "cliff"
            ):  # a mountain has ribs, gullies and more than one top
                slope, high = slope * ribs, high * tops
            rise = np.maximum(rise, np.minimum(high, slope))
        rise = nd.gaussian_filter(rise, 0.7)
        if self.water.is_empty:
            return rise
        shore = nd.distance_transform_edt(~grid_of(self.water)) * STEP
        return np.minimum(rise, 1.5 * np.maximum(0, shore - STEP))

    def noise(self, shape: tuple, cells: int) -> np.ndarray:
        """Soft spots about this many points apart, mostly from -1 to 1."""
        a = nd.gaussian_filter(self.dice.normal(size=shape), cells / 3)
        return np.clip(a / (2 * a.std()), -1.2, 1.2)

    # ---- 2. walls with towers and gates
    def fortify(self) -> None:
        self.walls = []
        for w in self.plan["walls"]:
            line = [np.array(p) for p in self.xz(w["line"])]
            if len(line) < 2:
                continue
            gates = []
            for g in w["gates"]:
                wide = float(np.clip(g["wide"], 4, 12))
                line, at, along = _opened(line, w["closed"], np.array(self.xz([g["at"]])[0]), wide)
                gates.append({"name": g["name"], "at": at, "along": along, "wide": wide})
            self.walls.append(self.wall(w, np.array(line), gates))

    def wall(self, w: dict, line: np.ndarray, gates: list) -> dict:
        closed = bool(w["closed"]) and len(line) > 2
        ring = np.vstack([line, line[:1]]) if closed else line
        inner = Polygon(line).buffer(0) if closed else Point(self.move).buffer(1)
        high = float(np.clip(w["high"], 4, 14))
        for g in gates:
            out = np.array([g["along"][1], -g["along"][0]])
            away = [inner.distance(Point(g["at"] + out * s)) for s in (4, -4)]
            g["out"] = out if away[0] >= away[1] else -out
        towers = []
        for i, p in enumerate(line):
            a, b = (
                line[i - 1] if closed or i else p,
                line[(i + 1) % len(line)] if closed or i + 1 < len(line) else p,
            )
            if not self.water.buffer(2).contains(Point(p)):
                towers.append([*p, math.atan2(*(b - a)[::-1]), 8.0, 1.35 * high])
        return {
            **{k: w[k] for k in ("name", "look", "color")},
            "line": line,
            "ring": ring,
            "closed": closed,
            "high": high,
            "thick": 3.0,
            "gates": gates,
            "towers": towers,
            "round": "square" not in w["look"].lower(),
        }

    def ramparts(self, room: float) -> Any:
        """The ground of all walls and towers, and this much beside them."""
        got = [LineString(w["ring"]).buffer(w["thick"] / 2 + room) for w in self.walls]
        return join(
            got + [Point(t[:2]).buffer(t[3] / 2 + room) for w in self.walls for t in w["towers"]]
        )

    # ---- 3. landmarks
    def free(self, shape: Any, at: Any, bad: Callable, most: float = 45.0) -> np.ndarray:
        """The nearest place where this shape stands free. bad: square meters of it that something else has."""
        best = None
        for r in np.arange(0, most, 3.0):
            for a in np.arange(16 if r else 1) * math.pi / 8:
                p = np.asarray(at) + r * np.array([math.cos(a), math.sin(a)])
                cost = bad(affinity.translate(shape, *p))
                if cost < 0.02 * shape.area:
                    return p
                if best is None or cost < best[0]:
                    best = cost, p
        return best[1]

    def across(self, at: Any) -> Any:
        """All ground on the other side of the closed walls."""
        towns = [Polygon(w["line"]).buffer(0) for w in self.walls if w["closed"]]
        around = Point(at).buffer(400)
        return join([around.difference(t) if t.contains(Point(at)) else t for t in towns])

    def stand(self) -> None:
        """Each landmark at its place, or at the nearest one without water, wall, street and other landmarks."""
        self.marks = []
        taken = join([self.water.buffer(1.5), self.ramparts(1.0)])
        ways = join([s["line"].buffer(s["wide"] / 2, cap_style="flat") for s in self.streets])
        for m in self.plan["landmarks"]:
            if not m["parts"]:
                continue
            m = {**m, "parts": entrances.hung(m["parts"])}
            body, want = kit.walled(forms.whole(m), m["parts"]), self.xz([m["at"]])[0]
            fine = crafts.grown({**m, "parts": kit.lit(m["parts"])})
            foot = _foot(body.q)
            near = Point(want).buffer(60 + math.sqrt(foot.area))
            hard, soft = (
                join([taken, self.across(want)]).intersection(near),
                ways.intersection(near),
            )
            at = self.free(
                foot,
                want,
                lambda s, h=hard, w=soft: s.intersection(h).area + s.intersection(w).area,
            )
            self.marks.append(
                {
                    "name": m["name"],
                    "look": m["look"],
                    "parts": m["parts"],
                    "plain": body,  # as the plan has it: its place and its ground come from here
                    "body": kit.walled(forms.whole({**m, "parts": fine}), m["parts"]),
                    "at": at,
                    "foot": affinity.translate(foot, *at),
                    "high": float(body.q[..., 1].max()),
                    "turn": math.radians(m["turn"]),
                }
            )
            taken = join([taken, self.marks[-1]["foot"].buffer(2)])
        self.feet = join([m["foot"] for m in self.marks])
        self.fronts = join([_front(m) for m in self.marks])

    # ---- 4. piers and ships
    def moor(self) -> None:
        self.piers, self.ships, dry = (
            [],
            [],
            shapely.box(-470, -710, 470, 400).difference(self.water),
        )
        for p in self.plan["piers"]:
            ends = [np.array(e) for e in self.xz(p["ends"])]
            if len(ends) < 2 or self.water.is_empty:
                continue
            a, b = sorted((ends[0], ends[-1]), key=lambda e: dry.distance(Point(e)))
            if dry.distance(Point(a)) > 25 or not self.water.contains(Point(b)):
                continue
            a = np.array(nearest_points(dry.buffer(-2), Point(a))[0].coords[0])
            self.piers.append({"line": (a, b), "wide": float(np.clip(p["wide"], 2.4, 10))})
        taken = join([LineString(p["line"]).buffer(p["wide"] / 2 + 1) for p in self.piers])
        for s in self.plan["ships"]:
            long, want = float(np.clip(s["long"], 5, 30)), self.xz([s["at"]])[0]
            hull = Polygon(corners([0, 0, -math.radians(s["turn"]), long, 0.32 * long]))
            here = taken
            at = self.free(
                hull,
                want,
                lambda q, t=here: q.difference(self.water).area + q.intersection(t).area,
                90,
            )
            hull = affinity.translate(hull, *at)
            if hull.difference(self.water).area < 0.05 * hull.area:
                self.ships.append({"at": at.tolist(), "turn": float(s["turn"]), "long": long})
                taken = join([taken, hull.buffer(1.5)])

    # ---- 5. streets that hang together, and bridges
    def network(self) -> None:
        for b in self.plan["bridges"]:  # a bridge that no street uses gets one
            line = self.xz(b["ends"])
            if len(line) > 1 and all(
                s["line"].distance(LineString(line).centroid) > 10 for s in self.streets
            ):
                self.streets.append({"name": b["name"], "line": LineString(line), "wide": 6.0})
        self.streets = [{**s, "line": p} for s in self.streets for p in self.dry(s["line"])]
        self.hang()
        self.bridges = self.spans()
        self.street = join([s["line"].buffer(s["wide"] / 2) for s in self.streets]).difference(
            self.feet
        )
        self.square = join([s["shape"] for s in self.squares])

    def dry(self, line: LineString) -> list:
        """No street goes through the sea: only its parts on land, when no bridge is that long."""
        wet = [p for p in lines(line.intersection(self.water)) if p.length > SPANNED]
        return (
            [p for p in lines(line.difference(join([w.buffer(1) for w in wet]))) if p.length > 5]
            if wet
            else [line]
        )

    def hang(self) -> None:
        """Short lanes: first between streets, squares and gates, then to each landmark and pier."""
        gates = [
            LineString([g["at"] - 6 * g["out"], g["at"] + 6 * g["out"]])
            for w in self.walls
            for g in w["gates"]
        ]
        net = join(
            [
                *(s["line"].buffer(s["wide"] / 2 + 1) for s in self.streets),
                *(s["shape"].buffer(1) for s in self.squares),
                *(g.buffer(2) for g in gates),
            ]
        )
        for _ in range(60):
            main, *rest = parts(net) or [None]
            lane = min((self.lane(main, r) for r in rest), key=self.effort, default=None)
            if lane is None or not self.add(lane):
                break
            net = join([net, lane.buffer(3.5)])
        ends = [m["foot"] for m in self.marks] + [Point(p["line"][0]).buffer(2) for p in self.piers]
        for end in ends:
            net = net or (
                join([end.buffer(8)]).difference(end.buffer(4))
            )  # a place without any street
            lane = self.lane(net, end)
            if lane.length > 2.5 and self.add(lane):
                net = join([net, lane.buffer(3.5)])

    def add(self, lane: LineString) -> bool:
        if self.effort(lane) > 400:
            return False
        if lane.length > 0.5:
            self.streets.append({"name": "", "line": lane, "wide": 5.0})
        return True

    def effort(self, lane: Any) -> Any:
        """Meters. A meter over water counts for four, and no bridge is longer than SPANNED."""
        wet = shapely.length(shapely.intersection(lane, self.water))
        return np.where(wet > SPANNED, 9999.0, shapely.length(lane) + 3 * wet)

    def lane(self, main: Any, other: Any) -> LineString:
        """The easiest straight way between the two, on the same side of each wall."""
        main = main.difference(self.across(other.representative_point()).buffer(3))
        if main.is_empty:
            return LineString([(0, 0), (9999, 0)])
        ways = shapely.shortest_line(
            shapely.points(shapely.get_coordinates(main.segmentize(5))), other
        )
        return ways[int(np.argmin(self.effort(ways)))]

    def spans(self) -> list:
        """One bridge for each place where a street crosses water. The plan gives its name."""
        planned = [
            (
                LineString(self.xz(b["ends"])).centroid,
                b["name"],
                dye(b, small.STONE),
                metal(b.get("look") or ""),
            )
            for b in self.plan["bridges"]
            if len(b["ends"]) > 1
        ]
        out: list[dict] = []
        for s in self.streets:
            for piece in lines(s["line"].intersection(self.water)):
                a, b = (np.array(piece.coords[k]) for k in (0, -1))
                middle, way = Point((a + b) / 2), unit(b - a)
                if piece.length < 1.5 or any(
                    middle.distance(LineString(o["line"])) < 6 for o in out
                ):
                    continue
                far, name, color, cast = min(
                    ((middle.distance(c), *own) for c, *own in planned),
                    default=(99, "", None, False),
                )
                own = f"{s['name']} Bridge" if s["name"] else "Bridge"
                line = [(a - 2.5 * way).tolist(), (b + 2.5 * way).tolist()]
                out.append(
                    {
                        "name": name if far < 25 else own,
                        "color": color if far < 25 else small.STONE,
                        "line": line,
                        "wide": min(11.0, s["wide"] + 1),
                        **({"metal": True} if cast and far < 25 else {}),
                    }
                )
        return out

    # ---- 6. level ground
    def grade(self) -> None:
        """A landmark and a square stand on level ground, and a person can walk up each street."""
        done = np.zeros(self.rise.shape, bool)
        for m in self.marks:
            on = grid_of(m["foot"].buffer(1.6 * STEP))
            m["up"] = float(np.quantile(self.rise[on], 0.7)) if on.any() else 0.0
            self.rise[on], done = m["up"], done | on
        soft = np.zeros_like(done)
        for s in self.squares:
            on = grid_of(s["shape"].buffer(STEP)) & ~done
            if on.any():
                self.rise[on] = np.median(self.rise[on])
            soft |= on
        for s in self.streets:
            soft |= self.climb(s, done | soft)
        if soft.any() and self.rise.max() > 0:
            away, at = nd.distance_transform_edt(~soft, return_indices=True)
            level, bank = self.rise[tuple(at)], BANK * np.maximum(0, away - 1) * STEP
            banked = np.clip(self.rise, level - bank, level + bank)
            self.rise = np.where(done, self.rise, banked)
        steep = np.hypot(*np.gradient(self.rise, STEP)) > HOUSE_SLOPE
        self.steep = shape_of(steep)

    def climb(self, street: dict, done: np.ndarray) -> np.ndarray:
        """The ground of one street. done: points that have their height already. Returns the points that it takes."""
        line = street["line"]
        on = grid_of(line.buffer(street["wide"] / 2 + 1.5, cap_style="flat")) & ~done
        s = np.linspace(0, line.length, max(2, math.ceil(line.length / 2.0)))
        p = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
        h, (i, j) = self.height(p[:, 0], p[:, 1]), np.round((p - ZERO) / STEP).astype(int).T[::-1]
        if not on.any() or h.max() < 0.05:
            return on
        ok = (i >= 0) & (j >= 0) & (i < done.shape[0]) & (j < done.shape[1])
        fixed = np.zeros(len(s), bool)
        fixed[ok] = done[i[ok], j[ok]]
        fixed[[0, -1]] = True
        h = gentle(s, h, fixed)
        at = np.argwhere(on)[:, ::-1] * STEP + ZERO
        self.rise[on] = np.interp(shapely.line_locate_point(line, shapely.points(at)), s, h)
        return on

    # ---- 7. houses
    def quarters(self) -> None:
        """The districts. Land inside a closed wall that no district has goes to the nearest one."""
        self.green = join([z["shape"] for z in self.zones if z["kind"] in GREEN])
        self.parts = [{**d, "shape": self.area(d["outline"])} for d in self.plan["districts"]]
        self.parts = [d for d in self.parts if d["shape"].area > 60]
        town = join([Polygon(w["line"]).buffer(0) for w in self.walls if w["closed"]])
        if town.is_empty or not self.parts:
            return
        used = [d["shape"] for d in self.parts] + [self.street.buffer(1), self.square, self.green]
        for piece in parts(town.buffer(-5).difference(join(used))):
            if piece.area > 60:
                d = min(self.parts, key=lambda d: d["shape"].distance(piece))
                d["shape"] = join([d["shape"], piece.buffer(0.1)])

    def view(self) -> Polygon:
        """The ground where the picture shows a whole house."""
        x, y = EDGE * SIZE[0], EDGE * SIZE[1]
        u, v = np.array([(x, y), (SIZE[0] - x, y), (SIZE[0] - x, SIZE[1] - y), (x, SIZE[1] - y)]).T
        low, high = self.cam.ground(u, v), self.cam.ground(u, v, 11.0)
        return Polygon(np.vstack([high[:2], low[2:]])[:, [0, 2]])

    def settle(self) -> list:
        """Houses in all districts, side by side as in an old town."""
        rows, view = [], self.view()
        closed = join(
            [
                self.street.buffer(0.8),
                self.square.buffer(1),
                self.water.buffer(4),
                self.feet.buffer(3.5),
                self.fronts,
                self.ramparts(4.5),
                self.green.buffer(0.5),
                self.steep.buffer(1),
            ]
        )
        for n, d in enumerate(self.parts):
            room = d["shape"].intersection(view).difference(closed).buffer(-0.5).buffer(0.5)
            got = [r for piece in parts(room) if piece.area > 45 for r in self.block(piece)]
            free = room.buffer(0.6)
            got = [r for r in got if free.contains(Polygon(corners([*r[:3], r[4], r[3]])))]
            closed = join(
                [
                    closed,
                    *(Polygon(corners([x, z, a, deep, f])).buffer(0.8) for x, z, a, f, deep in got),
                ]
            )
            share = float(np.clip(d["dense"], 0.15, 1)) ** 0.7
            rows += [self.house(n, d, *r) for r in got if self.rng.random() < share]
        return self.reached(rows)

    def reached(self, rows: list) -> list:
        """The houses with a door that people can walk to. The others were in a closed yard: it stays empty."""
        built = join([Polygon(_box(r)) for r in rows]).buffer(0.35)
        shut = join([z["shape"] for z in self.zones if z["kind"] in SHUT])
        no = join([built, self.water.buffer(1.5), self.feet, self.ramparts(0), shut, self.steep])
        open_ = self.view().difference(no).buffer(-LANE / 2).buffer(LANE / 2)
        ways = join([p for p in parts(open_) if p.intersects(self.street)])
        kept = doors([{**r, "ridge": 1, "row": r} for r in rows], ways, 6.0, 6.0)
        return [r["row"] for r in kept]

    def block(self, piece: Polygon) -> list:
        """One block, cut by lanes, with a row of houses along each side."""
        small_ = affinity.scale(piece, 1 / LARGE, 1 / LARGE, origin=(0, 0))
        whole = Polygon(small_.exterior)
        cuts = (
            blocks.cut(whole, self.rng, deep=24.0, lane=(2.7, 3.4)) if whole.area > 900 else [whole]
        )
        out = []
        for c in cuts:
            for p in parts(c.intersection(small_).buffer(0)):
                out += [
                    (x * LARGE, z * LARGE, a, f * LARGE, deep * LARGE)
                    for x, z, a, f, deep in pack(p, self.rng)
                ]
        return out

    def house(
        self, n: int, d: dict, x: float, z: float, a: float, front: float, deep: float
    ) -> dict:
        floors = int(np.clip(round(d["floors"] + self.rng.uniform(-0.7, 0.7)), 1, 6))
        steep = self.rng.uniform(0.85, 1.25) * min(1, 6.4 / deep) if d["roof"] == "pitched" else 0
        return {
            "x": round(x, 2),
            "z": round(z, 2),
            "a": round(a, 4),
            "front": round(front, 2),
            "deep": round(deep, 2),
            "floors": floors,
            "eave": round(floors * STOREY + 0.14, 2),
            "rise": round(steep, 3),
            "roof": d["roof"],
            "part": n,
            "light": round(self.rng.uniform(0.9, 1.07), 2),
        }

    # ---- 8. trees
    def open(self) -> np.ndarray:
        """Each meter of the land where a tree can stand."""
        built = join([Polygon(_box(r)) for r in self.rows])
        stop = [
            self.street.buffer(2),
            self.square.buffer(1),
            self.water.buffer(2),
            self.feet.buffer(4),
            self.fronts,
        ]
        no = grid_of(join([*stop, built.buffer(1.5), self.ramparts(3)]), 1.0)
        return grid_of(self.cam_land(), 1.0) & ~no

    def grow(self) -> list:
        """Rows: x, z, size, kind of the page, 1 in a closed forest."""
        ground, out = self.open(), []
        for z in self.zones:
            if z["kind"] not in PLANTS:
                continue
            apart, kinds, size, closed = PLANTS[z["kind"]]
            room = grid_of(z["shape"], 1.0) & ground
            apart = max(apart, math.sqrt(room.sum() / 1500))  # a very large forest gets fewer trees
            for x, y in woods.spots(np.kron(room, np.ones((2, 2), bool)), apart, self.dice) + ZERO:
                one = float(self.dice.uniform(*size))
                kind = int(self.dice.choice(kinds))
                out.append(
                    [round(float(x), 1), round(float(y), 1), round(one, 2), kind, int(closed)]
                )
            ground &= ~grid_of(z["shape"], 1.0)
        return out

    def cam_land(self) -> Polygon:
        """The land that the picture shows, and a little around it."""
        u, v = np.array(
            [(-90, -60), (SIZE[0] + 90, -60), (SIZE[0] + 90, SIZE[1] + 60), (-90, SIZE[1] + 60)]
        ).T
        return Polygon(self.cam.ground(u, v)[:, [0, 2]])

    # ---- 9. the ground from above
    def paint(self) -> None:
        """Its colors, its kinds of area (areas.py), and how much of each place is bare rock (255: all)."""
        size = (round(SPAN[1] * SCALE), round(SPAN[0] * SCALE))
        p, kinds = np.zeros((*size, 3), np.uint8), np.zeros(size, np.uint8)
        bare, hold = np.zeros(size, np.uint8), np.full(size, HOLD, np.float32)
        p[:] = land = np.array(forms.rgb(GROUNDS[self.plan["ground"]]))
        for h in self.plan["hills"]:
            _fill(p, self.area(h["outline"]), forms.rgb(GROUNDS[h["ground"]]))
            _fill(bare, self.area(h["outline"]), 255 * (h["ground"] == "rock"))
            _fill(hold, self.area(h["outline"]), HOLD + 0.4 * (h["ground"] == "snow"))
        for z in self.zones:
            _fill(p, z["shape"], forms.rgb(GROUNDS[z["kind"]]))
            _fill(kinds, z["shape"], KIND[WOODS.get(z["kind"], "outside")])
            _fill(bare, z["shape"], 0)
        steep = np.hypot(*np.gradient(self.rise, STEP)).astype(np.float32)
        rock = np.clip((cv2.resize(steep, size[::-1]) - hold) / 0.3, 0, 1)[..., None]
        p[:] = p * (1 - rock) + np.array(forms.rgb(GROUNDS["rock"])) * rock
        bare = np.maximum(bare, (rock[..., 0] * 255).astype(np.uint8))
        town = join([d["shape"] for d in self.parts])
        town = town.difference(join([self.water, self.green, self.steep]))
        for shape, color in (
            (town, (land * 0.3 + np.array(STREET) * 0.7).tolist()),
            (self.street, STREET),
            (self.square, SQUARE),
        ):
            _fill(p, shape, color)
            _fill(kinds, shape, KIND["ground"])
            _fill(bare, shape, 0)
        for shape, color in self.dyed:
            _fill(p, shape, color)
        _fill(kinds, self.water, KIND["water"])
        self.ground = Ground(ZERO, STEP, self.rise, p, SCALE)
        self.kinds, self.bare = kinds, bare

    # ---- 10. all bodies, for the drawing
    def bodies(self) -> list:
        out = [
            pictures.Thing(
                "large",
                m["name"],
                np.add(m["body"].q, (m["at"][0], m["up"], m["at"][1])),
                m["body"].colors,
            )
            for m in self.marks
        ]
        out += self.wall_bodies()
        for b in self.bridges:
            wide, stone = b["wide"], b["color"]
            deck = forms.slab(*b["line"], wide, 0.4, 1.7, stone)
            side = [
                forms.slab(*_beside(b["line"], s * wide / 2), 0.5, 1.7, 2.7, stone) for s in (-1, 1)
            ]
            out.append(self.thing("bridge", b["name"], small.join(deck, *side), up=0))
        for p in self.piers:
            out.append(
                self.thing(
                    "boats", "pier", forms.slab(*p["line"], p["wide"], 0, 1.3, (150, 112, 76)), up=0
                )
            )
        for s in self.ships:
            q, c = small.boat()
            out.append(
                self.thing(
                    "boats",
                    "ship",
                    small.turned((q * s["long"] / 10.5, c), s["turn"], *s["at"]),
                    up=0,
                )
            )
        for r in self.rows:
            d = self.parts[r["part"]]
            wall, roof = (
                tuple(min(255, v * r["light"]) for v in forms.rgb(d[k]))
                for k in ("wall_color", "roof_color")
            )
            q = small.turned(forms.house(r, wall, roof), 90 - math.degrees(r["a"]), r["x"], r["z"])
            foot = np.array(corners([r["x"], r["z"], r["a"], r["deep"], r["front"]]))
            out.append(self.thing("houses", "house", q, float(self.height(*foot.T).min())))
        for x, z, size, kind, closed in self.trees:
            q = small.turned(forms.grown(kind, size), 0, x, z)
            out.append(
                self.thing("woods" if closed else "green", "tree", q, float(self.height(x, z)))
            )
        return out

    def wall_bodies(self) -> list:
        out = []
        for w in self.walls:
            color, high = forms.rgb(w["color"]), w["high"]
            for piece in self.pieces(w):
                for p, q in pairwise(np.array(piece.segmentize(9).coords)):
                    body = forms.slab(p, q, w["thick"], 0, high, color)
                    out.append(self.thing("wall", w["name"], body))
            for x, z, a, side, tall in w["towers"]:
                body = small.turned(
                    forms.tower(side, tall, color, w["round"]), -math.degrees(a), x, z
                )
                out.append(self.thing("wall", "tower", body))
            for g in w["gates"]:
                turn = -math.degrees(math.atan2(g["along"][1], g["along"][0]))
                body = small.turned(
                    forms.gate(g["wide"] + 2.4, 2 * w["thick"], high * 1.15, color), turn, *g["at"]
                )
                out.append(self.thing("wall", g["name"], body))
        return out

    def pieces(self, wall: dict) -> list:
        """The straight pieces of a wall: open at its gates, over water, and where a landmark stands."""
        gates = [Point(g["at"]).buffer(g["wide"] / 2 + 1.2) for g in wall["gates"]]
        stop = join([*gates, self.water, self.feet])
        sides = (LineString(s) for s in pairwise(wall["ring"]))
        return [p for s in sides for p in lines(s.difference(stop)) if p.length > 0.5]

    def thing(
        self, kind: str, name: str, body: small.Faces, up: float | None = None
    ) -> "pictures.Thing":
        """A body on the ground below its middle, or at this height."""
        q, c = body
        if up is None:
            middle = (q.reshape(-1, 3).min(0) + q.reshape(-1, 3).max(0)) / 2
            up = float(self.height(middle[0], middle[2]))
        return pictures.Thing(kind, name, np.add(q, (0, up, 0)), c)

    def corners(self) -> np.ndarray:
        """Points around all that people built. All of them must lie in the picture."""
        got = [t.q.reshape(-1, 3) for t in self.things if t.kind not in ("woods", "green")]
        for d in self.parts:
            c = np.array([q for p in parts(d["shape"]) for q in p.exterior.coords])
            got += [
                np.column_stack([c[:, 0], np.full(len(c), h), c[:, 1]])
                for h in (0, 3 * d["floors"] + 4)
            ]
        return (
            np.concatenate(got)
            if got
            else np.array([(x, 0, z) for x in (-120, 120) for z in (-120, 120)], float)
        )


def _box(r: dict) -> np.ndarray:
    """The corners of a house on the ground."""
    return corners([r["x"], r["z"], r["a"], r["deep"], r["front"]])


def _foot(q: np.ndarray) -> Any:
    """The outline of all that is lower than a door."""
    low = q[q[..., 1].min(1) < 2.5]
    return MultiPoint((low if len(low) else q)[..., [0, 2]].reshape(-1, 2)).convex_hull.buffer(0.2)


def _front(m: dict) -> Any:
    """The open ground before a landmark. From there somebody sees all of it, so a high one needs more."""
    far = float(np.clip(0.45 * m["high"], 5, 22))
    foot, way = m["foot"], (far * math.sin(m["turn"]), far * math.cos(m["turn"]))
    return join([foot, affinity.translate(foot, *way)]).convex_hull


def _beside(line: Sequence, by: float) -> list:
    a, b = np.array(line, float)
    way = unit(b - a)
    return [p + by * np.array([-way[1], way[0]]) for p in (a, b)]


def _opened(line: list, closed: bool, at: np.ndarray, wide: float) -> tuple:
    """Room for a gate. On a corner of the wall it gets a straight piece between two towers. Returns the line, the place of the gate and the direction of the wall there."""
    n = len(line)
    near = int(np.argmin([np.linalg.norm(p - at) for p in line]))
    inner = closed or 0 < near < n - 1
    if inner and np.linalg.norm(line[near] - at) < wide / 2 + 6:
        c = line[near]
        ends = []
        for other in (line[near - 1], line[(near + 1) % n]):
            far = float(np.linalg.norm(other - c))
            ends.append(c + (other - c) / far * min(wide / 2 + 5, 0.45 * far))
        new = [*line[:near], *ends, *line[near + 1 :]]
        return new, (ends[0] + ends[1]) / 2, unit(ends[1] - ends[0])
    pairs = [(line[i], line[(i + 1) % n]) for i in range(n if closed else n - 1)]
    a, b = min(pairs, key=lambda s: LineString(s).distance(Point(at)))
    on = LineString([a, b])
    return line, np.array(on.interpolate(on.project(Point(at))).coords[0]), unit(b - a)


def _fill(picture: np.ndarray, shape: Any, color: Any) -> None:
    for p in parts(shape):
        c = [
            np.round((np.array(r.coords)[:, :2] - ZERO) * SCALE * 16).astype(np.int32)
            for r in (p.exterior, *p.interiors)
        ]
        cv2.fillPoly(picture, c, color, cv2.LINE_AA if picture.ndim == 3 else cv2.LINE_8, 4)


def draft(plan: dict) -> dict:
    """The plan with all that the dice decide and with the place of the painter. This is what gets saved: nothing of it changes later."""
    first = Planned({"plan": plan, "houses": [], "trees": []})
    far, move = framed(first.corners())
    out = {"plan": plan, "distance": far, "move": move}
    place = Planned({**out, "trees": []})
    out["houses"] = pictures.cleared(place)
    return {**out, "trees": Planned(out).trees}
