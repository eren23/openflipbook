"""Takes the small painted buildings apart: a vision model reads their simple parts, and the page builds them with its own kit (kit.py).

A picture-to-3D service makes a bent lump of a small house, because it sees only some pixels. Who reads the picture sees a hall with a gable roof.

camera.json, plan.json, things.json, marks.json -> apart.json: thing -> its parts, and a plain model for the floors
"""

import json
import math
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, NamedTuple

import cv2
import httpx
import numpy as np
from PIL import Image
from scipy.ndimage import binary_fill_holes

from city import entrances, kit
from city.fit import Camera, place, workers
from city.layout import AT, FORMS, NUMBER, complete, many
from city.masks import K
from city.orders import OrderError, Orders
from city.painted import outline
from city.reader import one_of, words
from city.stand import Look, search

MODEL, RESERVE = "anthropic/claude-sonnet-5.6", "0.10"  # one question usually costs 0.04 dollars
MOST = 8  # questions for one place
SMALL = 115  # pixels of the painting on the longer side. Below it a 3D model is mostly a lump
BROKEN = 0.6  # a 3D model with less of both outlines in common is not the painted building
GOOD = 0.8  # so much of both outlines must be the same
NO_BUILDING = ("statue", "fountain", "garden")
SURFACES = {
    "plaster": "plaster, clay or mud",
    "timber": "plaster between dark wooden beams. The beams are no parts of their own",
    "planks": "wooden boards or posts",
    "stone": "blocks of stone",
    "brick": "burnt red brick",
    "tiles": "red or brown roof tiles",
    "slate": "grey, blue or green slates",
    "straw": "thatch",
    "metal": "copper, lead or gold",
    "cloth": "canvas",
    "leaves": "plants",
}
MORE = {  # forms that only this question knows
    "hip": "a roof that slopes to all four sides, with a short ridge along its longer side",
    "slope": "a roof with one slope, low at its front and high at its back",
    "door": "a door or a gate, flat on a wall",
    "window": "a window, flat on a wall",
    "awning": "a cloth roof, low at its front. With up 0 it stands on posts, and its height is counted from the ground",
    "crane": "a wooden crane",
    "goods": "barrels, crates and sacks",
    "plants": "bushes or a bed of flowers",
}
SCHEMA = words(
    parts=many(
        "what",
        "color",
        form=one_of([*FORMS, *MORE]),
        on=one_of(list(SURFACES)),
        count=NUMBER,
        at=AT,
        size={"type": "array", "items": NUMBER, "description": "width, depth, height"},
        up=NUMBER,
        turn=NUMBER,
    )
)
TEXT = """Both images show the same piece of a painted map. In image 2 a grid lies on the ground, with a line for each {step} m. x grows to the right (east) and y grows to the back (north). [0, 0] is the red dot. The two poles stand on the ground and show heights, with a mark for each {step} m.

The building in the middle: {name}. Take it apart into simple parts, so that somebody who only has your list can build it again and everybody recognizes it: the same outline, the same roofs and walls, and its doors and windows at their places.

- Only this building and what belongs to it: porches, awnings, chimneys, parapets, stairs, stalls, the walls of its yard. No neighbors, no ground, no people, no carts, no wild trees.
- First all blocks with their roofs, from large to small. Then every door and every row of windows. Then the small things at its walls. At most 40 parts. what: a short name for the part.
- form: {forms}.
- on: what the part is made of. {surfaces}.
- color: a code like "#d8b27a", the main color of the part in the light. For timber it is the color of the plaster.
- count: how many equal ones stand side by side, for example 5 for a row of 5 windows, arches or posts, else 1. The width is then the width of the whole row.
- size: width, depth and height in meters, before the part is turned. The width runs along x and the depth along y. at: the middle of its foot on the grid. up: height of its lower side above the ground. turn: degrees against the clock, seen from above. With 0 its front looks to the painter in the south, with 90 to the east, with 180 to the north, with -90 to the west.
- The painter looks down at {tilt} degrees. So a point that lies h meters above the ground covers the ground {far} * h meters behind it. Read a position where a wall meets the ground, and never at the roof.
- A roof lies exactly on the block under it: its up is the up of the block plus the height of the block. It has the middle and the turn of the block, and it is as wide or a little wider. The wall below its gable comes with it.
- Doors and windows lie flat on a wall. Their middle lies on the line of this wall, their depth is 0.3, and their front looks away from the wall. When the top is round, the name has the word "arched". The name of a cloth with stripes has the word "striped".
- What the painter hides at the back continues as the front does, with its windows.

For example, a house of 10 x 6 m that is turned by 20 degrees, with a row of windows in its front wall and a door in its right wall: {example}"""
EXAMPLE = [  # what, form, on, color, count, at, size, up, turn
    ("house", "box", "timber", "#d9c8a0", 1, [3, 2], [10, 6, 4], 0, 20),
    ("roof", "gable", "tiles", "#a8482e", 1, [3, 2], [11, 7, 3.5], 4, 20),
    ("front windows", "window", "planks", "#3c342c", 3, [4.03, -0.82], [8, 0.3, 1.3], 1.4, 20),
    ("door", "door", "planks", "#5a4030", 1, [7.7, 3.71], [1.2, 0.3, 2.2], 0, 110),
]
RED, INK, PALE = (214, 40, 40), (40, 40, 60), (255, 255, 255)


