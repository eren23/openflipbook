"""The painting on one body of the plan."""

import io
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city import crafts, dressed, forms, kit, pictures, wild
from city.drawn import Ground, draw, normals
from city.fit import accessor, texture, unpack
from city.masks import K
from city.planned import FAR, camera

CREAM, GREEN, DARK = (234, 215, 173), (94, 148, 128), (60, 40, 30)


def dressed_body(parts: list, paint: Callable, look: str = "") -> tuple:
    """A body of the plan with a painting on it. paint: what the painter makes of the drawing (the body, the drawing, a new drawing with other colors). look: with these words the walk shows its finer forms.
    Returns the body, for each face its color up close, and 81 colors of its picture."""
    mark = {"turn": 0, "parts": parts, "look": look}
    b = kit.walled(forms.whole(mark), parts)
    cam = pictures.larger(camera(FAR), K)
    ground = Ground((-60, -60), 60.0, np.zeros((3, 3)), np.zeros((120, 120, 3), np.uint8), 1.0)
    drawing = draw(cam, ground, b.q, b.colors)
    painting = paint(b, drawing, lambda colors: draw(cam, ground, b.q, colors).picture)
    face, was = drawing.face, None
    if look:
        fine = kit.walled(forms.whole({**mark, "parts": crafts.grown(mark)}), parts)
        thing = pictures.Thing("large", "", b.q, b.colors)
        at = {"plain": b, "body": fine, "at": (0, 0), "up": 0}
        was = dressed.before(SimpleNamespace(things=[thing], marks=[at], ground=ground), cam)[0]
        b, face = fine, draw(cam, ground, fine.q, fine.colors).face
    shade = None if look else dressed.shaded(drawing, b.q)
    got = dressed.dress(
        camera(FAR), b.q, b.colors, b, face, painting.astype(np.float32), was, shade=shade
    )
    j, data = unpack(got.glb)
    at = j["meshes"][0]["primitives"][0]["attributes"]
    kind, spot = (accessor(j, data, at[k]) for k in ("_KIND", "TEXCOORD_0"))
    art = np.asarray(Image.open(io.BytesIO(texture(j, data, 0))).convert("RGB")).astype(float)
    s, t = np.meshgrid(np.linspace(0.1, 0.9, 9), np.linspace(0.1, 0.9, 9))
    share = np.stack([(1 - s) * (1 - t), s * (1 - t), s * t, (1 - s) * t], -1).reshape(-1, 4)
    u = (np.einsum("pk,fkd->fpd", share, spot.reshape(-1, 4, 2)) * len(art)).astype(int)
    colors = art[u[..., 1], u[..., 0]]
    return b, kind[::4, 1:].astype(float), colors


def dressed_hall(w: float, d: float, look: str = "") -> tuple:
    """A hall with a green roof. In the plan its walls are grey, and the painter gives them another color and a dark door."""

    def paint(b: forms.Body, drawing: Any, again: Callable) -> np.ndarray:
        walls = np.abs(normals(b.q)[:, 1]) < 0.1
        out, (x, y) = (
            again(np.where(walls[:, None], CREAM, b.colors)),
            np.moveaxis(drawing.at, -1, 0)[:2],
        )
        out[(drawing.face >= 0) & (np.abs(x) < 1.5) & (y < 4)] = DARK
        return out

    hall = {"form": "box", "color": "#b8b8b8", "up": 0, "size": [w, d, 6]}
    roof = {"form": "gable", "color": "#5e9480", "up": 6, "size": [w, d, 4]}
    return dressed_body([{**p, "at": [0, 0], "turn": 0} for p in (hall, roof)], paint, look)


