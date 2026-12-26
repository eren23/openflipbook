

def test_enter_lands_at_eye_level() -> None:
    """Every place enter lands at eye level by default."""
    from providers.prompt_library import policy

    spec = policy.default_view(
        render_mode="place_scene",
        world_mode=True,
    )
    assert spec is not None and spec["projection"] == "eye_level"


def test_azimuth_for_enter_index_rotates_only_on_revisit() -> None:
    """The 'another angle' schedule: the first enter (0/None) states no azimuth
    (byte-identical to today); each re-enter rotates the camera one 90° step,
    wrapping at four."""
    from providers.prompt_library import policy

    assert policy.azimuth_for_enter_index(None) is None
    assert policy.azimuth_for_enter_index(0) is None
    assert policy.azimuth_for_enter_index(1) == 90.0
    assert policy.azimuth_for_enter_index(2) == 180.0
    assert policy.azimuth_for_enter_index(3) == 270.0
    assert policy.azimuth_for_enter_index(4) == 0.0  # wraps back to north


def test_scene_enter_first_view_has_no_azimuth_then_rotates() -> None:
    """First enter: byte-identical (no azimuth on the scene spec). Re-enter:
    the same place + projection, rotated to a new side."""
    from providers.prompt_library import policy

    first = policy.default_view(
        render_mode="place_scene", world_mode=True,
    )
    assert first is not None and first["projection"] == "eye_level"
    assert "azimuth_deg" not in first  # unchanged first view

    second = policy.default_view(
        render_mode="place_scene", world_mode=True, enter_index=1
    )
    assert second is not None and second["projection"] == "eye_level"
    assert second["azimuth_deg"] == 90.0  # same place, now facing east


def test_top_down_map_is_north_locked_despite_enter_index() -> None:
    """Maps are the north-at-top pin — a stray enter_index must never spin a
    plan map off its locked azimuth 0."""
    from providers.prompt_library import policy

    m = policy.default_view(
        render_mode="place_submap", world_mode=True, has_region=False, enter_index=3
    )
    assert m is not None and m["projection"] == "top_down"
    assert m["azimuth_deg"] == 0.0


def test_rotated_enter_instruction_states_the_new_facing() -> None:
    """End-to-end through the prompt builder: the rotated azimuth surfaces as a
    'facing <compass>' clause (90° → east), no instruction-builder change."""
    from providers import image_edit
    from providers.prompt_library import policy

    view = policy.default_view(
        render_mode="place_scene", world_mode=True, enter_index=1
    )
    text = image_edit.build_enter_instruction("The Hall", ["a long table"], view=view).lower()
    assert "facing" in text and "east" in text


def test_azimuth_wraps_past_a_full_turn() -> None:
    """A user who keeps re-entering cycles the cardinals rather than running off
    to 450°+."""
    from providers.prompt_library import policy

    assert policy.azimuth_for_enter_index(5) == 90.0  # 450 % 360
    assert policy.azimuth_for_enter_index(8) == 0.0  # 720 % 360


def test_rotated_oblique_enter_states_the_corner_it_is_viewed_from() -> None:
    """Explicit oblique (aerial) renders azimuth as the complementary 'from the
    <corner>' (az+180), not 'facing' — the projection-correct wording."""
    from providers import image_edit

    view = {"projection": "oblique", "pitch_deg": -45.0, "azimuth_deg": 90.0}
    assert view["projection"] == "oblique"
    text = image_edit.build_enter_instruction("The Keep", ["a gatehouse"], view=view).lower()
    assert "from the west" in text  # azimuth 90 (east) → viewed from the west
    assert "facing" not in text


def test_negative_enter_index_never_rotates() -> None:
    """A garbage negative count must not spin the camera — defended at the policy
    boundary so a future loosening of generate.py's guard can't leak."""
    from providers.prompt_library import policy

    assert policy.azimuth_for_enter_index(-1) is None
    spec = policy.default_view(
        render_mode="place_scene", world_mode=True, enter_index=-1
    )
    assert spec is not None and "azimuth_deg" not in spec


def test_astro_scene_stays_legacy_even_with_enter_index() -> None:
    """Astronomical scale has no architectural register (_scene_view → None); a
    stray enter_index must not conjure a rotated camera from it."""
    from providers.prompt_library import policy

    assert policy.default_view(
        render_mode="place_scene", world_mode=True, scale_tier="universe", enter_index=2
    ) is None
