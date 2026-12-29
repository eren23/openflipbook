"""The painted colors of the land. The page has one usual color for each kind of ground. These pictures say how much each place differs from it."""

from typing import Any

import numpy as np
from scipy import ndimage as nd

from city import hills
from city.masks import K
from city.materials import linear
from city.painted import CELL

LEAST, MOST = 0.1, 7.9  # grass beside snow, and snow on grass, against the usual color
SNOW, COLD = 0.35, 0.9  # snow is at least this light, and nearly as blue as it is red. Sand is not
ROCK = np.array([0.3, 0.27, 0.23])  # the mountains of the page, if the painting shows no rock


def spread(got: np.ndarray, seen: np.ndarray, sizes: tuple, rest: np.ndarray) -> np.ndarray:
    """A hidden point gets the mean of what is around it, first from far away and then from near (sizes, in points). rest: where nothing is seen."""
    out, (size, least) = rest.copy(), sizes
    while size >= least and seen.any():
        part = nd.gaussian_filter(seen.astype(float), size)
        for i in range(3):
            mean = nd.gaussian_filter(got[..., i] * seen, size) / np.maximum(part, 1e-6)
            out[..., i] += (mean - out[..., i]) * np.minimum(1, part / 0.01)
        size /= 2
    return out


class Tint:
    """b: the built place. kinds: its kinds of ground, the fourth one is wild land and the fifth one sand or earth. All colors come in pairs, from the painting and from the drawing: only a drawing knows the land that no painter sees."""

    def __init__(self, b: Any, kinds: list):
        self.b, w = b, b.w
        art = np.dstack([nd.grey_closing(w.art[..., i], 3) for i in range(3)])  # no thin lines
        self.light = np.repeat(np.repeat(linear(art), K, 0), K, 1)
        self.at = np.stack([w.gx, w.rise, w.gz], -1)
        self.both = np.stack([w.top(self.light), b.drawn(self.at)])
        self.base, self.seen, found = np.ones(self.both.shape), np.zeros(w.shape, bool), []
        for m in kinds:
            usual, part = self.usual(m & ~b.crag)
            found.append(usual)
            if usual is not None:
                self.base[:, m], self.seen = usual, self.seen | part
        if b.woods.any():  # nobody sees the ground of a forest: it gets the color of the trees
            if found[3] is None:
                self.base[:, b.woods] = np.median(self.both[:, b.woods], 1, keepdims=True)
            self.seen |= b.woods
        wild = [v for v in found[3:] if v is not None]
        self.land = wild[0] if wild else np.median(self.both[:, b.gin], 1, keepdims=True)
        rock, self.high = self.usual(b.crag)
        self.rock = np.stack([ROCK, ROCK])[:, None] if rock is None else rock

    def usual(self, m: np.ndarray) -> tuple:
        """The usual colors of these points, and which of them the painter sees."""
        m = nd.binary_erosion(m & self.b.seen_ground & self.b.gin)
        enough = m.sum() * CELL**2 > 40
        return np.median(self.both[:, m], 1, keepdims=True) if enough else None, m & enough

    def snow(self, loose: np.ndarray) -> np.ndarray:
        """Where snow lies on loose ground: what no mason paved and the painter left white. A hidden point is like the ground around it."""
        seen = loose & self.seen
        color = spread(self.both[0], seen, (8 / CELL, 1 / CELL), np.zeros(self.both[0].shape))
        return loose & (color.min(-1) > SNOW) & (color[..., 2] > COLD * color[..., 0])

    def mixed(self, both: Any, land: Any, seen: tuple, bare: np.ndarray, sizes: tuple) -> Any:
        """How much the colors differ from the usual ones, as the page reads it: the third root, 128 is equal. Rock takes its colors from rock, and other land from other land."""
        out = []
        for usual, m in zip((land, self.rock[:, None]), seen, strict=True):
            got, rest = np.cbrt(np.clip(both / usual, LEAST, MOST))
            out.append(spread(got, m, sizes, rest))
        got = out[0] + (out[1] - out[0]) * bare[..., None]
        return (got * 128).round().clip(0, 255).astype(np.uint8)

    def near(self, frame: list, around: tuple | None) -> np.ndarray:
        """The town, one point for 2 m. around: the first point, the cell and the colors of the big map. This map is larger than the work map, and the last row there must not run on over the land behind it."""
        w = self.b.w
        bare = self.b.bare(self.at) if self.b.peaks else np.zeros(w.shape)
        got = self.mixed(self.both, self.base, (self.seen, self.high), bare, (8 / CELL, 1 / CELL))
        gx, gz = np.meshgrid(
            np.arange(0.5, frame[2] / 2) * 2 + frame[0], np.arange(0.5, frame[3] / 2) * 2 + frame[1]
        )

        def look(colors: np.ndarray, first: Any, cell: float) -> tuple:
            at = np.stack([(gz - first[1]) / cell, (gx - first[0]) / cell])
            last = np.reshape(colors.shape[:2], (2, 1, 1)) - 1
            here = [
                nd.map_coordinates(colors[..., i], at, order=1, mode="nearest") for i in range(3)
            ]
            return np.dstack(here), ((at < 0) | (at > last)).any(0)

        town, beyond = look(got, w.zero + CELL / 2, CELL)
        if around:
            zero, cell, land = around
            town[beyond] = look(land, zero, cell)[0][beyond]
        return town

    def far(self, zero: list, cell: float, rise: np.ndarray) -> np.ndarray:
        """All land on the grid of the mountains. The fourth number: how much of a point is bare rock."""
        b, w, (i, j) = self.b, self.b.w, np.indices(rise.shape)
        at = np.stack([j * cell + zero[0], rise, i * cell + zero[1]], -1)
        s, bare = w.cam.see(at), b.bare(at)
        u, v = (np.where(s[..., 2] > 1, s[..., k] * K, -1).astype(int) for k in (0, 1))
        seen = (u >= 0) & (v >= 0) & (u < w.size[0]) & (v < w.size[1])
        seen &= hills.seen(w.cam, rise, zero, cell)
        seen[seen] = (b.shown() | w.area("woods"))[v[seen], u[seen]]
        both = np.stack([np.ones(at.shape), b.drawn(at)])
        both[0][seen] = self.light[v[seen], u[seen]]
        parts = seen & (bare < 0.5), seen & (bare > 0.5)
        got = self.mixed(both, self.land[:, None], parts, bare, (b.hidden / cell, 1))
        return np.dstack([got, (bare * 255).astype(np.uint8)])
