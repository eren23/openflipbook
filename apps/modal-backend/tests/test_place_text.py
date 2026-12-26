"""Words about the drawing are not features of the place. All sentences are from real saved worlds."""

from __future__ import annotations

import pytest

from providers.prompt_library.place_text import place_only


@pytest.mark.parametrize(
    ("saved", "place"),
    [
        (
            "A massive square stone fortress with thick outer walls and multiple partitioned chambers, "
            "a central inner courtyard or well, rendered in hand-inked architectural plan view",
            "A massive square stone fortress with thick outer walls and multiple partitioned chambers, "
            "a central inner courtyard or well",
        ),
        (
            "A wide, silty brown river bisecting the city, rendered in thick sepia tones with a texture suggesting mud.",
            "A wide, silty brown river bisecting the city with a texture suggesting mud.",
        ),
        (
            "A circular walled town with a golden-domed observatory, all rendered in a soft, hand-painted storybook style.",
            "A circular walled town with a golden-domed observatory.",
        ),
        (
            "A prominent city tavern, marked on the map with an illustrated hanging wooden barrel sign.",
            "A prominent city tavern with an illustrated hanging wooden barrel sign.",
        ),
        (
            "A large rectangular building on the left side of the map containing several wheeled vehicles.",
            "A large rectangular building containing several wheeled vehicles.",
        ),
        (
            "A body of water textured with horizontal woodcut ripples and waves, located to the southeast.",
            "A body of water textured with waves, located to the southeast.",
        ),
        (
            "An ornate eight-pointed star, located in the top left corner of the parchment.",
            "An ornate eight-pointed star.",
        ),
        ("A wide river with visible ink-drawn ripples and multiple labeled districts.", "A wide river."),
    ],
)
def test_words_about_the_drawing_go(saved: str, place: str):
    assert place_only(saved) == place


@pytest.mark.parametrize(
    "text",
    [
        "A grand gothic-style cathedral with two prominent front spires and a pale blue-grey roof.",
        "A central hub of open squares populated by tiny figures and horse-drawn carts.",
        "A cluster of jagged, grey mountain peaks near the Golden X.",
        "A stone building with a cruciform floor plan and a cross on the roof.",
        "A tavern with an overhead wrought-iron sign of a foaming tankard.",
        "Kleines Haus mit rotem Dach, daneben ein Brunnen",
        "",
    ],
)
def test_the_place_itself_stays(text: str):
    assert place_only(text) == text


def test_a_list_of_neighbors_keeps_its_form():
    line = (
        "at the far left of frame close by, River Leven (A wide brown river rendered in sepia ink); "
        "straight ahead, The Keep (A square tower on aged parchment)"
    )
    assert place_only(line) == (
        "at the far left of frame close by, River Leven (A wide brown river); straight ahead, The Keep (A square tower)"
    )
