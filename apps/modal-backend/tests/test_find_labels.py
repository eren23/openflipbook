"""Where the things of a page are in its painting, and where the app writes their names."""

from __future__ import annotations

import base64
import io
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import generate
from providers import llm, spend


def page_picture(width: int = 1536, height: int = 864) -> str:
    out = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(out, "JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


async def test_one_look_finds_each_thing_and_the_app_places_its_name(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[dict[str, Any]] = []

    async def answer(**kwargs: Any) -> dict[str, Any]:
        asked.append(kwargs)
        return {
            "things": [
                {"label": "piston", "box": [380, 440, 620, 520], "point": [500, 480]},
                {"label": "Fire box", "box": [900, 40, 640, 230], "point": [700, 100]},
                {"label": "Moon", "box": [0, 0, 10, 10], "point": [5, 5]},
                {"label": "Wheel", "box": None, "point": None},
                {"label": "Rod", "box": [500, 520, 560, 700], "point": [530]},
            ]
        }

    monkeypatch.setattr(llm, "_complete_json", answer)
    page = {"text": "Steam pushes the piston.", "scene": "A steel piston in a cylinder."}
    spots = await llm.find_labels(page_picture(), ["Piston", "Fire box", "Wheel", "Rod"], **page)

    # From 0 to 1, across first. A box that is no box, a thing that nobody asked for and one that is not there are left out.
    assert [spot["label"] for spot in spots] == ["Piston"]
    assert spots[0]["thing"] == [0.44, 0.38, 0.52, 0.62] and spots[0]["point"] == [0.48, 0.5]
    left, top, right, bottom = spots[0]["word"]
    assert 0 <= left < right <= 1 and 0 <= top < bottom <= 1
    assert "light" not in spots[0], "dark letters on white paper"
    assert len(asked) == 1
    content = asked[0]["messages"][1]["content"]
    assert '["Piston", "Fire box", "Wheel", "Rod"]' in content[0]["text"]
    assert page["text"] in content[0]["text"] and page["scene"] in content[0]["text"]
    # A small copy is enough for the eye, and it is quicker.
    seen = base64.b64decode(content[1]["image_url"]["url"].partition(",")[2])
    assert Image.open(io.BytesIO(seen)).size == (1024, 576)


async def test_the_spots_come_in_the_order_of_the_words(monkeypatch: pytest.MonkeyPatch) -> None:
    # A small window numbers them, and the words below the picture have the same numbers: 1, 2, 3.
    async def answer(**_call: Any) -> dict[str, Any]:
        rod = {"label": "rod", "box": [400, 700, 600, 800], "point": [500, 750]}
        return {"things": [rod, {"label": "Piston", "box": [380, 440, 620, 520], "point": [500, 480]}]}

    monkeypatch.setattr(llm, "_complete_json", answer)

    assert [spot["label"] for spot in await llm.find_labels(page_picture(), ["Piston", "Rod"])] == ["Piston", "Rod"]


def test_the_route_answers_for_free_and_counts_the_look(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    spend.reset_for_tests()
    body = {"image_data_url": page_picture(64, 36), "labels": ["Part 1.1", "Part 1.2", "Part 1.3"], "scene": "A wheel.", "session_id": "s1"}

    response = TestClient(generate.fastapi_app).post("/find-labels", json=body)

    assert response.status_code == 200
    spots = response.json()["spots"]
    assert [spot["label"] for spot in spots] == body["labels"]
    assert all(left < right and top < bottom for spot in spots for left, top, right, bottom in (spot["word"], spot["thing"]))
    assert spend.session_total("s1") == spend.VLM_CALL_FLAT


def test_the_limit_stops_the_look(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    monkeypatch.setattr(spend, "over_cap", lambda _session: "daily spend cap reached")
    body = {"image_data_url": page_picture(64, 36), "labels": ["Piston"], "session_id": "s1"}

    assert TestClient(generate.fastapi_app).post("/find-labels", json=body).status_code == 429
