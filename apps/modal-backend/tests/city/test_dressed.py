"""The painting on one body of the plan."""

import io

import numpy as np
from PIL import Image

from city import dressed, forms, kit, pictures
from city.drawn import Ground, draw, normals
from city.fit import accessor, texture, unpack
from city.masks import K
from city.planned import FAR, camera

CREAM, GREEN, DARK = (234, 215, 173), (94, 148, 128), (60, 40, 30)


def dressed_hall(w: float, d: float) -> tuple:
    """A hall with a green roof. In the plan its walls are grey, and the painter gives them another color and a dark door.
    Returns the body, for each face its color up close, and the darkest and the usual color of its picture."""
    hall = {"form": "box", "color": "#b8b8b8", "up": 0, "size": [w, d, 6]}
    roof = {"form": "gable", "color": "#5e9480", "up": 6, "size": [w, d, 4]}
    parts = [{**p, "at": [0, 0], "turn": 0} for p in (hall, roof)]
    b = kit.walled(forms.whole({"turn": 0, "parts": parts}), parts)
    cam = pictures.larger(camera(FAR), K)
    ground = Ground((-60, -60), 60.0, np.zeros((3, 3)), np.zeros((120, 120, 3), np.uint8), 1.0)
    walls = np.abs(normals(b.q)[:, 1]) < 0.1
    drawing = draw(cam, ground, b.q, b.colors)
    painting = draw(cam, ground, b.q, np.where(walls[:, None], CREAM, b.colors)).picture
    x, y = drawing.at[..., 0], drawing.at[..., 1]
    painting[(drawing.face >= 0) & (np.abs(x) < 1.5) & (y < 4)] = DARK
    got = dressed.dress(camera(FAR), b.q, b.colors, b, drawing.face, painting.astype(np.float32))
    j, data = unpack(got.glb)
    at = j["meshes"][0]["primitives"][0]["attributes"]
    kind, spot = (accessor(j, data, at[k]) for k in ("_KIND", "TEXCOORD_0"))
    art = np.asarray(Image.open(io.BytesIO(texture(j, data, 0))).convert("RGB")).astype(float)
    s, t = np.meshgrid(np.linspace(0.1, 0.9, 9), np.linspace(0.1, 0.9, 9))
    share = np.stack([(1 - s) * (1 - t), s * (1 - t), s * t, (1 - s) * t], -1).reshape(-1, 4)
    u = (np.einsum("pk,fkd->fpd", share, spot.reshape(-1, 4, 2)) * len(art)).astype(int)
    colors = art[u[..., 1], u[..., 0]]
    return b, kind[::4, 1:].astype(float), colors.min(1), np.median(colors, 1)


def test_a_wall_below_a_gable_has_the_painted_color_of_the_wall():
    """A triangle fills only half of its place in the texture. The other half, and the color of the roof in the plan, are not its color.
    The painter sees one such wall of a hall that shows its narrow side, and none of a hall that shows its long side. There it gets no copy of the door."""
    for size in ((8, 14), (14, 8)):
        b, near, darkest, usual = dressed_hall(*size)
        end = (b.part == 1) & (np.abs(normals(b.q)[:, 1]) < 0.1)
        slope = (b.part == 1) & (normals(b.q)[:, 1] > 0.3)
        assert end.sum() == 2 and slope.sum() == 2
        assert np.abs(near[end] - CREAM).max() < 30, size
        assert np.abs(usual[end] - CREAM).max() < 30, size
        assert (darkest[end] > 120).all(), size
        assert np.abs(usual[slope] - GREEN).max() < 30, size
