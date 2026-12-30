"""Deterministic geometry/consistency invariant checks — development anchors.

Pure functions over the geometric-world dicts (WorldEntityGeo, mirrored from
packages/config). They return a list of GeoIssue and NEVER raise, so the caller picks the posture:

- tests assert an empty list on valid fixtures + the expected codes on bad ones;
- the request validators (generate.py) raise on a non-empty list to fail loud on
  bad INPUT geometry;
- runtime seams (post-solve, post-detect) log them as OUTPUT-quality diagnostics
  without breaking the user-facing flow.

Field names + value sets mirror the TS contract (packages/config/src/index.ts);
the schema-parity gate keeps the shapes in lockstep, so the small expected-value
sets encoded here track that contract.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

# Expected value sets — mirror the TS unions in packages/config.
ENTITY_KINDS = frozenset({"person", "place", "item", "creature"})
GEO_SOURCES = frozenset({"extracted", "user", "derived"})


@dataclass(frozen=True)
class GeoIssue:
    code: str
    detail: str

    def __str__(self) -> str:
        return f"[{self.code}] {self.detail}"


def _num(v: Any) -> float | None:
    """The finite numeric value of v, or None. Rejects bool (an int subclass —
    a flag is never a coordinate) and NaN/inf."""
    if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
        return float(v)
    return None


def _vec2_ok(v: Any) -> bool:
    return isinstance(v, dict) and _num(v.get("x")) is not None and _num(v.get("y")) is not None


def _check_footprint(eid: str, fp: Any) -> GeoIssue | None:
    if not isinstance(fp, dict):
        return GeoIssue("geo.bad_footprint", f"{eid}: footprint must be finite {{w,d}}")
    fw, fd = _num(fp.get("w")), _num(fp.get("d"))
    if fw is None or fd is None:
        return GeoIssue("geo.bad_footprint", f"{eid}: footprint must be finite {{w,d}}")
    if fw <= 0 or fd <= 0:
        return GeoIssue("geo.nonpositive_footprint", f"{eid}: footprint must be > 0 ({fw}x{fd})")
    return None


def _check_geo_dimensions(eid: str, e: dict[str, Any]) -> list[GeoIssue]:
    issues: list[GeoIssue] = []
    if not _vec2_ok(e.get("pos")):
        issues.append(GeoIssue("geo.bad_pos", f"{eid}: pos must be finite {{x,y}}"))
    fp_issue = _check_footprint(eid, e.get("footprint"))
    if fp_issue is not None:
        issues.append(fp_issue)
    h = _num(e.get("height"))
    if h is None or h < 0:
        issues.append(GeoIssue("geo.bad_height", f"{eid}: height must be finite and >= 0"))
    for opt in ("elevation", "heading"):
        if e.get(opt) is not None and _num(e[opt]) is None:
            issues.append(GeoIssue("geo.bad_number", f"{eid}: {opt} must be finite when set"))
    if e.get("scale") is not None:
        s = _num(e["scale"])
        if s is None or s <= 0:
            issues.append(GeoIssue("geo.bad_scale", f"{eid}: scale must be finite and > 0 when set"))
    return issues


def _check_geo_metadata(
    eid: str, e: dict[str, Any], ids: set[str], valid_tiers: frozenset[str] | None
) -> list[GeoIssue]:
    issues: list[GeoIssue] = []
    c = _num(e.get("confidence"))
    if c is None or not (0.0 <= c <= 1.0):
        issues.append(GeoIssue("geo.bad_confidence", f"{eid}: confidence must be in [0,1]"))
    if e.get("kind") not in ENTITY_KINDS:
        issues.append(GeoIssue("geo.bad_kind", f"{eid}: kind {e.get('kind')!r} invalid"))
    if e.get("source") not in GEO_SOURCES:
        issues.append(GeoIssue("geo.bad_source", f"{eid}: source {e.get('source')!r} invalid"))
    tier = e.get("scale_tier")
    if tier is not None and valid_tiers is not None and tier not in valid_tiers:
        issues.append(GeoIssue("geo.bad_tier", f"{eid}: scale_tier {tier!r} invalid"))
    pid = e.get("parent_id")
    if pid is not None and str(pid) not in ids:
        issues.append(GeoIssue("geo.dangling_parent", f"{eid}: parent_id {pid!r} not in the set"))
    return issues


def check_geo_entities(
    entities: list[dict[str, Any]], *, valid_tiers: frozenset[str] | None = None
) -> list[GeoIssue]:
    """Validate a WorldEntityGeo[] (the solver / seed / upsert shape)."""
    issues: list[GeoIssue] = []
    ids = {str(e["id"]) for e in entities if isinstance(e, dict) and e.get("id")}
    seen: set[str] = set()
    for i, e in enumerate(entities):
        if not isinstance(e, dict):
            issues.append(GeoIssue("geo.not_dict", f"entity[{i}] is not an object"))
            continue
        eid = str(e.get("id") or f"#{i}")
        if not e.get("id"):
            issues.append(GeoIssue("geo.missing_id", f"entity[{i}] has no id"))
        elif eid in seen:
            issues.append(GeoIssue("geo.dup_id", f"duplicate entity id {eid!r}"))
        seen.add(eid)
        issues.extend(_check_geo_dimensions(eid, e))
        issues.extend(_check_geo_metadata(eid, e, ids, valid_tiers))
    issues.extend(_parent_cycles(entities))
    return issues


def _parent_cycles(entities: list[dict[str, Any]]) -> list[GeoIssue]:
    parent = {
        str(e["id"]): str(e["parent_id"])
        for e in entities
        if isinstance(e, dict) and e.get("id") and e.get("parent_id")
    }
    issues: list[GeoIssue] = []
    for start in parent:
        seen: set[str] = set()
        cur: str | None = start
        while cur is not None:
            if cur in seen:
                issues.append(GeoIssue("geo.parent_cycle", f"parent chain cycles at {cur!r}"))
                break
            seen.add(cur)
            cur = parent.get(cur)
    return list({(i.code, i.detail): i for i in issues}.values())
