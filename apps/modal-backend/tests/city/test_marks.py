"""Landmarks on the ground of the built city."""

from types import SimpleNamespace

import numpy as np

from city import forms, kit, marks


def test_a_plinth_on_a_slope_is_a_step_up_from_the_ground_beside_it(tmp_path):
    """Its landmark stands ten meters away on another height. The floors counted from there, so nobody could step on the plinth."""
    color, turn = "#887766", 0

    def block(x: float, high: float) -> dict:
        size, up = [6, 6, high], round(0.3 * (x - 3), 2)
        return {"form": "box", "color": color, "at": [x, 0], "size": size, "up": up, "turn": turn}

    glb, q = kit.model(forms.whole({"turn": turn, "parts": [block(0, 8), block(14, 1.4)]}))
    (tmp_path / "m0.glb").write_bytes(glb)
    place = SimpleNamespace(
        shape=(80, 120),
        zero=np.array([-20.0, -20.0]),
        cam=SimpleNamespace(at=np.array([0.0, 500.0, 600.0])),
        height=lambda p: 0.3 * p[..., 0],
        landmarks=lambda: [
            {
                "name": "",
                "key": "m0",
                "kit": {"parts": []},
                "model": str(tmp_path / "m0.glb"),
                "q": q,
            }
        ],
    )
    high, shut, *_ = marks.landmarks(place, 0.1)
    row, at = 40, [int((x + 20) / 0.5) for x in (0, 12.5)]
    assert shut[row, at[0]], "nobody walks through the tower"
    ground = 0.3 * 12.5
    assert not shut[row, at[1]]
    assert abs(ground + high[row, at[1]] - (0.3 * 11 + 1.4)) < 0.3, "the top of the plinth"