def test_a_wall_below_a_gable_has_the_painted_color_of_the_wall():
    """A triangle fills only half of its place in the texture. The other half, and the color of the roof in the plan, are not its color.
    The painter sees one such wall of a hall that shows its narrow side, and none of a hall that shows its long side. There it gets no copy of the door."""
    for size in ((8, 14), (14, 8)):
        b, near, colors = dressed_hall(*size)
        darkest, usual = colors.min(1), np.median(colors, 1)
        end = (b.part == 1) & (np.abs(normals(b.q)[:, 1]) < 0.1)
        slope = (b.part == 1) & (normals(b.q)[:, 1] > 0.3)
        assert end.sum() == 2 and slope.sum() == 2
        assert np.abs(near[end] - CREAM).max() < 30, size
        assert np.abs(usual[end] - CREAM).max() < 30, size
        assert (darkest[end] > 120).all(), size
        assert np.abs(usual[slope] - GREEN).max() < 30, size


def test_eaves_take_no_paint_from_the_wall_behind_them():
    """The painter saw a plain roof that ends at the wall. The walk has eaves, and they lie before the painted wall."""
    b, _, colors = dressed_hall(14, 8, "a hall with a green roof")
    slope = (b.part == 1) & (normals(b.q)[:, 1] > 0.3) & (b.q[..., 2].mean(1) > 0)
    assert slope.sum() == 1 and b.q[slope][..., 2].max() > 4.3
    assert np.abs(colors[slope] - GREEN).max() < 40


def test_the_goods_of_a_stall_keep_the_colors_of_the_plan():
    """The painter saw a closed box below a red roof. What lies on the counters of the stall is new, and it is no part of that box."""
    at = {"at": [0, 0], "turn": 0}
    box = {"form": "box", "color": "#8a6238", "size": [8, 7, 2.4], "up": 0, **at}
    roof = {"form": "pyramid", "color": "#b8402e", "size": [9, 8, 2.5], "up": 2.4, **at}
    b, _, colors = dressed_body([box, roof], lambda _, d, __: d.picture, "a market stall")
    red, goods = b.part == 1, (b.part == 0) & (b.on == wild.PLAIN)
    usual = np.median(colors, 1)
    assert goods.sum() > 50 and np.abs(usual[goods] - b.colors[goods]).max() < 45
    assert np.ptp(colors[red].reshape(-1, 3), 0).max() < 25  # cloth, without the lines of the plan


def test_a_roof_that_turned_has_no_lines_of_the_old_one():
    """In the plan the low roof of a temple front slopes to the painter. In the walk its triangle looks to them. The painter drew that too, with thick lines, and never at the very place of the walk."""
    at = {"at": [0, -3], "turn": 0}
    hall = {"form": "box", "color": "#e6ddc8", "at": [0, 3], "size": [14, 6, 7], "up": 0, "turn": 0}
    beam = {"form": "box", "color": "#e6ddc8", "size": [14, 4, 1], "up": 5, **at}
    roof = {"form": "gable", "color": "#a85a44", "size": [14, 4, 3], "up": 6, **at}
    columns = [
        {**beam, "form": "cylinder", "at": [x, -4], "size": [1, 1, 5], "up": 0} for x in (-5, 0, 5)
    ]

    def paint(b: forms.Body, drawing: Any, _: Callable) -> np.ndarray:
        x, y = np.moveaxis(drawing.at, -1, 0)[:2]
        edge = np.abs(y - 9.2 + 0.45 * np.abs(x)) < 0.5  # the painted triangle is a little higher
        out = drawing.picture.copy()
        out[edge & (drawing.face >= 0) & (y > 5.5)] = (24, 20, 18)
        return out

    b, _, colors = dressed_body([hall, roof, beam, *columns], paint, "a temple with columns")
    top = (b.part == 1) & (normals(b.q)[:, 1] > 0.5)
    assert top.sum() == 2 and (np.abs(normals(b.q)[top][:, 0]) > 0.2).all()
    assert np.ptp(colors[top].reshape(-1, 3), 0).max() < 25 and colors[top][..., 0].min() > 120


