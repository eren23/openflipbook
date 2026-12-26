"""(place, scale, enter_as) -> the deliberate camera. Pure + table-driven.

No env reads, no I/O. generate.py gates with VIEW_GRAMMAR and passes plain
values; this module never sees a request object. All wording lives in
camera.py / instructions.py — policy emits ViewSpec dicts only.

Every place enter (`place_scene`) defaults to eye level unless the scale tier
is astronomical (where no architectural camera applies). Users who want an
aerial establishing view opt in with a user-pinned ViewSpec (source: "user").
Maps (`place_submap` without region, `scale_parent`, map queries) stay flat
top-down with north locked at azimuth 0.
"""
from __future__ import annotations

from providers.prompt_library.types import ViewSpec

# SCALE_LADDER mirror (packages/config; coarsest->finest). Membership only.
_ASTRO_TIERS = frozenset({"universe", "galaxy", "star_system"})

# "Another angle" on re-enter: each repeat enter of the same place rotates the
# scene camera one step, so a revisit is seen from a new side instead of the
# same view redrawn. 90° → four cardinal views before it wraps.
_AZIMUTH_STEP_DEG = 90.0


def azimuth_for_enter_index(enter_index: int | None) -> float | None:
    """The scene azimuth for the Nth enter of a place, or None to leave it
    unstated. The first enter (0/None) keeps today's default facing — no azimuth
    clause, byte-identical; each subsequent enter rotates one _AZIMUTH_STEP_DEG
    step (wrapping at 360°), the only signal the 'another angle' feature adds."""
    if not enter_index or enter_index <= 0:
        return None
    return (_AZIMUTH_STEP_DEG * float(enter_index)) % 360.0


def _spec(
    projection: str,
    pitch: float,
    height: str | None,
    azimuth: float | None = None,
    source: str = "policy",
) -> ViewSpec:
    out: ViewSpec = {"projection": projection, "pitch_deg": pitch, "source": source}
    if height is not None:
        out["camera_height"] = height
    if azimuth is not None:
        out["azimuth_deg"] = azimuth
    return out


def top_down_map() -> ViewSpec:
    """The LOCKED root-map camera: flat 2D plan, stated every render.
    azimuth 0 = the north-at-top map pin."""
    return _spec("top_down", -90.0, "aerial", azimuth=0.0)


def oblique_establishing() -> ViewSpec:
    """The aerial establishing register: 2.5D high-angle shot (user opt-in)."""
    return _spec("oblique", -45.0, "aerial")


def eye_level_scene() -> ViewSpec:
    """The eye-level scene register: ground level at 1.7 m."""
    return _spec("eye_level", 0.0, "eye")


def default_view(
    *,
    render_mode: str | None,
    world_mode: bool,
    level: str | None = None,
    scale_tier: str | None = None,
    has_observer: bool = False,
    has_region: bool = False,
    enter_as: str | None = None,
    place_form: str | None = None,
    from_closeup: bool = False,
    subject: str | None = None,
    subject_context: str | None = None,
    focus_kind: str | None = None,
    focus_footprint: tuple[float, float] | None = None,
    enter_index: int = 0,
) -> ViewSpec | None:
    """The deliberate camera for a render, or None (legacy bytes).

    enter_as is accepted but no cell branches on it — render_mode already
    encodes the same decision; a second switch for the same fact is how the
    audit's dead gates were born.

    enter_index > 0 rotates a SCENE enter to another angle (the 'another angle'
    feature); 0 (the default) is byte-identical. Only place_scene consumes it —
    maps stay north-locked."""
    del enter_as
    rmode = (render_mode or "").strip().lower()
    if rmode == "scale_parent":
        # OUTWARD fresh container: containers are maps (the ascend route mints
        # level map / observer null); astro rungs get no architectural register.
        tier = (scale_tier or "").strip().lower()
        return None if tier in _ASTRO_TIERS else top_down_map()
    if rmode == "place_scene":
        return _scene_view(
            level,
            scale_tier,
            place_form,
            subject,
            subject_context,
            focus_kind,
            focus_footprint,
            from_closeup=from_closeup,
            enter_index=enter_index,
        )
    if rmode == "place_submap":
        # WITH a region crop this is a Kontext zoom-continue: projection is
        # dictated by the reference pixels (preserve-form rides the inherited
        # view on the wire, not policy). WITHOUT one it is a FRESH map render
        # — the describe-a-place ROOT lands here (V1 finding 1) — and gets the
        # locked flat top-down camera. Non-world callers never see camera
        # text (the invariant), whatever render_mode they claim.
        return top_down_map() if (world_mode and not has_region) else None
    if rmode == "":
        # Query path: the only world-map cell. Map-shaped = no observer pose.
        is_map_shaped = not has_observer and level in (None, "map")
        return top_down_map() if (world_mode and is_map_shaped) else None
    # place_closeup (reference pixels dictate the register), explainer, and
    # unknown render modes: legacy bytes.
    return None


def _scene_view(
    level: str | None,
    scale_tier: str | None,
    place_form: str | None,
    subject: str | None,
    subject_context: str | None,
    focus_kind: str | None,
    focus_footprint: tuple[float, float] | None,
    from_closeup: bool = False,
    enter_index: int = 0,
) -> ViewSpec | None:
    """The scene camera, rotated to a new side on re-enter. The projection
    cascade lives in _scene_base; this wrapper only stamps the 'another angle'
    azimuth (eye_level + oblique scene specs carry none by default, so a first
    enter is byte-identical)."""
    base = _scene_base(
        level,
        scale_tier,
        place_form,
        subject,
        subject_context,
        focus_kind,
        focus_footprint,
        from_closeup=from_closeup,
    )
    if base is None:
        return None
    az = azimuth_for_enter_index(enter_index)
    if az is not None:
        base["azimuth_deg"] = az  # fresh dict from _spec each call — safe to stamp
    return base


def _scene_base(
    level: str | None,
    scale_tier: str | None,
    place_form: str | None,
    subject: str | None,
    subject_context: str | None,
    focus_kind: str | None,
    focus_footprint: tuple[float, float] | None,
    from_closeup: bool = False,
) -> ViewSpec | None:
    del level, place_form, subject, subject_context, focus_kind, focus_footprint, from_closeup
    tier = (scale_tier or "").strip().lower()
    if tier in _ASTRO_TIERS:
        return None
    return eye_level_scene()


# --- The estimator bridge -----------------------------------------------------

_EST_PROJECTION = {
    "top_down": "top_down",
    "oblique": "oblique",
    "perspective": "eye_level",
}


def estimate_to_view_spec(est: dict[str, object]) -> ViewSpec:
    """The view ESTIMATOR's read-out of a rendered image, as a ViewSpec.

    Minimal on purpose: projection + pitch only — never fabricate
    camera_height/azimuth the estimator didn't measure. isometric is
    unreachable from estimates (the estimator reads iso renders as oblique,
    which is the correct conformance band)."""
    proj = _EST_PROJECTION.get(str(est.get("projection", "")).lower(), "top_down")
    try:
        pitch = float(est.get("pitch_deg", -90.0))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        pitch = -90.0
    return {"projection": proj, "pitch_deg": pitch, "source": "estimated"}
