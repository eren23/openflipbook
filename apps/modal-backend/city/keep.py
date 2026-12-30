"""Did a painter keep the shape of a view? Compares the painted picture with the 3D view under it, and takes back what was invented.

A picture is an array of 0 to 255 with three colors. fixed: the points on walls and ground where nobody stands.
"""

import numpy as np
from scipy import ndimage as nd

TILE, FAR = 128, 40  # pixels of a piece of the picture, and how far away it is searched
STEADY = 0.01  # a piece that moved less than this share of the width stands still
ALIKE = 0.45  # the least likeness of two pieces that show the same lines
OWN = 0.4  # the same around the lines of the view alone. In 31 painted views 95 of 100 pieces are above 0.54, and below 0.26 beside their place
GRAY = np.array([0.299, 0.587, 0.114])


def _soft(p: np.ndarray, r: float = 14) -> np.ndarray:
    return nd.gaussian_filter(p, (r, r, 0))


def _lines(p: np.ndarray) -> np.ndarray:
    """Strong edges, the same for dark on light and for light on dark."""
    g = nd.gaussian_filter(p @ GRAY, 1.6)
    e = np.hypot(nd.sobel(g, 0), nd.sobel(g, 1))
    e = e / (nd.uniform_filter(e, 61) + 12)
    return nd.gaussian_filter(np.clip(e, 0, 4), 1.2)


def shift(a: np.ndarray, b: np.ndarray, far: int = FAR) -> tuple[int, int, float]:
    """How far piece b moved against piece a (right, down), and how alike they are then (-1 to 1)."""
    h, w = a.shape
    win = np.hanning(h)[:, None] * np.hanning(w)[None]
    a, b = (a - a.mean()) * win, (b - b.mean()) * win
    f, g = (np.fft.rfft2(q, (2 * h, 2 * w)) for q in (a, b))
    c = np.fft.fftshift(np.fft.irfft2(np.conj(f) * g))
    c = c[h - far : h + far + 1, w - far : w + far + 1]
    y, x = np.unravel_index(c.argmax(), c.shape)
    alike = c.max() / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9)
    return int(x) - far, int(y) - far, float(alike)


def there(a: np.ndarray, b: np.ndarray, near: int = 17) -> float:
    """How alike b is around the strong lines of a, at the same place (-1 to 1). New lines beside them do not count."""
    on = nd.maximum_filter(a, near) > max(0.8, 0.45 * a.max())
    if on.sum() < 60:
        return 1.0
    a, b = a[on] - a[on].mean(), b[on] - b[on].mean()
    return float((a * b).sum() / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9))


