"""One body that a service cannot make does not stop the whole place."""

import json

import pytest
from PIL import Image

from city import shaper
from city.orders import LimitReached, NoAnswer, Orders


def place(tmp_path, monkeypatch, broken):
    things = [{"kind": "landmark", "look": f"tower {i}"} for i in range(3)]
    (tmp_path / "plan.json").write_text(json.dumps({"things": things}))
    boxes = {i: {"box": [0, 0, 10 + i, 20]} for i in range(3)}
    (tmp_path / "things.json").write_text(json.dumps(boxes))
    (tmp_path / "cut").mkdir()
    for i in range(3):
        Image.new("RGBA", (10, 20), "red").save(tmp_path / "cut" / f"{i}.png")
    orders = Orders(tmp_path, "0.30")  # not enough for the better model

    def order(name, *_, **__):
        if name in broken:
            raise broken[name]
        (orders.dir / name).mkdir(parents=True)
        (orders.dir / name / "body.glb").write_bytes(b"glb")

    monkeypatch.setattr(orders, "order", order)
    return orders


def test_a_failed_body_is_left_out(tmp_path, monkeypatch):
    orders = place(tmp_path, monkeypatch, {"3d-sam-1": NoAnswer("no body")})
    shaper.shapes(tmp_path, orders)
    assert [i for _, i, _ in json.loads((tmp_path / "shapes.json").read_text())] == [0, 2]


@pytest.mark.parametrize(
    "broken",
    [
        {f"3d-sam-{i}": NoAnswer("no body") for i in range(3)},
        {"3d-sam-1": LimitReached("no money")},
    ],
)
def test_without_any_body_or_money_it_stops(tmp_path, monkeypatch, broken):
    orders = place(tmp_path, monkeypatch, broken)
    with pytest.raises((NoAnswer, LimitReached)):
        shaper.shapes(tmp_path, orders)