def pace(wide: float) -> int:
    """Meters between two lines of the grid: 6 to 14 lines across the picture."""
    return next((s for s in (1, 2, 5, 10, 20, 50) if wide / s <= 14), 100)


def question(thing: dict, step: int, tilt: float) -> str:
    names = "what", "form", "on", "color", "count", "at", "size", "up", "turn"

    def listed(kinds: dict) -> str:
        return ". ".join(f"{k}: {v}" for k, v in kinds.items())

    return TEXT.format(
        step=step,
        name=", ".join(v for v in (thing["name"], thing["look"]) if v),
        forms=listed(FORMS | MORE),
        surfaces=listed(SURFACES),
        tilt=round(tilt),
        far=round(1 / math.tan(math.radians(tilt)), 2),
        example=json.dumps([dict(zip(names, e, strict=True)) for e in EXAMPLE]),
    )


class Ruled:
    """A cut-out of the painting, and the same with a grid of meters on its ground.

    window: left, top, right, bottom in pixels of the camera. at: the place of [0, 0] in the world."""

    def __init__(
        self,
        cam: Camera,
        art: np.ndarray,
        window: Sequence[float],
        at: Sequence[float],
        side: int = 1100,
    ):
        self.cam, self.at = cam, np.array([at[0], 0.0, at[1]])
        x0, y0, x1, y1 = window
        self.window, self.k = window, side / max(x1 - x0, y1 - y0)
        s = art.shape[1] / cam.w
        cut = art[round(y0 * s) : round(y1 * s), round(x0 * s) : round(x1 * s)]
        size = round((x1 - x0) * self.k), round((y1 - y0) * self.k)
        self.plain = cv2.resize(
            cut, size, interpolation=cv2.INTER_AREA if s > self.k else cv2.INTER_CUBIC
        )
        a, b = (cam.ground(np.array(x), np.array(y)) - self.at for x, y in ((x0, y1), (x1, y0)))
        self.x = a[0], b[0]
        self.y = -a[2], -b[2]
        self.step = pace(self.x[1] - self.x[0])

    def pixel(self, x: float, y: float, up: float = 0.0) -> tuple[int, int]:
        """The pixel of the cut-out that shows this place of the grid."""
        u, v, _ = self.cam.see(np.add(self.at, (x, up, -y)))
        return round((u - self.window[0]) * self.k), round((v - self.window[1]) * self.k)

    def lines(self, low: float, high: float) -> list[int]:
        return list(
            range(
                math.ceil(low / self.step) * self.step,
                math.floor(high / self.step) * self.step + 1,
                self.step,
            )
        )

    def grid(self) -> np.ndarray:
        over = self.plain.copy()
        across, back = self.lines(*self.x), self.lines(*self.y)[:40]
        for x in across:
            cv2.line(over, self.pixel(x, self.y[0]), self.pixel(x, self.y[1]), PALE, 2, cv2.LINE_AA)
        for y in back:
            cv2.line(over, self.pixel(self.x[0], y), self.pixel(self.x[1], y), PALE, 2, cv2.LINE_AA)
        out = cv2.addWeighted(over, 0.6, self.plain, 0.4, 0)
        self._poles(out, across)
        for x in across:
            u, _ = self.pixel(x, self.y[0])
            self._word(out, f"x={x}" if x == across[0] else str(x), (u, len(out) - 8))
        for y in back:
            _, v = self.pixel(self.x[0], y)
            self._word(out, f"y={y}" if y == back[0] else str(y), (4, v - 4))
        cv2.circle(out, self.pixel(0, 0), 7, RED, -1, cv2.LINE_AA)
        return out

    def _poles(self, out: np.ndarray, across: list[int]) -> None:
        for x in (across[1], across[-2]) if len(across) > 3 else ():
            top = 0
            while self.pixel(x, 0, top + self.step)[1] > 14 and top < 12 * self.step:
                top += self.step
                self._word(out, str(top), np.add(self.pixel(x, 0, top), (8, 5)), INK)
                cv2.line(
                    out,
                    *(tuple(np.add(self.pixel(x, 0, top), (d, 0)).tolist()) for d in (-6, 6)),
                    INK,
                    2,
                    cv2.LINE_AA,
                )
            cv2.line(out, self.pixel(x, 0), self.pixel(x, 0, top), INK, 2, cv2.LINE_AA)

    @staticmethod
    def _word(out: np.ndarray, text: str, at: Any, color: tuple = RED) -> None:
        at = tuple(int(v) for v in at)
        for c, wide in ((PALE, 5), (color, 2)):
            cv2.putText(out, text, at, cv2.FONT_HERSHEY_SIMPLEX, 0.6, c, wide, cv2.LINE_AA)