def steps(view: np.ndarray, painted: np.ndarray) -> np.ndarray:
    """All pieces of the view that have lines: x, y, what shift() says, and what there() says."""
    a, b = _lines(view), _lines(painted)
    out = []
    for y in range(0, a.shape[0] - TILE + 1, TILE // 2):
        for x in range(0, a.shape[1] - TILE + 1, TILE // 2):
            t = np.s_[y : y + TILE, x : x + TILE]
            if a[t].std() > 0.25:
                out.append((x, y, *shift(a[t], b[t]), there(a[t], b[t])))
    return np.array(out, float).reshape(-1, 6)


def still(moved: np.ndarray, width: int) -> float:
    """The share of the pieces that stand still, among those that are in both pictures. A piece with new lines has no way, and good() takes its paint back."""
    way = np.hypot(moved[:, 2], moved[:, 3])[moved[:, 4] >= ALIKE]
    return float((way < STEADY * width).mean()) if len(way) else 0.0


def _light(a: np.ndarray, b: np.ndarray, fixed: np.ndarray) -> list[np.ndarray]:
    """How the painter changed the light of the whole picture: a line for each color. a, b: soft pictures."""
    s = fixed[::8, ::8]
    return [np.polyfit(a[::8, ::8, c][s], b[::8, ::8, c][s], 1) for c in range(3)]


def _in(p: np.ndarray, light: list[np.ndarray]) -> np.ndarray:
    return np.stack([np.polyval(q, p[..., c]) for c, q in enumerate(light)], -1)


def good(
    view: np.ndarray,
    painted: np.ndarray,
    fixed: np.ndarray,
    moved: np.ndarray,
    most: float = 30,
) -> np.ndarray:
    """Where the paint may stay: the lines stand still, and the area keeps its color. A painter may add detail: boards on a plain wall, a thin iron band."""
    odd, seen = np.zeros(fixed.shape), np.zeros(fixed.shape)
    for x, y, dx, dy, alike, own in moved:
        t = np.s_[int(y) : int(y) + TILE, int(x) : int(x) + TILE]
        seen[t] += 1
        other = np.hypot(dx, dy) > STEADY * fixed.shape[1] or alike < ALIKE
        odd[t] += other and own < OWN
    a, b = _soft(view.astype(float), 20), _soft(painted.astype(float), 20)
    color = np.abs(b - _in(a, _light(a, b, fixed))).max(-1) < most
    return nd.binary_erosion(
        (odd < 0.5 * np.maximum(seen, 1)) & color, iterations=6, border_value=1
    )


def things(near: np.ndarray, jump: float = 0.004) -> np.ndarray:
    """A number for each thing of a view. near is 1 / distance: on a flat face it changes evenly, at the edge of a thing it does not."""
    edge = near <= 0
    for axis in (0, 1):
        q = np.moveaxis(near, axis, 0)
        bend = np.abs(q[:-2] - 2 * q[1:-1] + q[2:]) > jump * q[1:-1]
        np.moveaxis(edge, axis, 0)[1:-1] |= bend
    n, _ = nd.label(~nd.binary_dilation(edge))
    next_to = nd.distance_transform_edt(n == 0, return_distances=False, return_indices=True)
    return n[tuple(next_to)]


def lost(bad: np.ndarray, thing: np.ndarray, share: float = 0.5) -> np.ndarray:
    """A thing that is more than half wrong loses all its paint. With less, the 3D view fills the wrong places in the light of the paint (mend)."""
    n = thing.ravel()
    part = np.bincount(n, bad.ravel()) / np.maximum(np.bincount(n), 1)
    return (part > share)[thing]


def _within(p: np.ndarray, m: np.ndarray, r: float) -> np.ndarray:
    """A soft picture of one area alone, without the colors of what stands beside it."""
    n = np.maximum(nd.gaussian_filter(m.astype(float), r), 1e-3)
    return np.stack([nd.gaussian_filter(p[..., c] * m, r) / n for c in range(3)], -1)


def _news(
    v: np.ndarray, p: np.ndarray, sky: np.ndarray, most: float = 40, least: float = 0.0001
) -> tuple[np.ndarray, list[np.ndarray] | None]:
    """New things in the sky: where the painted sky is not the sky of the view in another light. And this light."""
    sky = nd.binary_erosion(sky, iterations=8)
    if sky.mean() < 0.01:
        return np.zeros(sky.shape, bool), None
    a, b = _within(v, sky, 5), _within(p, sky, 5)
    light = [np.polyfit(a[sky][:, c], b[sky][:, c], 1) for c in range(3)]
    odd = (np.abs(b - _in(a, light)).max(-1) > most) & sky
    n, _ = nd.label(odd)
    return odd & (np.bincount(n.ravel())[n] > least * odd.size), light


def mend(
    view: np.ndarray, painted: np.ndarray, fixed: np.ndarray, ok: np.ndarray, sky: np.ndarray
) -> tuple[np.ndarray, float]:
    """Takes back what the painter invented: there the 3D view comes through, in the light that the painter gave to the walls around it. Gives the picture and the share that was mended."""
    v, p = view.astype(float), painted.astype(float)
    new, over = _news(v, p, sky)
    new = nd.binary_dilation(new, iterations=14) & nd.binary_dilation(sky, iterations=4)
    bad = nd.binary_opening(fixed & ~ok, iterations=4)
    walls = _in(v, _light(_soft(v), _soft(p), fixed))
    walls += _within(p - walls, fixed & ok, 24)
    for m, own in ((new, _in(v, over) if over else walls), (bad, walls)):
        wide = nd.binary_dilation(m, iterations=5).astype(float)
        k = np.clip(nd.gaussian_filter(wide, 4), 0, 1)[..., None]
        p = p * (1 - k) + own * k
    return np.clip(p, 0, 255).astype(np.uint8), float((new | bad).mean())


def level(
    view: np.ndarray, painted: np.ndarray, fixed: np.ndarray, most: float = 1.25
) -> np.ndarray:
    """The painted picture in the light of the view, so that paint and bare wall fit together."""
    s = fixed[::8, ::8]
    a, b = (_soft(q.astype(float))[::8, ::8][s] for q in (view, painted))
    gain = [np.clip(np.polyfit(b[:, c], a[:, c], 1)[0], 1 / most, most) for c in range(3)]
    return np.clip((painted - b.mean(0)) * gain + a.mean(0), 0, 255).astype(np.uint8)


def moving(full: np.ndarray, bare: np.ndarray, least: int = 9, leaf: int = 30) -> np.ndarray:
    """People, leaves and their shadows: what the full picture shows and the one of walls and ground does not. A thin line is only an edge that was drawn a little differently."""
    square = np.ones((3, 3))
    d = np.abs(full.astype(int) - bare.astype(int)).max(-1)
    core = nd.binary_propagation(nd.binary_opening(d > least, square), mask=d > least)
    core = nd.binary_closing(np.pad(core, 12), square, iterations=4)[12:-12, 12:-12]
    n, _ = nd.label(core)
    core &= np.bincount(n.ravel())[n] > 40
    # Single leaves with sky between them are one tree.
    crown = nd.binary_closing(np.pad(d > leaf, 12), square, iterations=3)[12:-12, 12:-12]
    trees = nd.binary_opening(crown, square, iterations=2)
    return nd.binary_dilation(nd.binary_fill_holes(core | trees), iterations=4)


def clean(mask: np.ndarray, edge: float = 5) -> np.ndarray:
    """Where paint counts (0 to 1): without crumbs, and with a soft edge around people, because a painter draws their outlines a little wider."""
    m = nd.binary_closing(np.pad(mask, 8), np.ones((5, 5)))[8:-8, 8:-8]
    n, _ = nd.label(~m)
    m |= (np.bincount(n.ravel())[n] < 60) & (n > 0)
    near = nd.distance_transform_edt(np.pad(m, 1, constant_values=True))[1:-1, 1:-1]
    return np.clip((near - edge * 0.4) / (edge * 0.6), 0, 1)


def behind(near: np.ndarray, r: int = 3, jump: float = 0.015) -> np.ndarray:
    """The points right behind the edge of a nearer thing. The painter draws the outline of the thing over them, and from another place it would be a line on the wall behind. near: 1 / distance. On a flat face it changes evenly, so the nearest and the farthest neighbor cancel out."""
    window = 2 * r + 1
    ends = nd.maximum_filter(near, window) + nd.minimum_filter(near, window)
    return ends - 2 * near > jump * near


def wrong(fixed: np.ndarray, ok: np.ndarray) -> list[str]:
    """The places that the painter changed, in words."""
    h, w = ok.shape
    n, count = nd.label(nd.binary_opening(fixed & ~ok, iterations=8))
    out = []
    for i in range(1, count + 1):
        if (n == i).mean() > 0.01:
            y, x = nd.center_of_mass(n == i)
            up = "upper " if y < h / 3 else "lower " if y > h * 0.6 else ""
            out.append(up + ("left" if x < w / 3 else "right" if x > w * 2 / 3 else "middle"))
    return list(dict.fromkeys(out))
