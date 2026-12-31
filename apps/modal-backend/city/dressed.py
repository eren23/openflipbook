"""The landmarks of a planned place as 3D models: the bodies of the plan, and the painting on them.

The painter worked over our own drawing. So the program knows which face each pixel of the painting shows, and nobody has to guess or buy a model.
What the painter did not see gets the look of the side that they saw.
"""

import math
from collections.abc import Sequence
from typing import Any, NamedTuple

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from city import bows, crafts, panes, pictures, slim, small, wild
from city.drawn import SUN, View, draw, normals
from city.forms import Body
from city.masks import K
from city.materials import linear

PER, MOST = 14.0, 2048  # points of a texture on each meter, and on each of its sides
GAP = 2  # points around each face in the texture
BEND = math.cos(math.radians(40))  # a round tower has no edges between its faces
WALL = 0.45  # how far a wall can lean. The page has the same number (glsl.mjs)
APART = 0.12  # tones that differ more than this belong to two things
LINE = 2  # pixels of the painting: a line of the pen, or how far the painter is beside the plan
ENOUGH = 0.25  # this share of a face says how it looks
DULL = 130  # iron mirrors less than brass: the page compares its color with this one


class Model(NamedTuple):
    glb: bytes
    middle: np.ndarray  # of the box around the body, in the meters of the place
    half: float  # meters of its one unit


class Before(NamedTuple):
    """What the plan has of a landmark whose walk has finer forms (crafts.py). The painter saw the plan."""

    shown: np.ndarray  # the finer part that each pixel of the drawing shows, else -1
    fine: np.ndarray  # the faces of these parts in the walk
    new: np.ndarray  # those with a color that the plan does not have there: goods, a lower side
    even: np.ndarray  # those of cloth or wood, and those that look another way than in the plan


def surfaces(q: np.ndarray, part: np.ndarray) -> np.ndarray:
    """A number for each face. Faces of one part that meet in a flat angle are one surface."""
    out, edges = normals(q), {}
    pairs = [(0, 0)]
    for i, corners in enumerate(np.round(q, 2).tolist()):
        for a, b in zip(corners, corners[1:] + corners[:1], strict=True):
            here = edges.setdefault((int(part[i]), *sorted((tuple(a), tuple(b)))), [])
            pairs += [(i, j) for j in here if a != b and out[i] @ out[j] > BEND]
            here.append(i)
    i, j = np.array(pairs).T
    links = coo_matrix((np.ones(len(i)), (i, j)), (len(q), len(q)))
    return connected_components(links, directed=False)[1]