def read(answer: str) -> list[dict]:
    """The parts of an answer that a program can build. A model can send anything."""
    try:
        said = complete(json.loads(answer), SCHEMA)["parts"]
    except ValueError:
        return []
    return [q for p in said if min(map(abs, p["size"])) > 0 for q in kit.row(p)][:120]


# ---- the place of a building
class Fit(NamedTuple):
    """Where the painting shows the parts. q: x, z, turn, size, height factor, foot. low: the lowest side of all parts. same: how much of both outlines is the same, without the parts beside the painted one."""

    q: np.ndarray
    low: float
    same: float


def inside(look: Look, f: kit.Fine, q: np.ndarray) -> np.ndarray:
    """The numbers of the parts that lie in the painted outline."""
    s = look.cam.see(place(f.p, q))
    x, y = (((s[:, n] - look.wide[n]) * look.k).astype(int) for n in (0, 1))
    h, w = look.want.shape
    hit = (x >= 0) & (y >= 0) & (x < w) & (y < h)
    hit[hit] = look.want[y[hit], x[hit]]
    return np.flatnonzero(np.bincount(f.part, hit) > 0.5 * np.bincount(f.part).clip(1))


def settle(job: dict, parts: list[dict], at: Sequence[float]) -> Fit:
    """Moves, turns and stretches all parts together a little, until their outline is the painted one. at: x, z of their [0, 0].
    The cut-out of a building often misses a stall or a yard. So the parts beside it do not count, and the rest looks for its place again. It has no gap between two posts, where the painter sees the inside."""
    f = kit.fine(kit.whole(parts))
    q, low = np.array([*at, 0.0, 1.0, 1.0, 0.0]), float(f.p[:, 1].min())
    look = Look({**job, "points": (f.p, f.colors)})
    _, q = search(look, q, 170)
    # Farther away and taller covers nearly the same pixels. So once more from here, also with the heights of the answer.
    _, q = min(
        (search(look, s, 120) for s in (q, np.array([*q[:4], 1.0, 0.0]))), key=lambda r: r[0]
    )
    good = np.isin(f.part, inside(look, f, q))
    if good.any() and not good.all():
        look.p, look.col = f.p[good], f.colors[good]
        _, q = search(look, q, 120)
    both = [binary_fill_holes(v) for v in (look.drawn(q)[1], look.want)]
    return Fit(q, low, float(np.logical_and(*both).sum() / np.logical_or(*both).sum()))


def moved(parts: list[dict], fit: Fit) -> list[dict]:
    """The parts at their place in the world."""
    x, z, turn, size, tall, foot = (float(v) for v in fit.q)
    all_ = {"at": [x, -z], "turn": turn}
    return [
        {
            **p,
            "at": kit.beside(all_, p["at"][0] * size, p["at"][1] * size),
            "size": [v * k for v, k in zip(p["size"], (size, size, size * tall), strict=True)],
            "up": (max(0.0, p["up"]) - fit.low) * size * tall + foot,
            "turn": p["turn"] + turn,
        }
        for p in parts
    ]


# ---- the step
def choose(plan: list, things: dict, marks: list) -> list[list[int]]:
    """Which buildings are taken apart: those of one look together, on level ground, and the smallest ones first. A large one keeps its model unless that is broken, and the most striking one has a better model."""
    same = {m["i"]: m["same"] for m in marks if m["service"] not in ("tripo", "meshy")}

    def sides(i: int) -> tuple[int, int]:
        x0, y0, x1, y1 = things[str(i)]["box"]
        return x1 - x0, y1 - y0

    def poor(i: int) -> bool:
        return max(sides(i)) <= SMALL * K or same[i] < BROKEN

    out: dict[tuple, list[int]] = {}
    for i in sorted(same, key=lambda i: math.prod(sides(i))):
        t, near = plan[i], things[str(i)].get("with", ())
        if (
            t["kind"] in ("landmark", "small building")
            and t["like"] not in NO_BUILDING
            and not any(plan[k]["kind"] == "hill" for k in near)
        ):
            out.setdefault((t["kind"], t["look"]), []).append(i)
    return [equal for equal in out.values() if any(map(poor, equal))][:MOST]


