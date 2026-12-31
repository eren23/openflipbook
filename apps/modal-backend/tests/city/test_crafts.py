"""The finer forms of a landmark: what the words of its plan say, and what a mason or a carpenter always does."""

import json
from pathlib import Path

import numpy as np
import pytest

import city
from city import crafts, forms, kit, wild
from city.drawn import normals
from city.planned import Planned, _foot, draft

WALL, ROOF = "#e3d3ae", "#8c3b2e"


def part(form: str, size: list, at: tuple = (0, 0), up: float = 0, color: str = WALL) -> dict:
    return {"form": form, "size": size, "at": list(at), "up": up, "turn": 0, "color": color}


def built(look: str, *parts: dict) -> forms.Body:
    mark = {"look": look, "turn": 0, "parts": list(parts)}
    return kit.walled(forms.whole({**mark, "parts": crafts.grown(mark)}), mark["parts"])


def hidden(q: np.ndarray, y: float, half: float) -> np.ndarray:
    """From the front, between -half and half: where a body hides the sky at this height. One value for each 5 cm."""
    x, out = np.arange(-half, half, 0.05), np.zeros(round(40 * half), bool)
    for f in q:
        a, b = f, np.roll(f, -1, 0)
        cut = (a[:, 1] - y) * (b[:, 1] - y) < 0
        if cut.sum() >= 2:
            a, b = a[cut], b[cut]
            at = a[:, 0] + (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / (b[:, 1] - a[:, 1])
            out |= (x[: len(out)] >= at.min()) & (x[: len(out)] <= at.max())
    return out


def runs(v: np.ndarray) -> int:
    return int((np.diff(np.concatenate([[0], v.astype(int)])) == 1).sum())


@pytest.mark.parametrize("form", ("box", "cylinder"))
def test_battlements_are_teeth_on_the_edge_of_a_flat_top(form):
    q = built("a grey tower with battlements", part(form, [10, 10, 20])).q
    teeth = q[q[..., 1].max(1) > 20.05]
    far = np.abs(teeth[..., [0, 2]]).max(-1) if form == "box" else np.hypot(*teeth[..., [0, 2]].T).T
    assert len(teeth) and far.min() > 3.8 and far.max() < 5.05
    front = teeth[(teeth[..., 2] > 2).all(1)]
    assert runs(hidden(front, 20.5, 5)) >= 3  # with air between them
    assert len(built("a grey tower", part(form, [10, 10, 20])).q) < len(q)


def test_a_disk_that_the_words_call_a_water_wheel_has_spokes():
    """Plans from before December 29, 2026 have no form for a wheel."""
    disk, wheel = part("disk", [6, 1, 6], color="#5e3f26"), part("wheel", [6, 1, 6])

    def forms_of(look: str, *parts: dict) -> list[str]:
        return [p["form"] for p in crafts.grown({"look": look, "parts": list(parts)})]

    assert forms_of("Domed lodge of brown sticks, little water wheel", disk) == ["wheel"]
    assert forms_of("a mill with a mossy mill-wheel", disk) == ["wheel"]
    assert forms_of("timber hall with a round window", disk) == ["disk"]
    # this plan has its own wheel, so its disk is something else
    assert forms_of("a mill with a water wheel and a clock", wheel, disk) == ["wheel", "disk"]


def test_no_battlements_stand_below_a_roof():
    tower = part("box", [10, 10, 20])
    q = built("battlements and a red roof", tower, part("pyramid", [11, 11, 8], up=20)).q
    body = built("a red roof", tower, part("pyramid", [11, 11, 8], up=20)).q
    assert len(q) == len(body)


@pytest.mark.parametrize("turn", (0, 90))
def test_a_wing_with_a_small_turret_keeps_its_battlements(turn):
    wing = {**part("box", [16, 8, 10]), "turn": turn}
    at = (0, 6) if turn else (6, 0)
    turret = part("cylinder", [4, 4, 6], at, up=10)
    body = built("a wing with battlements", wing, turret)
    q = body.q[body.part == 0]
    teeth = q[q[..., 1].max(1) > 10.05].mean(1)
    plan = teeth[:, [0, 2]] * (1, -1)
    assert len(teeth) and (np.abs(plan - at).max(1) > 1.5).all()  # none inside the turret
    assert (np.hypot(*plan.T) > 3).all() and len(teeth) > 40
    half = built("battlements", wing, part("box", [12, 8, 3], up=10))
    assert half.q[half.part == 0][..., 1].max() == pytest.approx(10)


def test_broken_battlements_are_a_ring_of_stumps_and_no_needles():
    """A plan has no form for them, so it takes needles. The painter draws an open ring."""
    rim = part("cylinder", [14, 14, 3], up=64)
    body = built(
        "a wider rim on top with broken battlements", rim, part("needles", [12, 12, 5], up=67)
    )
    ring = body.q[body.part == 1]
    assert np.hypot(ring[..., 0], ring[..., 2]).min() > 4.5
    tops = [f[..., 1].max() for f in ring if normals(f[None])[0, 1] > 0.9]
    assert len(tops) > 6 and np.std(tops) > 0.15 and max(tops) < 67 + 5


def test_a_market_stall_is_open_and_has_goods():
    body = built(
        "six small market stalls heaped with goods, each under its own cloth canopy",
        part("box", [5, 4, 2.2]),
        part("pyramid", [6, 5, 2], up=2.2, color=ROOF),
    )
    low = body.q[body.part == 0]
    assert hidden(low, 1.7, 2.5).mean() < 0.15 and hidden(low, 0.5, 2.5).mean() > 0.95
    goods = (body.part == 0) & (body.on == wild.PLAIN)
    assert len(np.unique(body.colors[goods], axis=0)) >= 4
    assert body.q[goods][..., 1].min() > 0.7 and body.q[goods][..., 1].max() < 1.8
    cloth = body.part == 1
    assert (body.on[cloth] == wild.PLAIN).all()
    assert (normals(body.q[cloth])[:, 1] < -0.3).any()  # somebody below it sees cloth


def test_a_hut_with_a_door_is_no_stall():
    body = built(
        "a hut beside the market",
        part("box", [5, 4, 2.4]),
        part("pyramid", [6, 5, 2], up=2.4),
        part("door", [1.4, 0.4, 2], at=(0, -2.1)),
    )
    assert hidden(body.q[body.part == 0], 1.7, 2.5).mean() > 0.95


@pytest.mark.parametrize("size", ([32, 0.6, 1.4], [0.6, 32, 1.4]))
def test_a_fence_has_posts_and_rails(size):
    body = built("a cattle pen with low wooden rail fences", part("box", size))
    q = body.q if size[0] > 1 else body.q[..., [2, 1, 0]]
    share = [hidden(q, y, 16).mean() for y in np.arange(0.05, 1.4, 0.05)]
    assert min(share) < 0.12 and max(share) > 0.95 and np.mean(share) < 0.6
    wide, high, deep = np.ptp(q, (0, 1))
    assert abs(wide - 32) < 0.01 and abs(high - 1.4) < 0.01 and deep < 0.3
    assert (built("a low garden wall", part("box", size)).on == 0).all()


def test_a_roof_reaches_over_its_walls():
    house, roof = part("box", [22, 18, 12]), part("gable", [22, 18, 8], up=12, color=ROOF)
    body = built("a playhouse with a red roof", house, roof)
    top, red = body.q[body.part == 1], np.array(forms.rgb(ROOF), float)
    assert np.abs(top[..., 2]).max() > 9.3 and np.abs(top[..., 0]).max() > 11.2
    assert top[..., 1].min() < 11.9 and abs(top[..., 1].max() - 20) < 1e-6
    out, shade = normals(top), body.colors[body.part == 1] / red
    is_red = np.ptp(shade, 1) < 0.01
    ends = np.abs(out[:, 0]) > 0.999
    assert ends.sum() == 2 and not is_red[ends].any()  # the wall below it goes up to the ridge
    assert np.allclose(np.abs(top[ends][..., 0]), 11) and is_red[~ends].sum() >= 8
    assert (out[:, 1] < -0.3).any()  # somebody below the eaves does not look into the roof


def test_thatch_is_thicker_than_tiles():
    parts = part("box", [22, 18, 12]), part("gable", [22, 18, 8], up=12, color=ROOF)
    tiles, straw = (built(look, *parts) for look in ("a tiled roof", "a thatched roof"))
    assert straw.q[straw.part == 1][..., 1].min() < tiles.q[tiles.part == 1][..., 1].min() - 0.2


def test_a_pointed_roof_as_wide_as_its_tower_gets_eaves():
    tower, roof = part("box", [16, 26, 23]), part("pyramid", [16, 26, 10], up=23, color=ROOF)
    top = (body := built("a black roof", tower, roof)).q[body.part == 1]
    assert np.abs(top[..., 0]).max() > 8.3 and np.abs(top[..., 2]).max() > 13.3
    assert abs(top[..., 1].max() - 33) < 1e-6 and 22 < top[..., 1].min() < 23
    wide = part("pyramid", [18, 28, 10], up=23, color=ROOF)
    assert np.abs(built("a black roof", tower, wide).q[..., 0]).max() == pytest.approx(9)


def test_a_row_of_columns_carries_a_triangle():
    columns = [part("cylinder", [2, 2, 11], at=(x, -11)) for x in (-12, -7, -2, 2, 7, 12)]
    beam, roof = (
        part("box", [29, 5, 2], at=(0, -10), up=11),
        part("gable", [29, 5, 4], (0, -10), 13),
    )
    body = built("six columns carry a flat beam and a low red roof", *columns, beam, roof)
    top = body.q[body.part == 7]
    ends = np.abs(normals(top)[:, 2]) > 0.999
    assert ends.sum() == 2 and np.ptp(top[ends][..., 0]) == pytest.approx(29)
    top = built("a low red roof", beam, roof).q
    assert np.ptp(top[np.abs(normals(top)[:, 0]) > 0.999][-2:][..., 2]) == pytest.approx(5)


def test_finer_forms_move_no_landmark():
    """A place that is painted already keeps each landmark where the painting has it."""
    plan = json.loads((Path(city.__file__).parent / "reed-bank.json").read_text())
    hut, roof = part("box", [6, 5, 2.4]), part("gable", [6, 5, 2], up=2.4, color=ROOF)
    first = {**plan["landmarks"][0], "look": "a low hut with a thatched roof", "parts": [hut, roof]}
    mark = Planned(draft({**plan, "landmarks": [first]})).marks[0]
    plain = _foot(forms.whole({**first, "parts": mark["parts"]}).q)
    assert np.isclose(mark["foot"].area, plain.area)
    assert np.ptp(mark["body"].q[..., 0]) > 6.5  # and the walk shows its eaves


# ---- lamps
LAMP = "#ffc860"


def test_a_lamp_is_glass_between_a_foot_and_a_cap_of_iron():
    """A plain block of light looked like an empty sheet of paper on a wall."""
    tower, lamp = part("cylinder", [8, 8, 12]), part("lamp", [3, 3, 4], up=12, color=LAMP)
    b = built("a tower with a light", tower, lamp)
    glass, iron = ((b.part == 1) & (b.on == k) for k in (wild.LIGHT, wild.METAL))
    assert b.q[glass][..., 1].min() > 12.2 and b.q[glass][..., 1].max() < 15.5
    assert b.q[iron][..., 1].min() < 12.05 and b.q[iron][..., 1].max() > 15.95
    assert b.colors[iron].max() < 90 < b.colors[glass].max()
    side = b.q[iron & (normals(b.q) @ (0, 0, 1) > 0.9)]
    assert runs(hidden(side, 14, 2)) >= 2  # bars before the glass


@pytest.mark.parametrize(
    "wall, at", [(part("box", [10, 8, 6]), (2, -5.5)), (part("cylinder", [22, 22, 12]), (3.5, -12))]
)
def test_a_lamp_that_hangs_in_the_air_is_on_the_wall_beside_it(wall, at):
    b = built("a tavern", *kit.lit([wall, part("lamp", [1.2, 1.2, 2], at, 3, LAMP)]))
    x, _, z = b.q[b.part == 1].reshape(-1, 3).T
    gap = z.min() - 4 if wall["form"] == "box" else np.hypot(x, z).min() - 11
    assert -0.25 < gap < 0.05


def test_a_lamp_on_a_post_stays_on_its_post():
    house, post = part("box", [10, 8, 6]), part("cylinder", [0.3, 0.3, 3], (4, -7))
    b = built("a lamp post", *kit.lit([house, post, part("lamp", [0.8, 0.8, 1], (4, -7), 3, LAMP)]))
    assert np.allclose(
        np.ptp(b.q[b.part == 2], (0, 1)) / 2 + b.q[b.part == 2].min((0, 1)), (4, 3.5, 7)
    )


def test_a_light_on_the_ground_is_a_fire():
    """The forge of a smithy was a glowing block. Now flames stand over dark wood. Where the words name a lantern, it is one."""
    light = part("lamp", [2, 2, 2], color=LAMP)
    b = built("a smithy with a glowing arch", light)
    flame, high = b.q[b.on == wild.LIGHT], b.q[..., 1].max()
    assert high == pytest.approx(2, abs=0.01) and b.q[b.on != wild.LIGHT][..., 1].max() < 0.5
    wide = [
        np.ptp(q[..., 0])
        for q in (flame[flame[..., 1].min(1) < 0.6], flame[flame[..., 1].min(1) > 1])
    ]
    assert wide[1] < 0.7 * wide[0]  # it gets narrow to the top
    assert wild.METAL in built("a stone lantern", light).on


@pytest.mark.parametrize("form, size", [("box", [2, 2, 2.4]), ("cylinder", [4, 4, 3.5])])
def test_a_small_yellow_block_that_the_words_call_a_lantern_shines(form, size):
    """Of 25 lights in the plans of 160 landmarks, two were a plain yellow block. In the walk they were closed boxes of brass."""

    def on(look: str, **more: object) -> set:
        post = part("cylinder", [0.8, 0.8, 7])
        light = {**part(form, size, up=7, color="#ffd35a"), **more}
        b = built(look, post, light)
        return set(b.on[b.part == 1])

    look = "a black post with a glass lantern on top"
    assert {wild.LIGHT, wild.METAL} <= on(look)
    assert wild.LIGHT not in on("a black post with a yellow bird house on top")
    assert wild.LIGHT not in on(look, color="#e8735a")  # the red ring of a lighthouse
    assert wild.LIGHT not in on(look, size=[17, 10, 7])  # a yellow inn with a lamp beside its door