def test_a_narrow_part_has_one_color_without_the_lines_of_the_pen():
    """Light columns before a dark hall, and a dark mast on it. The painter puts everything one pixel beside its place, with a dark line around it.
    Such lines cover half of a column. Its color is the one that comes near to the plan, and not the brightest one: a dark mast stays dark."""

    def paint(b: forms.Body, drawing: Any, _: Callable) -> np.ndarray:
        part = np.where(drawing.face >= 0, b.part[drawing.face], -1)
        low, high = (f(part, 2 * K + 1) for f in (nd.minimum_filter, nd.maximum_filter))
        return np.roll(np.where((low != high)[..., None], DARK, drawing.picture), K, 1)

    at = {"up": 0, "turn": 0}
    hall = {"form": "box", "color": "#6a6a70", "at": [0, 2], "size": [14, 4, 6], **at}
    light, dark = "#ead7ad", "#2e3440"
    columns = [
        {"form": "cylinder", "color": light, "at": [x, -3], "size": [1.2, 1.2, 6], **at}
        for x in (-5, -2, 2, 5)
    ]
    mast = {"form": "box", "color": dark, "at": [0, 2], "size": [0.7, 0.7, 6], "up": 6, "turn": 0}
    b, near, colors = dressed_body([hall, *columns, mast], paint)
    upright = np.abs(normals(b.q)[:, 1]) < 0.1
    for part, color in ((1, CREAM), (2, CREAM), (3, CREAM), (4, CREAM), (5, forms.rgb(dark))):
        mine = upright & (b.part == part)
        for got in (near, colors.min(1), np.median(colors, 1)):
            assert np.abs(got[mine] - color).max() < 60, (part, got[mine].min(0), got[mine].max(0))


def test_the_hidden_half_of_a_door_has_the_color_of_its_other_half():
    """A column hides half of a red door. The posts beside it stand in full view, and they are no source for its color."""
    at = {"up": 0, "turn": 0}
    hall = {"form": "box", "color": "#b8b8b8", "at": [0, 2], "size": [14, 4, 6], **at}
    door = {"form": "door", "color": "#a02030", "at": [0, -0.2], "size": [5, 0.5, 5], **at}
    column = {"form": "cylinder", "color": "#ead7ad", "at": [1, -3], "size": [2, 2, 6], **at}
    b, _, colors = dressed_body([hall, door, column], lambda _, drawing, __: drawing.picture)
    leaf = (np.abs(b.colors - forms.rgb("#a02030")).max(1) < 2) & (normals(b.q)[:, 2] > 0.9)
    assert leaf.sum() == 1
    for got in (colors.min(1), np.median(colors, 1)):
        assert np.abs(got[leaf] - forms.rgb("#a02030")).max() < 40, got[leaf]


def test_iron_keeps_its_own_color_and_shines():
    """The bands of a door are thinner than the pen of a painter, who shows only red wood in their place."""
    red, at = forms.rgb("#a02030"), {"up": 0, "turn": 0}
    hall = {"form": "box", "color": "#b8b8b8", "at": [0, 2], "size": [14, 4, 6], **at}
    door = {"form": "door", "color": "#a02030", "at": [0, -0.2], "size": [5, 0.5, 5], **at}

    def wood(b: forms.Body, _: Any, again: Callable) -> np.ndarray:
        return again(np.where((b.colors == crafts.IRON).all(1)[:, None], red, b.colors))

    b, _, colors = dressed_body([hall, door], wood)
    iron = (b.colors == crafts.IRON).all(1)
    assert iron.any() and set(b.on[iron]) == {wild.METAL}
    assert np.median(colors[iron], (0, 1)).max() < 80