class Sheet:
    """The texture of one body: a rectangle for each face, and the place in the world that each of its points shows."""

    def __init__(self, q: np.ndarray):
        self.out = normals(q)
        u = np.cross((0, 1, 0), self.out)
        flat = np.linalg.norm(u, axis=1) < 0.05
        u[flat] = (1, 0, 0)
        self.u = u / np.linalg.norm(u, axis=1)[:, None]  # to the right for somebody who looks at it
        self.v = np.cross(self.out, self.u)  # up
        at = np.stack([(q * d[:, None]).sum(2) for d in (self.u, self.v)], 2)  # of each corner
        self.low, self.size = at.min(1), np.ptp(at, axis=1)
        self.corners = at - self.low[:, None]
        self.zero = q[:, 0] - self.u * self.corners[:, 0, :1] - self.v * self.corners[:, 0, 1:]
        self.per = PER
        while not self.fits():
            self.per *= 0.88

    def fits(self) -> bool:
        """Puts the rectangles side by side on shelves, into the smallest square that holds them."""
        size = np.ceil(self.size * self.per).astype(int).clip(1) + 2 * GAP
        for wide in (64, 128, 256, 512, 1024, 2048):
            if wide > MOST or size.max() > wide or size.prod(1).sum() > wide**2:
                continue
            at, x, y, high = np.zeros_like(size), 0, 0, 0
            for i in np.argsort(-size[:, 1], kind="stable"):
                w, h = size[i]
                if x + w > wide:
                    x, y, high = 0, y + high, 0
                at[i], x, high = (x, y), x + w, max(high, h)
            if y + high <= wide:
                self.wide, self.at, self.box = wide, at, size
                return True
        return False

    def cut(self, i: int) -> tuple[slice, slice]:
        (x, y), (w, h) = self.at[i], self.box[i]
        return slice(y, y + h), slice(x, x + w)

    def own(self, tex: np.ndarray, i: int) -> np.ndarray:
        """What a texture shows on one face, without the gap around it."""
        return tex[self.cut(i)][GAP:-GAP, GAP:-GAP]

    def places(self) -> tuple[np.ndarray, np.ndarray]:
        """For each point its place in the world and the number of its face, -1 where no face is."""
        p, face = (
            np.zeros((self.wide, self.wide, 3), np.float32),
            np.full((self.wide, self.wide), -1),
        )
        for i, (w, h) in enumerate(self.box):
            a = np.clip((np.arange(w) - GAP + 0.5) / self.per, 0, self.size[i, 0])
            b = np.clip((h - GAP - np.arange(h) - 0.5) / self.per, 0, self.size[i, 1])
            p[self.cut(i)] = (
                self.zero[i] + a[None, :, None] * self.u[i] + b[:, None, None] * self.v[i]
            )
            face[self.cut(i)] = i
        return p, face

    def covered(self) -> np.ndarray:
        """The points that lie on a face. A triangle has only half of its rectangle."""
        out = np.zeros((self.wide, self.wide), np.uint8)
        corners = np.round((self.spots() * self.wide - 0.5) * 16).astype(np.int32)
        return cv2.fillPoly(out, list(corners), 1, cv2.LINE_8, 4) > 0

    def spots(self) -> np.ndarray:
        """The place of each corner in the texture, as shares."""
        x = self.at[:, None, 0] + GAP + self.corners[..., 0] * self.per
        y = self.at[:, None, 1] + self.box[:, None, 1] - GAP - self.corners[..., 1] * self.per
        return np.stack([x, y], 2) / self.wide


def _back(n: np.ndarray, long: int) -> np.ndarray:
    """Whole numbers -> places on a line of this length that goes to and fro."""
    n = n % (2 * long)
    return np.where(n < long, n, 2 * long - 1 - n)


def widest(good: np.ndarray) -> tuple[int, int]:
    """The longest row of true values: where it starts, and how long it is. If it is too short to say how the line looks, all of the line."""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], good, [0]])))
    start, end = edges[::2], edges[1::2]
    if not len(start) or (end - start).max() < ENOUGH * len(good):
        return 0, len(good)
    k = (end - start).argmax()
    return int(start[k]), int((end - start)[k])


