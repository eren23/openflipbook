"""Anchor tests for providers.geometry_checks — the deterministic geometry /
consistency invariants. The shared world-geo fixture samples must produce zero
issues; crafted-bad inputs must surface the expected issue code. FREE."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from providers.geometry_checks import GeoIssue, check_geo_entities

_FIXTURE = json.loads(
    (
        Path(__file__).resolve().parents[3] / "packages/config/src/world-geo-fixture.json"
    ).read_text()
)
_S = _FIXTURE["samples"]

pytestmark = pytest.mark.geometry


def _codes(issues: list[GeoIssue]) -> set[str]:
    return {i.code for i in issues}


# ── valid fixtures → zero issues ──────────────────────────────────────────────


def test_valid_geo_entity_clean() -> None:
    assert check_geo_entities([_S["WorldEntityGeo"]]) == []


# ── crafted-bad inputs → expected codes ───────────────────────────────────────


def test_nonpositive_footprint_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "footprint": {"w": 0, "d": 4}}
    assert "geo.nonpositive_footprint" in _codes(check_geo_entities([e]))


def test_nan_pos_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "pos": {"x": float("nan"), "y": 0}}
    assert "geo.bad_pos" in _codes(check_geo_entities([e]))


def test_duplicate_id_flagged() -> None:
    e = _S["WorldEntityGeo"]
    assert "geo.dup_id" in _codes(check_geo_entities([e, e]))


def test_dangling_parent_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "parent_id": "nope"}
    assert "geo.dangling_parent" in _codes(check_geo_entities([e]))


def test_parent_cycle_flagged() -> None:
    a = {**_S["WorldEntityGeo"], "id": "a", "parent_id": "b"}
    b = {**_S["WorldEntityGeo"], "id": "b", "parent_id": "a"}
    assert "geo.parent_cycle" in _codes(check_geo_entities([a, b]))


def test_confidence_out_of_range_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "confidence": 1.5}
    assert "geo.bad_confidence" in _codes(check_geo_entities([e]))


def test_bad_kind_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "kind": "dragon"}
    assert "geo.bad_kind" in _codes(check_geo_entities([e]))


def test_bad_scale_tier_flagged() -> None:
    e = {**_S["WorldEntityGeo"], "scale_tier": "bogus"}
    assert "geo.bad_tier" in _codes(
        check_geo_entities([e], valid_tiers=frozenset({"place", "city"}))
    )