def test_a_strip_of_wall_in_the_shade_says_nothing_about_the_other_walls():
    """Two towers stand before a long white hall. The painter sees only a strip of its wall between them, and there it is dark. Nobody sees the other sides: they are white, as in the plan."""
    at, white = {"up": 0, "turn": 0}, "#ead7ad"
    hall = {"form": "box", "color": white, "at": [0, 3], "size": [40, 6, 6], **at}
    roof = {"form": "gable", "color": "#5e9480", "at": [0, 3], "size": [40, 6, 4], "up": 6}
    towers = [
        {"form": "box", "color": "#b8b8b8", "at": [x, -2], "size": [17, 1, 8], **at}
        for x in (-11.5, 11.5)
    ]

    def paint(b: forms.Body, _: Any, again: Callable) -> np.ndarray:
        front = (b.part == 0) & (normals(b.q)[:, 2] > 0.9)
        return again(np.where(front[:, None], 0.6 * b.colors, b.colors))

    b, _, colors = dressed_body([hall, {**roof, "turn": 0}, *towers], paint)
    usual = np.median(colors, 1)
    front = normals(b.q)[:, 2] > 0.9
    walls = (b.part == 0) & (np.abs(normals(b.q)[:, 1]) < 0.1)
    assert usual[walls & front].max() < 170 and (walls & ~front).sum() == 3
    assert np.abs(usual[walls & ~front] - CREAM).max() < 30, usual[walls & ~front]


def test_a_hidden_wall_takes_only_what_the_painter_showed():
    """A tower stands before the middle of a long hall, with a dark shade beside it. The back of the hall is no copy of this shade: it goes on with the wall that the painter showed."""
    at = {"up": 0, "turn": 0}
    hall = {"form": "box", "color": "#ead7ad", "at": [0, 5], "size": [40, 8, 8], **at}
    tower = {"form": "box", "color": "#b8b8b8", "at": [0, -2], "size": [14, 6, 14], **at}

    def paint(b: forms.Body, drawing: Any, _: Callable) -> np.ndarray:
        x, out = drawing.at[..., 0], drawing.picture.copy()
        front = (b.part == 0) & (normals(b.q)[:, 2] > 0.9)
        out[(drawing.face >= 0) & front[drawing.face] & (np.abs(x) < 9)] = DARK
        return out

    b, _, colors = dressed_body([hall, tower], paint)
    back = (b.part == 0) & (normals(b.q)[:, 2] < -0.9)
    across = np.median(colors[back].reshape(9, 9, 3), 0)  # nine places from one end to the other
    assert back.sum() == 1 and (across.min(1) < 120).sum() < 3, across.round()


def under_a_tower() -> list:
    hall = {"form": "box", "color": "#b8b8b8", "up": 0, "size": [16, 8, 5], "at": [0, 0]}
    roof = {"form": "gable", "color": "#5e9480", "up": 5, "size": [16, 8, 4], "at": [0, 0]}
    tower = {"form": "box", "color": "#8a6a4a", "up": 0, "size": [3, 3, 16], "at": [-11, -5]}
    return [{**p, "turn": 0} for p in (hall, roof, tower)]


def test_the_shadow_of_a_tower_stays_on_the_side_where_the_painter_saw_it():
    """A tower throws its shadow on the front of a roof. The back of the roof looks as the front does, without the shadow: it lies on another side of the house."""
    b, _, colors = dressed_body(under_a_tower(), lambda body, drawing, again: drawing.picture)
    slope = (b.part == 1) & (normals(b.q)[:, 1] > 0.3)
    front = slope & (normals(b.q)[:, 2] > 0.1)
    back = slope & (normals(b.q)[:, 2] < -0.1)
    dark = colors.sum(2) < 0.8 * np.median(colors.sum(2), 1)[:, None]
    assert front.sum() == back.sum() == 1
    assert 0.05 < dark[front].mean() < 0.5
    assert dark[back].mean() < 0.01


def test_a_shadow_that_the_painter_left_out_makes_no_bright_spot():
    """He paints only the left two thirds of the shadow. The rest is as bright as the roof beside it, and it stays so on the back."""

    def paint(body, drawing, again):
        at = np.nan_to_num(drawing.at[..., 0], nan=99)
        light = np.where((drawing.light <= 0) & (at > -4), 1 / 0.65, 1)
        return (drawing.picture * light[..., None]).clip(0, 255)

    b, _, colors = dressed_body(under_a_tower(), paint)
    slope = (b.part == 1) & (normals(b.q)[:, 1] > 0.3)
    back = colors[slope & (normals(b.q)[:, 2] < -0.1)].sum(2)
    assert (back > 1.2 * np.median(back)).mean() < 0.01
