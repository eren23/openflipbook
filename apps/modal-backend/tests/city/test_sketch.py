"""The drawing that a painter gets, and the look at the painting: did it keep every position?"""

import json
import shutil
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

import city
from city import pictures, sketch

PLAN = Path(city.__file__).parent / "reed-bank.json"


@pytest.fixture(scope="module")
def folder(tmp_path_factory) -> Path:
    at = tmp_path_factory.mktemp("reed-bank")
    shutil.copy(PLAN, at / "layout.json")
    assert sketch.main([str(at)]) == 0
    return at


@pytest.fixture(scope="module")
def view(folder) -> np.ndarray:
    return np.asarray(Image.open(folder / "view.png"))


def painted(view: np.ndarray) -> np.ndarray:
    """Other colors, soft edges and a rough brush, but everything stays where it is."""
    soft = cv2.GaussianBlur(view, (0, 0), 1.2).astype(float)
    brush = np.random.default_rng(1).normal(0, 14, (view.shape[0] // 4, view.shape[1] // 4, 3))
    rough = cv2.resize(brush, view.shape[1::-1], interpolation=cv2.INTER_CUBIC)
    return np.clip(soft[..., ::-1] * 0.7 + 40 + rough, 0, 255).astype(np.uint8)


def test_a_plan_becomes_a_map_from_above_and_the_view_of_the_painter(folder):
    assert (
        Image.open(folder / "view.png").size == Image.open(folder / "above.jpg").size == (1664, 928)
    )
    page = json.loads((folder / "page.json").read_text())
    assert page["title"] == "Reed Bank"
    assert "Leven Castle" in page["text"] and "gouache" in page["text"]
    assert "Keep the camera and every position" in page["wish"]
    assert "Leven Castle" not in page["wish"]  # a painter would write the name into the picture


def test_the_app_gets_each_named_place_with_its_box(folder, view):
    places = json.loads((folder / "page.json").read_text())["places"]
    names = [p["name"] for p in places]
    marks = [m["name"] for m in json.loads(PLAN.read_text())["landmarks"]]
    assert names[: len(marks)] == marks and all(names) and len(set(names)) == len(names)
    for p in places:
        box = p["bbox"]
        assert box["w_pct"] > 0 and box["h_pct"] > 0
        assert 0 <= box["x_pct"] <= box["x_pct"] + box["w_pct"] <= 1.001
        assert 0 <= box["y_pct"] <= box["y_pct"] + box["h_pct"] <= 1.001
        assert p["kind"] == "place" and p["appearance"]


def test_a_painting_that_keeps_every_position_is_taken(folder, view):
    Image.fromarray(painted(view)).save(folder / "painted", "PNG")
    assert sketch.main([str(folder)]) == 0
    assert Image.open(folder / "city.jpg").size == (1664, 928)


@pytest.mark.parametrize(
    "change",
    [
        lambda v: np.roll(v, 24, axis=1),
        lambda v: cv2.resize(v[40:-40, 70:-70], v.shape[1::-1]),  # the painter came closer
        lambda v: v[:, ::-1],
        lambda v: np.full_like(v, 128),
    ],
    ids=["moved", "closer", "mirrored", "empty"],
)
def test_a_painting_of_another_place_is_not_taken(folder, view, change):
    Image.fromarray(change(painted(view)).copy()).save(folder / "painted", "PNG")
    assert sketch.main([str(folder)]) == sketch.MOVED


def test_a_painting_in_another_size_is_made_to_fit(view):
    small = cv2.resize(painted(view), (1376, 768), interpolation=cv2.INTER_AREA)
    assert pictures.kept(view, np.asarray(Image.fromarray(small).resize((1664, 928))))


@pytest.mark.parametrize("empty", ["landmarks", "streets"])
def test_an_answer_without_a_place_is_no_plan(tmp_path, empty):
    plan = json.loads(PLAN.read_text())
    (tmp_path / "layout.json").write_text(json.dumps({**plan, empty: plan[empty][:0]}))
    with pytest.raises(ValueError, match="too few"):
        sketch.main([str(tmp_path)])
    assert not (tmp_path / "draft.json").exists()
