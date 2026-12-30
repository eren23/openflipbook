"""python -m city.plate <folder of a view>: a painter paints one view of the walk, and the picture becomes paint for the walls.

The invention happens once, over exactly the walls of the place. The check (keep.py) refuses a picture that moved them.
Reads take.json (camera, landmarks in the view, limit) and what the page saw: full.png with people, bare.png with walls and
ground alone, depth.png (red and green: 1 / distance as a half float, blue: what stands there, see views.mjs).
Writes answer.json. A good picture goes to out/ of the place: <view>.jpg, and <view>.png with the distances and, in blue, how
much of the paint counts.
"""

import base64
import gzip
import io
import json
import math
import sys
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any, NamedTuple

import httpx
import numpy as np
import shapely
from PIL import Image
from scipy import ndimage as nd

from city import drafted, keep
from city.materials import color_name
from city.orders import LimitReached, OrderError, Orders, Refused, result

PAINTER, UNITS = "google/nano-banana-3/edit", 0.10  # dollars. Real pictures cost 0.05 to 0.08
TRIES = 2
LEAST_WALL = 0.05  # share of the picture that must be walls and ground
STILL, WELL, MENDED = 0.95, 0.85, 0.15  # what a good picture has. See Checked
WALL, HIDDEN, GEM, SKY = 255, 32, 96, 64  # the marks of the page in the blue of depth.png
GRAY, SIDE, LEAST = (212, 212, 212), 1024, 3000  # an example: ground, longest side, least pixels
EXAMPLES = 3
FADE = 15  # pixels: so wide is the soft border of paint beside a wall without it
TEXT = (
    "Image 1 is a plain 3D view of a place in a painted fantasy city, seen by a person who stands there. {others} "
    "Paint image 1 as a finished picture by the artist of the example: the same fine dark ink outlines, hand-painted stone, clear colours and light. "
    "Image 1 alone decides the camera, the horizon, the sky and the background, and where everything stands: every building, tower, crystal, roof, stair, wall, tree, stall and person keeps exactly its position, size, outline and colour. Add nothing, move nothing, remove nothing. Do not show the city from above. "
    "The example decides the stonework, the small details and the light. Its colours belong to its own building: all other walls, roofs and doors have the colours of image 1. {what} "
    "Blurred, dark or blank stone in image 1 becomes clear masonry with the stonework and the colour of the example. No text, no frame."
)
ONE = "Image 2 is the example: one building of this city from the original painting, seen from above, alone on grey."
MORE = "Images 2 to {n} are the example: buildings of this city from the original painting, seen from above, each alone on grey."
AGAIN = (
    "An earlier picture was wrong: it had walls, houses or steps that image 1 does not show{at}. "
    "Paint there only what image 1 shows, and leave an empty lawn, street or sky empty."
)
EMPTY = "There is almost nothing to paint in this view. Turn to a building."
REFUSED = "The painter changed the building. Nothing was saved."
LATE = "The painter needs more time. Ask for the same view again."
LOST = "The painter did not answer. The order counts as paid and is not sent again."

Painter = Callable[[str, dict], Image.Image]  # the name of the order and the request -> a picture


# --- What the painter is asked ----------------------------------------------


def _read(path: Path) -> Any:
    return json.loads(path.read_text())


def _where(box: Sequence[float]) -> str:
    """A place in the picture in words. box: left, top, right, bottom, as shares."""
    x0, y0, x1, _ = box
    m = (x0 + x1) / 2
    side = "At the left" if m < 0.36 else "At the right" if m > 0.64 else "In the middle"
    side = "Across the picture" if x1 - x0 > 0.6 else side
    return side + (", cut off by the upper edge" if y0 < 0.01 else "")


def _houses(place: Path, about: dict, at: Sequence[float]) -> str:
    """What the houses around the painter are made of. A plan knows it for each part of the town. Its own words also tell of nets and flowers, and a painter hangs them on every wall. The colors stand here too: an example with a red roof makes all roofs red."""
    parts = drafted.read(place).parts if drafted.planned(place) else []
    if parts:
        here = shapely.Point(at[0], at[2])
        d = min(parts, key=lambda d: d["shape"].distance(here))
        wall, roof = (color_name(d[k]) for k in ("wall_color", "roof_color"))
        return f"{wall} walls ({d['walls']}), {roof} roofs"
    return ", ".join(v for k in ("house_walls", "house_roofs") if (v := about.get(k)))


