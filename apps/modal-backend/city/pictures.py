"""Pictures of a planned place (planned.py): the map from straight above, and the view of the painter."""

from collections.abc import Callable
from typing import Any, NamedTuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from city.areas import AREAS
from city.drawn import Sheet, View, draw
from city.fit import Camera

LEAST = 0.7  # share of a landmark that the painter must see
PIECE, REACH = (
    96,
    28,
)  # pixels of a piece of the drawing, and how far around it the painting is searched
ALIKE = 0.35  # likeness of two outlines that show the same thing
INK, PAPER = (52, 38, 26), (250, 242, 222)
TEXT = """This picture is a simple 3D model of a place, made of plain blocks. Paint it as a finished picture of the real place.

Keep the camera and every position. Each building, roof, wall, tower, gate, street, bridge, shore, hill and group of trees stays exactly where it is, with its size, its height and its outline. Do not move, add, join or leave out buildings. Streets and squares stay open. Do not zoom, crop or turn the picture.

Only the surface changes: each plain block becomes the real thing with its material, windows, ornaments and small details. Later people walk through this model and look for what they saw in your picture. So each landmark keeps exactly the parts that the model and its words show, each with its own form: a square porch stays square, and a closed door stays closed. It gets no other way in, and no new roof, tower, bay or annex. The landmarks, walls, hills, water and bridges:
{marks}
The houses:
{houses}
The ground gets real sand, earth, rock, grass, water and paving. Bare hills become natural rock and slopes without steps. In the streets and on the squares are small things of daily life: awnings, carts, jars, wells, steps, plants.

Style: {medium}, in clear daylight with soft shadows.
Do not write anything: no letters, no labels, no numbers, no frame. No sky, no people and no animals."""


class Thing(NamedTuple):
    kind: str  # its kind of area (areas.AREAS)
    name: str
    q: np.ndarray  # (n, 4, 3) corners of its faces, in meters
    colors: np.ndarray  # (n, 3)