class Place:
    """The painting of a place, with the outlines of its things."""

    def __init__(self, folder: Path):
        def read_(n: str) -> Any:
            return json.loads((folder / f"{n}.json").read_text())

        self.dir, self.camera = folder, read_("camera")["camera"]
        self.plan, self.things, self.marks = (
            read_("plan")["things"],
            read_("things"),
            read_("marks"),
        )
        self.cam = Camera(**self.camera)
        self.art = np.asarray(Image.open(folder / "clean-4x.png").convert("RGB"))

    def box(self, i: int) -> list[float]:
        """The box around a thing in pixels of the camera."""
        return [v / K for v in self.things[str(i)]["box"]]

    def foot(self, i: int) -> list[float]:
        """x, z of the ground below the middle of a building."""
        x0, y0, x1, y1 = self.box(i)
        g = self.cam.ground((x0 + x1) / 2, y1 - 0.25 * (y1 - y0))
        return [float(g[0]), float(g[2])]

    def ask(self, orders: Orders, i: int) -> list[dict]:
        """The parts of one thing. Without a good answer there are none, and the place keeps its old body."""
        x0, y0, x1, y1 = self.box(i)
        air = 0.28 * max(x1 - x0, y1 - y0)
        window = max(0, x0 - air), max(0, y0 - air), x1 + air, y1 + air
        window = *window[:2], min(self.cam.w, window[2]), min(self.cam.h, window[3])
        ruled = Ruled(self.cam, self.art, window, self.foot(i))
        files = [self.dir / "apart" / f"{i}{n}.png" for n in ("", "-grid")]
        for file, picture in zip(files, (ruled.plain, ruled.grid()), strict=True):
            file.parent.mkdir(exist_ok=True)
            Image.fromarray(picture).save(file)
        text = question(self.plan[i], ruled.step, self.camera["tilt"])
        more = {"schema": SCHEMA, "effort": "low", "reserve_usd": RESERVE}
        try:
            return read(orders.ask(f"parts-{i}", MODEL, text, files, 9000, **more))
        except (OrderError, httpx.HTTPError, ValueError) as e:
            print(f"{i}: no parts: {e}", flush=True)
            return []

    def job(self, i: int) -> dict:
        cut = str(self.dir / "cut" / f"{i}.png")
        return {"camera": self.camera, "box": self.things[str(i)]["box"], "cut": cut}

    def built(self, i: int, parts: list[dict], fit: Fit) -> dict:
        """The building for marks.json: its parts for the page, and its model and place for the floors."""
        parts = kit.mounted(moved(parts, fit))
        glb, q = kit.model(kit.whole(parts))
        file = self.dir / "apart" / f"{i}.glb"
        file.write_bytes(glb)
        size = self.cam.h * K, self.cam.w * K
        colors = kit.painted(
            self.cam, parts, outline(self.dir, i, self.things[str(i)]["box"], size), self.art
        )
        # its doors as its page and its floors have it: measured from its own place
        own = {"at": [-q[0], -q[1]], "turn": 0, "up": -q[5], "parts": parts}
        return {
            "model": str(file),
            "q": q,
            "same": round(fit.same, 3),
            "kit": {**kit.building(parts, colors, q), "doors": entrances.of(own)},
        }


def apart(folder: Path, orders: Orders) -> None:
    p = Place(Path(folder))
    equal = choose(p.plan, p.things, p.marks)
    with ThreadPoolExecutor(5) as pool:
        said = list(pool.map(lambda same: p.ask(orders, same[0]), equal))
    todo = [(i, parts) for same, parts in zip(equal, said, strict=True) for i in same]
    todo = [(i, parts) for i, parts in todo if any(map(kit.plain, parts))]
    with workers() as pool:
        fits = [pool.submit(settle, p.job(i), parts, p.foot(i)) for i, parts in todo]
    out = {}
    for (i, parts), found in zip(todo, fits, strict=True):
        try:
            fit = found.result()
            print(f"{i}: {len(parts)} parts, same outline {fit.same:.2f}", flush=True)
            if fit.same >= GOOD:
                out[str(i)] = p.built(i, parts, fit)
        except (ArithmeticError, LookupError, ValueError, cv2.error) as e:
            print(f"{i}: keeps its model: {e!r}", flush=True)  # the place is paid for already
    (p.dir / "apart.json").write_text(json.dumps(out, indent=1))