def _sees(place: Path, take: dict, look: "Look", least: float = 0.002) -> dict[str, bool]:
    """Does the view show the wall of the city, and water?"""
    h, w = look.near.shape
    y, x = np.mgrid[:h:4, :w:4]
    focal = h / 2 / math.tan(math.radians(take["fov"] / 2))
    right, up = (x + 0.5 - w / 2) / focal, (h / 2 - y - 0.5) / focal
    (c, s), (cos, sin) = ((math.cos(v), math.sin(v)) for v in (take["pitch"], take["yaw"]))
    far = 1 / np.maximum(look.near[::4, ::4], 1e-4)
    ahead, right = far * (c - up * s), far * right
    at = shapely.points(
        take["at"][0] + ahead * sin + right * cos, take["at"][2] - ahead * cos + right * sin
    )
    city = _read(place / "out" / "city.json")
    ring = city["wall"]
    sides = [
        s
        for i, s in enumerate(zip(ring, ring[1:] + ring[:1], strict=True))
        if i not in city["open"]
    ]
    wall = look.mark(WALL, HIDDEN)[::4, ::4] & (
        shapely.distance(shapely.MultiLineString(sides), at) < 3
    )
    water = look.mark(SKY)[::4, ::4] & (s + up * c < 0)  # below the horizon there is no sky
    return {"The city wall": wall.mean() > least, "Water": water.mean() > least}


def _words(place: Path, take: dict, look: "Look") -> tuple[str, str]:
    """The landmarks in the view, and what the rest is made of. No names: they tell a painter nothing about a wall. And nothing that the view does not show: a painter paints all that the words name."""
    plan, marks = _read(place / "plan.json"), _read(place / "marks.json")
    looks = [
        (q["box"], plan["things"][marks[q["model"]]["i"]]["look"])
        for q in take["shows"]
        if q["model"] < len(marks)
    ]
    about = plan["place"]
    rest = {
        "Houses": _houses(place, about, take["at"]),
        "The city wall": about.get("wall"),
        "Water": about.get("water"),
        "The ground": about.get("streets"),
    }
    sees = _sees(place, take, look)
    known = "; ".join(
        f"{k}: {v}" for k, v in rest.items() if v and v != "none" and sees.get(k, True)
    )
    landmarks = "".join(f"{_where(box)}: {look}. " for box, look in looks if look)
    return landmarks, f"Where image 1 shows them: {known}."


def _painted(place: Path, n: int) -> Image.Image | None:
    """The points of the painting that show landmark n."""
    size = _read(place / "out" / "city.json")["painting"]
    seen = np.frombuffer(gzip.decompress((place / "out" / "seen.bin").read_bytes()), np.uint8)
    own = seen.reshape(size["height"], size["width"]) == 7 + n
    if not own.any():
        return None
    (y0, y1), (x0, x1) = ((q.min(), q.max() + 1) for q in np.nonzero(own))
    with Image.open(place / "out" / "painting.jpg") as painting:
        k = painting.width / size["width"]
        piece = painting.convert("RGB").crop([round(v * k) for v in (x0, y0, x1, y1)])
    piece.putalpha(Image.fromarray(own[y0:y1, x0:x1]).convert("L").resize(piece.size))
    return piece


def example(place: Path, n: int) -> Image.Image | None:
    """Landmark n as it is painted, alone on gray: with its surroundings it would bring its own camera into the new picture. None: too small to show a material."""
    cut = place / "cut" / f"{_read(place / 'marks.json')[n]['i']}.png"
    piece = Image.open(cut).convert("RGBA") if cut.exists() else _painted(place, n)
    if piece is None or np.count_nonzero(np.asarray(piece)[..., 3] > 127) < LEAST:
        return None
    edge = round(0.08 * max(piece.size))
    sheet = Image.new("RGB", (piece.width + 2 * edge, piece.height + 2 * edge), GRAY)
    sheet.paste(piece, (edge, edge), piece)
    k = SIDE / max(sheet.size)
    return sheet.resize((round(sheet.width * k), round(sheet.height * k)), Image.Resampling.LANCZOS)