def faces(things: list[Thing]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """All faces, their colors, and the number of the thing that each one belongs to."""
    if not things:
        return np.zeros((0, 4, 3)), np.zeros((0, 3), np.float32), np.zeros(0, int)
    n = np.repeat(np.arange(len(things)), [len(t.q) for t in things])
    colors = np.concatenate([t.colors for t in things]).astype(np.float32)
    return np.concatenate([t.q for t in things]), colors, n


def larger(cam: Camera, k: float) -> Camera:
    """The same view with k times as many pixels on each side."""
    out = object.__new__(Camera)
    out.w, out.h, out.f = round(cam.w * k), round(cam.h * k), cam.f * k
    out.at, out.axes = cam.at, cam.axes
    return out


def owners(place: Any, k: float = 1) -> np.ndarray:
    """The number of the thing at each pixel of the painter's picture, -1 for the ground."""
    q, colors, n = faces(place.things)
    face = draw(larger(place.cam, k), place.ground, q, colors).face
    return np.where(face >= 0, n[face], -1)


def view(place: Any) -> tuple[np.ndarray, np.ndarray]:
    """What the painter gets: the picture, and the number of the thing at each pixel."""
    q, colors, n = faces(place.things)
    got = draw(larger(place.cam, 2), place.ground, q, colors)
    picture = cv2.resize(got.picture, (place.cam.w, place.cam.h), interpolation=cv2.INTER_AREA)
    face = got.face[1::2, 1::2]
    return picture, np.where(face >= 0, n[face], -1)


def wish(place: Any) -> str:
    """What the painter is told about the view."""
    plan, size, marks = place.plan, (place.cam.w, place.cam.h), []
    for m, t in zip(place.marks, place.things, strict=False):
        s = place.cam.see(t.q.reshape(-1, 3))[:, :2] / size
        x, y = (s.min(0) + s.max(0)) / 2
        marks.append(f"{x:.0%} from the left, {y:.0%} from the top: {m['look']}")
    marks += [f"wall: {w['look']}" for w in place.walls]
    for kind, group in (("hill", "hills"), ("water", "waters"), ("bridge", "bridges")):
        marks += [f"{kind}: {t['look']}" for t in plan[group] if t.get("look")]
    return TEXT.format(
        marks="\n".join(f"- {m}" for m in marks),
        houses="\n".join(f"- {d['look']}" for d in place.parts),
        medium=plan["medium"].strip(" .")
        or "a detailed painting with clear edges and natural colors",
    )


def areas(place: Any, k: float) -> tuple[np.ndarray, np.ndarray, View]:
    """What each pixel shows: the number of its kind of area (areas.AREAS), of its thing, -1 for the ground. And the drawing itself."""
    q, colors, n = faces(place.things)
    got = draw(larger(place.cam, k), place.ground, q, colors)
    own = np.where(got.face >= 0, n[got.face], -1)
    kinds = np.array([*(AREAS[t.kind][0] for t in place.things), 0], np.uint8)
    land = place.ground.look(got.at[..., 0], got.at[..., 2], place.kinds)
    return np.where(own >= 0, kinds[own], land), own, got


def alone(place: Any, thing: Thing, k: float) -> np.ndarray:
    """The pixels that would show this thing if nothing stood before it."""
    cam = larger(place.cam, k)
    s = cam.see(thing.q)
    sheet = Sheet(cam.w, cam.h)
    sheet.fill(s[..., :2], 1 / s[..., 2])
    return sheet.face >= 0


def _hidden(place: Any, k: float = 0.5) -> list[tuple[str, np.ndarray, np.ndarray]]:
    """For each landmark: its name, its pixels, and what the picture shows there."""
    own = owners(place, k)
    large = [(i, t) for i, t in enumerate(place.things) if t.kind == "large"]
    return [
        (t.name, own[m], np.full(m.sum(), i)) for i, t in large if (m := alone(place, t, k)).any()
    ]


def shares(place: Any) -> dict[str, float]:
    """How much of each landmark the painter sees."""
    return {name: float((own == i).mean()) for name, own, i in _hidden(place)}


def cleared(place: Any) -> list:
    """The houses without those that hide a landmark."""
    first = len(place.things) - len(place.rows)  # the houses come last: the place has no trees yet
    gone: set[int] = set()
    for _, own, i in _hidden(place):
        missing = LEAST * len(own) - (own == i).sum()
        found = np.bincount(own[own >= first] - first, minlength=1)
        for h in np.argsort(-found):
            if missing <= 0 or not found[h]:
                break
            gone.add(int(h))
            missing -= found[h]
    return [r for h, r in enumerate(place.rows) if h not in gone]


def above(place: Any, wide: int = 1664) -> tuple[np.ndarray, Camera]:
    """The map from straight above, with names. North is at the top. It has the shape of the painter's picture."""
    high, far = round(wide * place.cam.h / place.cam.w), 6000.0
    p = place.corners()[:, [0, 2]]
    long = max(float(np.ptp(p[:, 1])), float(np.ptp(p[:, 0])) * high / wide) * 1.12
    cam = Camera(90, float(np.degrees(2 * np.arctan(long / 2 / far))), wide * 2, high * 2, far)
    middle = (p.min(0) + p.max(0)) / 2
    cam.at = cam.at + np.array([middle[0], 0, middle[1]])
    q, colors, _ = faces(place.things)
    big = draw(cam, place.ground, q, colors).picture
    im = Image.fromarray(cv2.resize(big, (wide, high), interpolation=cv2.INTER_AREA))
    _names(
        ImageDraw.Draw(im),
        place,
        lambda x, z: cam.see(np.array([x, 0, z], float))[:2] / 2,
        wide / 1400,
    )
    return np.asarray(im), cam


def _outlines(picture: np.ndarray) -> np.ndarray:
    """How strong the edge is at each pixel, for each color."""
    lab = cv2.GaussianBlur(cv2.cvtColor(picture, cv2.COLOR_RGB2LAB), (0, 0), 1.5).astype(np.float32)
    parts = [np.hypot(cv2.Sobel(c, -1, 1, 0), cv2.Sobel(c, -1, 0, 1)) for c in cv2.split(lab)]
    edge = np.sum(parts, axis=0)
    return np.minimum(edge, np.percentile(edge, 97))


def shifts(view: np.ndarray, painting: np.ndarray) -> tuple[float, np.ndarray]:
    """How far the painter moved things. The share of the pieces of the drawing that the painting shows too, and the way of each of them in pixels."""
    a, b = _outlines(view), _outlines(painting)
    out = []
    for y in range(REACH, a.shape[0] - PIECE - REACH, 64):
        for x in range(REACH, a.shape[1] - PIECE - REACH, 64):
            piece = a[y : y + PIECE, x : x + PIECE]
            if piece.std() < 0.5 * a.std():  # nothing with an outline is there
                continue
            around = b[y - REACH : y + PIECE + REACH, x - REACH : x + PIECE + REACH]
            likeness = cv2.matchTemplate(around, piece, cv2.TM_CCOEFF_NORMED)
            _, best, _, at = cv2.minMaxLoc(likeness)
            out.append((best > ALIKE, np.hypot(at[0] - REACH, at[1] - REACH)))
    found, way = np.array(out, float).reshape(-1, 2).T
    return float(found.mean()) if len(found) else 0.0, way[found > 0]


def kept(view: np.ndarray, painting: np.ndarray) -> bool:
    """Whether the painting shows the things where the drawing has them. Measured on real paintings: 91% found, the middle way 0 pixels, 90% of them less than 1.4."""
    found, way = shifts(view, painting)
    return found >= 0.6 and float(np.median(way)) <= 3 and float(np.quantile(way, 0.9)) <= 12


def _names(pen: ImageDraw.ImageDraw, place: Any, to: Callable, k: float) -> None:
    """Writes the names, the important ones first. A name moves a little when another one is there, or stays away."""
    rows = [(m["name"], (m["at"][0], m["foot"].bounds[3]), 19) for m in place.marks]
    rows += [(g["name"], g["at"], 15) for w in place.walls for g in w["gates"]]
    rows += [(s["name"], s["shape"].centroid.coords[0], 15) for s in place.squares]
    rows += [(b["name"], np.mean(b["line"], 0), 14) for b in place.bridges]
    ways = [s for s in place.streets if s["name"]]
    rows += [(s["name"], s["line"].interpolate(0.55, normalized=True).coords[0], 13) for s in ways]
    taken: list[tuple] = []
    for text, at, size in rows:
        font, (u, v) = ImageFont.load_default(round(size * k)), to(*at)
        for down in (0.9, -0.9, 2.1, -2.1):
            box = pen.textbbox((u, v + down * size * k), text, font=font, anchor="mm")
            if all(box[2] < b[0] or b[2] < box[0] or box[3] < b[1] or b[3] < box[1] for b in taken):
                taken.append(box)
                at_ = (u, v + down * size * k)
                pen.text(
                    at_,
                    text,
                    font=font,
                    fill=INK,
                    anchor="mm",
                    stroke_width=round(3 * k),
                    stroke_fill=PAPER,
                )
                break