class Paint:
    """Colors of the points of one texture, as far as they are known."""

    def __init__(self, sheet: Sheet, colors: np.ndarray, part: np.ndarray, to: np.ndarray):
        self.sheet, self.colors, self.part = sheet, colors, part
        self.to = to  # horizontal way from the body to the painter
        self.tex = np.zeros((sheet.wide, sheet.wide, 3), np.float32)
        self.known = np.zeros((sheet.wide, sheet.wide), bool)
        self.shade = np.zeros((sheet.wide, sheet.wide), np.float32)  # from `shaded`

    def even(self, which: np.ndarray, narrow: np.ndarray) -> None:
        """All narrow faces of one part that have one color in the plan get one color of the painting, or count as hidden if it shows only a seam of them. which: the face of each point."""
        kinds = np.unique(np.column_stack([self.part, self.colors])[narrow], axis=0)
        for part, *color in kinds.tolist():
            mine = narrow & (self.part == part) & (self.colors == color).all(1)
            on = (which >= 0) & mine[which]
            known = on & self.known
            self.known[on] = known.sum() > ENOUGH * on.sum()
            if self.known[on].any():
                self.tex[on] = nearest(self.tex[known], np.array(color))

    def lit(self) -> np.ndarray:
        """The paint that another face can borrow. A shadow that a tower throws is light and no paint: its points get the light of the others on their face, and none gets brighter than these: a painter can leave a shadow out."""
        tex = self.tex.copy()
        for i in np.unique(self.sheet.places()[1][self.shade > 0]):
            here = self.sheet.cut(i)
            shade, known = self.shade[here], self.known[here]
            dark, sun = known & (shade > 0.9), known & (shade == 0)
            if min(dark.sum(), sun.sum()) > 50:
                gain = np.median(tex[here][sun], 0) / np.median(tex[here][dark], 0).clip(1)
                new = tex[here] * gain.clip(1, 2) ** shade[..., None]
                most = tex[here].sum(2, keepdims=True).clip(np.median(tex[here][sun].sum(1)))
                tex[here] = new * (most / new.sum(2, keepdims=True).clip(1)).clip(None, 1)
        return tex

    def fill(self) -> None:
        """What the painter did not see: from the face that looks to them in its place, then from another one with its color in the plan, then from beside it."""
        s, self.on = self.sheet, self.sheet.covered()
        full, on = np.array(
            [[m[s.cut(i)].mean() for i in range(len(s.out))] for m in (self.known, self.on)]
        )
        self.share = full / np.maximum(on, 0.01)
        self.triangle = on * s.box.prod(1) < 0.75 * (s.box - 2 * GAP).prod(1)
        first, paint, usual = self.known.copy(), self.lit(), self.usual()
        for i in np.flatnonzero(full < 0.999):
            for j in self.like(i):
                self.borrow(i, j, paint, first)
            here, tex = self.known[s.cut(i)], self.tex[s.cut(i)]
            if here.any():
                near = nd.distance_transform_edt(~here, return_distances=False, return_indices=True)
                tex[:] = tex[tuple(near)]
            else:
                tex[:] = usual[tuple(self.colors[i])]

    def like(self, i: int) -> list[int]:
        """Faces whose look fits to this one, the best first."""
        s, n = self.sheet, self.sheet.out[i]
        n = n - 2 * min(0.0, float(n @ self.to)) * self.to  # a back looks as the front does
        size = np.abs(np.log(np.maximum(s.size, 0.1) / np.maximum(s.size[i], 0.1))).sum(1)
        good = (self.share > ENOUGH) & (self.colors == self.colors[i]).all(1)
        good[i] = False
        score = s.out @ n + 0.4 * self.share - 0.3 * size
        same = np.abs(s.out[:, 1] - n[1]) < 0.4
        same &= self.triangle == self.triangle[i]  # no door of a wall on its gable
        out = []
        for m in (good & (self.part == self.part[i]) & (s.out @ n > 0.6), good & same):
            if m.any():
                out.append(int(np.where(m, score, -np.inf).argmax()))
        return out

    def borrow(self, i: int, j: int, paint: np.ndarray, first: np.ndarray) -> None:
        """Copies points of face j to the unknown ones of face i: from the widest stretch that the painter showed and its lower edge, to and fro, and mirrored. A tower can hide the middle of a wall."""
        s = self.sheet
        (w, h), b = s.box[i] - 2 * GAP, s.box[j][1] - 2 * GAP
        showed, on = (s.own(m, j).sum(0) for m in (first, self.on))
        low, a = widest(showed > 0.5 * on)
        cols = GAP + low + _back(w - 1 - np.arange(-GAP, w + GAP) + (a - w) // 2, a)
        rows = GAP + b - 1 - _back(h - 1 - np.arange(-GAP, h + GAP), b)
        from_ = np.ix_(rows, cols)
        new = ~self.known[s.cut(i)] & first[s.cut(j)][from_]
        self.tex[s.cut(i)][new] = paint[s.cut(j)][from_][new]
        self.known[s.cut(i)] |= new

    def usual(self) -> dict:
        """For each color of the plan the usual painted one. A small strip of a wall can lie in the shade. So a color that no face shows well is at least as bright as the others make expect."""
        face, plan = self.sheet.places()[1], np.unique(self.colors, axis=0)
        out, well, change = {}, set(), []
        for c in plan:
            mine = (self.colors == c).all(1)
            on = self.known & np.isin(face, np.flatnonzero(mine))
            if on.sum() > 50:
                out[tuple(c)] = np.median(self.tex[on], 0)
                if self.share[mine].max() > ENOUGH:
                    well.add(tuple(c))
                    change.append(out[tuple(c)].sum() / max(1, c.sum()))
        guess = {tuple(c): np.clip(c * (np.median(change) if change else 1), 0, 255) for c in plan}
        return {
            c: out[c] if c in well else max(out.get(c, g), g, key=sum) for c, g in guess.items()
        }


def seen(cam: Any, p: np.ndarray, out: np.ndarray, of: np.ndarray, shown: np.ndarray) -> tuple:
    """Pixels of the painting for these places, and if they show this very surface. of: the number of its surface, shown: the numbers in the drawing with K times as many pixels."""
    s = cam.see(p)[..., :2].astype(np.float32)
    i, j = ((s[..., k] * K).astype(int) for k in (1, 0))
    ok = (i >= 0) & (j >= 0) & (i < shown.shape[0]) & (j < shown.shape[1])
    way = cam.at - p
    ok &= (way * out).sum(-1) > 0.1 * np.linalg.norm(way, axis=-1)
    ok[ok] = shown[i[ok], j[ok]] == of[ok]
    return s, ok


def inner(shown: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The same surfaces without their edges: there lies a line of the pen, and a painter does not stop at the very pixel. And the narrow surfaces, which are hardly more than two edges: they keep all pixels."""

    def deep(px: int) -> np.ndarray:
        low, high = (f(shown, 2 * px * K + 1) for f in (nd.minimum_filter, nd.maximum_filter))
        return (low == high) & (shown >= 0)

    narrow = np.setdiff1d(shown[shown >= 0], shown[deep(2 * LINE)])
    return np.where(deep(LINE) | np.isin(shown, narrow), shown, -1), narrow


def nearest(colors: np.ndarray, to: np.ndarray) -> np.ndarray:
    """The usual color of that half of the pixels which comes near to the color of the plan. The others are lines of the pen, shadows and what lies beside the part."""
    away = np.linalg.norm(colors - to, axis=1)
    return np.median(colors[away <= np.median(away)], 0)


def _tone(color: np.ndarray) -> np.ndarray:
    """A color without its light: the shade of a thing has the tone of the thing."""
    c = linear(color) + 1e-4
    return c / c.sum(-1, keepdims=True)


def strays(tex: np.ndarray, part: np.ndarray, tree: list[int], land: np.ndarray) -> np.ndarray:
    """Points of a tree with the tone of something else: a painter draws a crown smaller than the plan, and the trunk and the meadow show below it.
    part: which part each point shows, else -1. tree: the crowns and trunks. land: painted colors beside the body."""
    known, out = part >= 0, np.zeros(part.shape, bool)
    tone, of = _tone(cv2.blur(tex, (5, 5))[known]), part[known]
    tones, bad = {n: np.median(tone[of == n], 0) for n in np.unique(of).tolist()}, of < 0
    if len(land):
        tones[-1] = np.median(_tone(land), 0)
    for n in tones.keys() & set(tree):
        others = [t for t in tones.values() if np.linalg.norm(t - tones[n]) > APART]
        away = [np.linalg.norm(tone[of == n] - t, axis=1) for t in (tones[n], *others)]
        bad[of == n] = np.argmin(away, 0) > 0
    out[known] = bad
    return cv2.dilate(out.astype(np.uint8), np.ones((11, 11), np.uint8)) > 0  # with a mixed edge


def usual(sheet: Sheet, which: np.ndarray, tex: np.ndarray, part: np.ndarray) -> np.ndarray:
    """For each face the usual painted color of the walls of its part. The page gives a wall this color up close."""
    out, wall = np.zeros((len(part), 3)), np.abs(sheet.out[:, 1]) < WALL
    which = np.where(sheet.covered(), which, -1)
    for p in np.unique(part):
        mine = part == p
        some = mine & wall if (mine & wall).any() else mine
        out[mine] = np.median(tex[np.isin(which, np.flatnonzero(some))], 0)
    return out.clip(0, 255).astype(np.uint8)


def _showed(s: np.ndarray, ok: np.ndarray, part: np.ndarray, shown: np.ndarray) -> np.ndarray:
    """Which of these good places show this part also in the plan."""
    i, j = ((s[ok][:, k] * K).astype(int) for k in (1, 0))
    out = ok.copy()
    out[ok] = shown[i, j] == part[ok]
    return out


def dress(
    cam: Any,
    q: np.ndarray,
    colors: np.ndarray,
    body: Body,
    face: np.ndarray,
    art: np.ndarray,
    was: Before | None = None,
    doors: Sequence[tuple[int, float]] = (),
    shade: np.ndarray | None = None,
) -> Model:
    """One body at its place. face: which of its faces each pixel of the drawing shows, else -1. doors: from bows.py. shade: from `shaded`. What is finer than the plan lies before something else in the painting."""
    sheet, of = Sheet(q), surfaces(q, body.part)
    shown, narrow = np.where(face >= 0, of[face], -1), of[:0]
    y, x = (np.flatnonzero((shown >= 0).any(k)) for k in (1, 0))
    box = np.s_[:0, :0]
    if len(y):  # only around the body: the whole picture would cost a second for each one
        box = slice(max(0, y[0] - 9), y[-1] + 10), slice(max(0, x[0] - 9), x[-1] + 10)
        shown[box], narrow = inner(shown[box])
    p, which = sheet.places()
    s, ok = seen(cam, p, sheet.out[which], of[which], shown)
    ok &= (which >= 0) & ~(colors[which] == crafts.IRON).all(-1)
    even = np.isin(of, narrow)
    if was:
        shown = np.full_like(was.shown, -1)
        shown[box] = inner(was.shown[box])[0]
        ok &= ~was.new[which] & (~was.fine[which] | _showed(s, ok, body.part[which], shown))
        even |= was.even
    to = (cam.at - q.mean((0, 1))) * (1, 0, 1)
    paint = Paint(sheet, colors, body.part, to / np.linalg.norm(to))
    k = art.shape[1] / cam.w
    paint.tex[:] = cv2.remap(art, s[..., 0] * k - 0.5, s[..., 1] * k - 0.5, cv2.INTER_LINEAR)
    light = (0.6 + 0.5 * np.maximum(0, sheet.out @ SUN)) ** 0.6  # the page has its own sun
    paint.tex /= light[which][..., None]
    paint.known[:] = ok
    if shade is not None:
        i, j = ((s[ok][:, k] * K).astype(int) for k in (1, 0))
        paint.shade[ok] = shade[i, j] * (sheet.out @ SUN > 0)[which[ok]]
    seen_ = ok.astype(np.float32)
    if (body.on == wild.LEAVES).any():
        tree = np.unique(body.part[np.isin(body.on, (wild.LEAVES, wild.WOOD))]).tolist()
        beside = cv2.resize(art, face.shape[::-1], interpolation=cv2.INTER_AREA)[box][face[box] < 0]
        paint.known &= ~strays(paint.tex, np.where(ok, body.part[which], -1), tree, beside)
    paint.even(which, even)
    paint.fill()
    high = paint.tex.max(-1, keepdims=True)
    # Too bright for a picture: the whole color goes down, and not one channel of it.
    paint.tex *= 255 / np.maximum(high, 255)
    tops = bows.built(q, body.part, doors, sheet, (cam, art, seen_))
    windows = panes.built(q, of, sheet, paint, body, tops[0])
    walls = usual(sheet, which, paint.tex, body.part)
    walls[(colors == crafts.IRON).all(1)] = DULL
    return _model(
        q,
        of,
        sheet,
        np.where((which >= 0)[..., None], paint.tex, np.median(paint.tex[which >= 0], 0)),
        np.column_stack([body.on, walls]),
        tuple(np.concatenate(two) for two in zip(tops, windows, strict=True)),
    )


def _model(
    q: np.ndarray, of: np.ndarray, sheet: Sheet, tex: np.ndarray, on: np.ndarray, windows: tuple
) -> Model:
    """on: for each face the number of its surface (wild.py) and the usual color of its walls. windows: from panes.py."""
    p, spots, kind = q.reshape(-1, 3), sheet.spots(), np.repeat(on, 4, 0)
    low, high = p.min(0), p.max(0)
    middle, half = (low + high) / 2, float((high - low).max() / 2)
    key = np.column_stack([np.repeat(of, 4), np.round(p, 2)])
    _, at = np.unique(key, axis=0, return_inverse=True)  # corners of one surface at one place
    way = np.zeros((at.max() + 1, 3))
    np.add.at(way, at.ravel(), np.repeat(sheet.out, 4, 0))
    way = way[at.ravel()]
    way /= np.maximum(np.linalg.norm(way, axis=1), 1e-9)[:, None]
    spot, crown = spots.reshape(-1, 2), on[:, 0] == wild.LEAVES
    glass, where, look = windows
    out = np.repeat(normals(glass), 4, 0)
    more = [(glass.reshape(-1, 3), out, where.reshape(-1, 2), np.repeat(look, 4, 0))]
    if crown.any():
        cards, face, share = wild.twigs(q[crown])
        here = (
            np.einsum("nk,nkd->nd", share, a[crown][face]) for a in (way.reshape(-1, 4, 3), spots)
        )
        look = np.tile((wild.TWIG, 0, 0, 0), (4 * len(cards), 1))
        more.append((cards.reshape(-1, 3), *(np.repeat(a, 4, 0) for a in here), look))
    p, way, spot, kind = (np.concatenate(a) for a in zip((p, way, spot, kind), *more, strict=True))
    mesh = {
        "P": ((p - middle) / half).astype(np.float32),
        "N": way / np.maximum(np.linalg.norm(way, axis=1), 1e-9)[:, None],
        "T": spot,
        "X": np.add(np.arange(0, len(p), 4)[:, None], [[0, 1, 2, 0, 2, 3]]).ravel(),
        "K": kind,
    }
    picture = small.coded(np.clip(tex, 0, 255).astype(np.uint8), ".jpg")
    return Model(slim.write(mesh, picture), middle, half)


def _changed(a: Body, b: Body) -> np.ndarray:
    """The parts of the plan that got a finer form in the walk."""
    parts = range(a.part.max() + 1)
    fine = [not np.array_equal(a.q[a.part == n], b.q[b.part == n]) for n in parts]
    return np.flatnonzero(fine)


def _before(a: Body, b: Body, fine: np.ndarray, shown: np.ndarray) -> Before:
    """a: a body of the plan, b: the same one in the walk. shown: the part of a that each pixel shows."""
    same = b.part[:, None] == a.part
    color = (same & (b.colors[:, None] == a.colors).all(-1)).any(1)
    way = (same & (normals(b.q) @ normals(a.q).T > 0.95)).any(1)
    mine = np.isin(b.part, fine)
    even = mine & ((b.on > 0) | ~way)
    return Before(np.where(np.isin(shown, fine), shown, -1), mine, mine & ~color, even)


def shows(cam: Any, ground: Any, q: np.ndarray, colors: np.ndarray) -> View:
    """What each pixel of the drawing shows. Iron is thinner than the pen of a painter, so it hides nothing."""
    iron = (colors == crafts.IRON).all(1)
    return draw(cam, ground, np.where(iron[:, None, None], q[:, :1], q), colors)


def shaded(view: View, q: np.ndarray) -> np.ndarray:
    """How much something else stands before the sun, from 0 to 1. The edge is soft: a painter does not stop at the very pixel."""
    sunny = (view.face >= 0) & (normals(q) @ SUN > 0)[view.face]
    return cv2.blur((sunny & (view.light <= 0)).astype(np.float32), (LINE * K + 1,) * 2)


def before(place: Any, cam: Any) -> list[Before | None]:
    """For each landmark what the plan has of it. None: the walk has the same forms."""
    things, out, first = list(place.things), [], 0
    fine = [_changed(m["plain"], m["body"]) for m in place.marks]
    if not any(map(len, fine)):
        return [None] * len(fine)
    for i, m in enumerate(place.marks):
        at = m["at"][0], m["up"], m["at"][1]
        things[i] = things[i]._replace(q=np.add(m["plain"].q, at), colors=m["plain"].colors)
    q, colors, n = pictures.faces(things)
    face = shows(cam, place.ground, q, colors).face
    for i, m in enumerate(place.marks):
        mine = (face >= 0) & (n[face] == i)
        shown = np.where(mine, m["plain"].part[(face - first) * mine], -1)
        out.append(_before(m["plain"], m["body"], fine[i], shown) if len(fine[i]) else None)
        first += len(m["plain"].part)
    return out


def models(place: Any, painting: Image.Image) -> list[Model]:
    """One model for each landmark of the place. They are the first of its things."""
    q, colors, n = pictures.faces(place.things)
    big = pictures.larger(place.cam, K)
    view, plan = shows(big, place.ground, q, colors), before(place, big)
    face, shade = view.face, shaded(view, q)
    art = np.asarray(painting.convert("RGB")).astype(np.float32)
    out = []
    for i, mark in enumerate(place.marks):
        mine = np.flatnonzero(n == i)
        own = np.where((face >= mine[0]) & (face <= mine[-1]), face - mine[0], -1)
        doors = bows.doors(mark["parts"], mark["turn"])
        out.append(
            dress(place.cam, q[mine], colors[mine], mark["body"], own, art, plan[i], doors, shade)
        )
    return out