def _examples(place: Path, shows: Sequence[dict]) -> list[Image.Image]:
    """The largest landmarks of the view. A view without one still needs an example of the style."""
    others = range(len(_read(place / "marks.json")))
    large = sorted(shows, key=lambda q: -q["share"])
    seen = [q["model"] for q in large if q["model"] in others]
    got = [e for n in seen if (e := example(place, n))][:EXAMPLES]
    return got or [e for n in others if (e := example(place, n))][:1]


def _data(picture: Image.Image, kind: str, **more: Any) -> str:
    out = io.BytesIO()
    picture.save(out, kind, **more)
    return f"data:image/{kind.lower()};base64," + base64.b64encode(out.getvalue()).decode()


def request(folder: Path, look: "Look", wrong: Sequence[str] | None = None) -> dict:
    """The whole order. wrong: where an earlier picture was wrong, in words."""
    place, take = folder.parent.parent, _read(folder / "take.json")
    landmarks, rest = _words(place, take, look)
    if wrong is not None:
        rest = AGAIN.format(at="".join(f", at the {q}" for q in wrong))
    examples = _examples(place, take["shows"])
    others = ONE if len(examples) == 1 else MORE.format(n=len(examples) + 1)
    with Image.open(folder / "full.png") as view:
        pictures = [_data(view.convert("RGB"), "PNG")]
    return {
        "prompt": TEXT.format(others=others if examples else "", what=landmarks + rest),
        "image_urls": pictures + [_data(e, "JPEG", quality=95) for e in examples],
        "image_size": {"width": take["w"], "height": take["h"]},
        "output_format": "png",
        "seed": 7,
        "num_images": 1,
        "thinking_level": "medium",
    }


# --- What is accepted --------------------------------------------------------


class Look(NamedTuple):
    """What the page saw."""

    full: np.ndarray
    bare: np.ndarray
    depth: np.ndarray
    near: np.ndarray  # 1 / distance
    fixed: np.ndarray  # walls and ground where nobody stands

    def mark(self, *marks: int) -> np.ndarray:
        return np.isin(self.depth[..., 2], marks)


class Checked(NamedTuple):
    still: float  # share of the pieces with lines that stand still
    well: float  # share of the walls and the ground that may keep the paint
    mended: float  # share of the picture where the painter invented something
    ok: np.ndarray  # where the paint may stay as it is
    lost: np.ndarray  # things that get no paint at all

    @property
    def good(self) -> bool:
        return self.still >= STILL and self.well >= WELL and self.mended <= MENDED

    @property
    def numbers(self) -> dict[str, float]:
        return {k: round(getattr(self, k), 3) for k in ("still", "well", "mended")}


def load(folder: Path) -> Look:
    full, bare, depth = (
        np.asarray(Image.open(folder / f"{n}.png").convert("RGB"))
        for n in ("full", "bare", "depth")
    )
    bits = (depth[..., 0].astype(np.uint16) << 8) | depth[..., 1]
    near = bits.view(np.float16).astype(np.float32)
    return Look(full, bare, depth, near, (depth[..., 2] == WALL) & ~keep.moving(full, bare))


def check(look: Look, painted: np.ndarray) -> Checked:
    moved = keep.steps(look.full, painted)
    ok = keep.good(look.full, painted, look.fixed, moved)
    _, mended = keep.mend(look.full, painted, look.fixed, ok, look.mark(SKY))
    well = float(ok[look.fixed].mean()) if look.fixed.any() else 0.0
    lost = keep.lost(~ok, keep.things(look.near))
    return Checked(keep.still(moved, painted.shape[1]), well, mended, ok & ~lost, lost)


def picture(look: Look, painted: np.ndarray, got: Checked) -> np.ndarray:
    """The painted view without what the painter invented, in the light of the place. Crystals keep the look of the walk, because they take no paint."""
    gem = look.mark(GEM)
    page, _ = keep.mend(look.bare, painted, look.fixed | gem, got.ok & ~gem, look.mark(SKY))
    return keep.level(look.full, page, look.fixed & got.ok)


