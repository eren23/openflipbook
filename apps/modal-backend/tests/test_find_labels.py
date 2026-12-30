"""Where the words of a page are in its picture, and the things that they name."""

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


async def test_one_look_finds_the_word_and_the_thing(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[dict[str, Any]] = []

    async def answer(**kwargs: Any) -> dict[str, Any]:
        asked.append(kwargs)
        return {
            "labels": [
                {"label": "piston", "word": [600, 400, 680, 520], "thing": [380, 440, 620, 520]},
                {"label": "Fire box", "word": [680, 20, 740, 160], "thing": [900, 40, 640, 230]},
                {"label": "Moon", "word": [0, 0, 10, 10], "thing": [0, 0, 10, 10]},
                {"label": "Wheel", "word": [10, 20, 30], "thing": None},
            ]
        }

    monkeypatch.setattr(llm, "_complete_json", answer)
    spots = await llm.find_labels(page_picture(), ["Piston", "Fire box", "Wheel"])

    # Left, top, right, bottom, from 0 to 1. A box that is no box, and a word that nobody asked for, are left out.
    assert spots == [{"label": "Piston", "word": [0.4, 0.6, 0.52, 0.68], "thing": [0.44, 0.38, 0.52, 0.62]}]
    assert len(asked) == 1
    content = asked[0]["messages"][1]["content"]
    assert '["Piston", "Fire box", "Wheel"]' in content[0]["text"]
    # A small copy is enough for the eye, and it is quicker.
    seen = base64.b64decode(content[1]["image_url"]["url"].partition(",")[2])
    assert Image.open(io.BytesIO(seen)).size == (1024, 576)


def test_the_route_answers_for_free_and_counts_the_look(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    spend.reset_for_tests()
    body = {"image_data_url": page_picture(64, 36), "labels": ["Part 1.1", "Part 1.2", "Part 1.3"], "session_id": "s1"}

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
