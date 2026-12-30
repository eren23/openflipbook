"""Python twins of the SSE final-event wire shapes the generate modes emit.

Hand-mirrored from packages/config/src/index.ts (the TS side is the source
of truth). tests/test_geo_schema.py pins the field names in lockstep — the
drift class that let `scene_description` ride the wire untyped. The twins
gate the FIELD SET; nested payloads stay loose dicts on purpose.
"""
from __future__ import annotations

from typing import Any, NotRequired, TypedDict

from providers.arrival import ArrivalResult


class EditVerdict(TypedDict):
    """Mirror of TS ``EditVerdict`` — the judged inpaint verdict on `final`."""

    alignment: float | None
    medium: float | None
    outside_change: float | None
    attempts: int
    accepted: bool


class DecisionReceipt(TypedDict):
    """Mirror of TS ``DecisionReceipt`` -- one typed decision's receipt on
    `final.decisions[]`: what the model said, what the incumbent rule did,
    whether they agreed, and whether the model's answer was applied."""

    id: str
    site: str
    mode: str
    verdict: dict[str, str | None]
    incumbent: dict[str, str | None]
    agree: bool | None
    p: dict[str, float]
    applied: bool
    latency_ms: int
    cost_usd: float
    error: str | None


class FeatureMark(TypedDict):
    name: str
    status: str


class NeighborMark(TypedDict):
    name: str
    status: str


class SentRefRecord(TypedDict):
    role: str
    sha256: str
    bytes: int


class RejectedAttemptRecord(TypedDict):
    attempt: int
    sha256: str
    same_place: float | None
    conformance: float | None
    medium: float | None
    detail: float | None
    interior: float | None
    rationale: str


class ViewVerdict(TypedDict):
    """Mirror of TS ``ViewVerdict`` — what the render-loop / zoom critics saw
    on the KEPT attempt. Absent axes are None (that judge was not wired for
    the path), never fabricated zeros."""

    same_place: float | None
    conformance: float | None
    medium: float | None
    detail: float | None
    interior: float | None
    attempts: int
    accepted: bool
    arrival: NotRequired[ArrivalResult]
    feature_marks: NotRequired[list[FeatureMark]]
    neighbor_marks: NotRequired[list[NeighborMark]]
    rationale: NotRequired[str]


class GenerateFinalEvent(TypedDict, total=False):
    """Mirror of TS ``GenerateFinalEvent``. total=False: the additive tail
    is per-path; every build site sets the core fields in its literal."""

    type: str
    image_data_url: str
    page_title: str
    image_model: str
    prompt_author_model: str
    session_id: str
    final_prompt: str
    lesson: dict[str, Any]
    sources: list[dict[str, Any]]
    image_op: str
    grounding: dict[str, Any]
    edit_verdict: EditVerdict
    view_verdict: ViewVerdict
    sent_refs: list[SentRefRecord]
    rejected_attempts: list[RejectedAttemptRecord]
    render_unjudged: bool
    unpainted: str
    layout_suppressed: bool
    scene_view: dict[str, Any]
    session_spend_estimate: float
    trace_id: str
    decisions: list[DecisionReceipt]


class GenerateAscendReadyEvent(TypedDict, total=False):
    """Mirror of TS ``GenerateAscendReadyEvent`` (OUTWARD container ready)."""

    type: str
    page_title: str
    image_data_url: str
    image_model: str
    prompt_author_model: str
    final_prompt: str
    scale_tier: str
    from_tier: str
    session_id: str
    render_unjudged: bool
    view_verdict: ViewVerdict
    source_rect: dict[str, float]
    trace_id: str