def paint(look: Look, got: Checked) -> np.ndarray:
    """The numbers for the walls: the distances of the page, and how much of the paint counts. A small place that was taken back counts too, or the wall would show a spot in another light."""
    wall = look.mark(WALL, HIDDEN)
    much = keep.clean(look.fixed & ~got.lost)
    bare = wall & (much == 0) & ~(look.fixed & ~got.lost)  # not the rim that clean leaves
    if bare.any():  # not toward the sky: there the paint ends with the wall
        much *= np.clip(nd.distance_transform_edt(~bare) / FADE, 0, 1)
    much *= wall * ~keep.behind(look.near)
    return np.dstack([look.depth[..., :2], np.round(much * 255).astype(np.uint8)])


# --- The order ------------------------------------------------------------------


def _service(orders: Orders) -> Painter:
    def ask(name: str, request: dict) -> Image.Image:
        orders.order(name, PAINTER, request, units=UNITS)
        return Image.open(result(orders.folder, name, "*.png"))

    return ask


def _why(error: Exception, orders: Orders, name: str) -> tuple[str, bool]:
    """What a person reads, and if the same view can be asked for again without paying twice."""
    if (orders.dir / f"{name}.ticket").exists():
        return LATE, True  # the picture can still come, and to ask for it costs nothing
    if isinstance(error, LimitReached | Refused):
        return str(error), isinstance(error, Refused)
    taken = [*orders.dir.glob(f"{name}.reserve"), *orders.dir.glob(f"{name}.lost-*")]
    return (LOST, False) if taken else (str(error), True)


def _tries(folder: Path, look: Look, painter: Painter) -> Iterator[tuple[Checked, np.ndarray]]:
    """At most two pictures. The second painter hears what was wrong with the first one."""
    wrong = None
    for n in range(1, TRIES + 1):
        got = painter(f"paint-{n}", request(folder, look, wrong)).convert("RGB")
        painted = np.asarray(got.resize(look.full.shape[1::-1], Image.Resampling.LANCZOS))
        checked = check(look, painted)
        print(f"try {n}:", checked.numbers, flush=True)
        yield checked, painted
        if checked.good:
            return
        wrong = keep.wrong(look.fixed, checked.ok)


def _hang(folder: Path, look: Look, painted: np.ndarray, got: Checked) -> None:
    file = folder.parent.parent / "out" / folder.name
    page = Image.fromarray(picture(look, painted, got))
    page.save(file.with_suffix(".jpg"), quality=92, subsampling=0)
    Image.fromarray(paint(look, got)).save(file.with_suffix(".png"))


def _write(folder: Path, answer: dict) -> None:
    tmp = folder / "answer.tmp"
    tmp.write_text(json.dumps(answer))
    tmp.replace(folder / "answer.json")  # a reader never sees half a file


def run(folder: Path, painter: Painter | None = None, http: Any = httpx) -> int:
    """Asks the painter and writes the answer. No order is paid twice, also when this runs again."""
    folder = Path(folder).resolve()
    orders = Orders(folder, _read(folder / "take.json")["max_usd"], http)
    look, done, message, again = load(folder), [], REFUSED, False
    try:
        if look.fixed.mean() < LEAST_WALL:
            raise LimitReached(EMPTY)
        for one in _tries(folder, look, painter or _service(orders)):
            done.append(one)
    except (OrderError, httpx.HTTPError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        why, again = _why(error, orders, f"paint-{len(done) + 1}")
        message = why if again or not done else REFUSED
    best = max(done, key=lambda d: (d[0].good, d[0].well), default=None)
    state = "failed" if best is None else "painted" if best[0].good else "refused"
    if best and state == "painted":
        _hang(folder, look, best[1], best[0])
        message, again = "", False
    answer = {"state": state, "message": message, "again": again, "tries": len(done)}
    numbers = best[0].numbers if best else None
    _write(folder, {**answer, "spent_usd": f"{orders.spent():.2f}", "numbers": numbers})
    return 0


def main(argv: Sequence[str] = ()) -> int:
    args = list(argv) or sys.argv[1:]
    if len(args) != 1:
        print("usage: python -m city.plate <folder of a view>", file=sys.stderr)
        return 2
    return run(Path(args[0]))


if __name__ == "__main__":
    sys.exit(main())
